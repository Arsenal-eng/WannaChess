// Bounded persistent memory for autonomous WGE learning.
// Stores sampled positions, reviewed lessons and recurring error-context patterns.
export const LEARNING_MEMORY_LIMIT = 500;
export const LEARNING_REVIEW_LIMIT = 1000;

function normalizeEntries(items, bucket, limit) {
  return (Array.isArray(items) ? items.slice(-limit) : []).map((item, index) => {
    if (!item || typeof item !== 'object') return item;
    const id = typeof item.id === 'string' ? item.id : '';
    if (!id || id.startsWith('undefined-')) {
      return {
        ...item,
        id: `legacy-${bucket}-g${Number(item.gameNo) || 0}-p${Number(item.ply) || 0}-${index}`,
        candidateId: item.candidateId || 'legacy-unknown'
      };
    }
    return item;
  });
}

export function createLearningMemory(input = {}) {
  input = input && typeof input === 'object' ? input : {};
  return {
    schemaVersion: 1,
    pending: normalizeEntries(input.pending, 'pending', LEARNING_MEMORY_LIMIT),
    reviewed: normalizeEntries(input.reviewed, 'reviewed', LEARNING_REVIEW_LIMIT),
    totals: {
      recorded: Number(input.totals?.recorded) || 0,
      reviewed: Number(input.totals?.reviewed) || 0,
      blunders: Number(input.totals?.blunders) || 0,
      mistakes: Number(input.totals?.mistakes) || 0,
      inaccuracies: Number(input.totals?.inaccuracies) || 0
    }
  };
}

export function addLearningPositions(memoryInput, positions, limit = LEARNING_MEMORY_LIMIT) {
  const memory = createLearningMemory(memoryInput);
  const known = new Set([
    ...memory.pending.map(item => item.id),
    ...memory.reviewed.map(item => item.id)
  ]);
  for (const item of positions || []) {
    if (!item || typeof item.id !== 'string' || !item.id || known.has(item.id)) continue;
    if (typeof item.fen !== 'string' || typeof item.move !== 'string' || !['w','b'].includes(item.side)) continue;
    memory.pending.push({
      id: item.id, fen: item.fen, move: item.move, side: item.side,
      actor: item.actor === 'candidate' ? 'candidate' : 'champion',
      candidateId: item.candidateId || null,
      gameNo: Number(item.gameNo) || 0,
      ply: Number(item.ply) || 0,
      recordedAt: item.recordedAt || null
    });
    memory.totals.recorded++;
    known.add(item.id);
  }
  memory.pending = memory.pending.slice(-Math.max(1, Math.min(LEARNING_MEMORY_LIMIT, limit)));
  return memory;
}

export function getLearningBatch(memoryInput, batchSize = 6) {
  const memory = createLearningMemory(memoryInput);
  const count = Math.max(0, Math.min(50, Math.floor(batchSize)));
  return memory.pending.slice(0, count);
}

export function applyLearningReviews(memoryInput, reviews) {
  const memory = createLearningMemory(memoryInput);
  const reviewedIds = new Set();
  for (const review of reviews || []) {
    if (!review || typeof review.id !== 'string') continue;
    const index = memory.pending.findIndex(item => item.id === review.id);
    if (index < 0) continue;
    const [position] = memory.pending.splice(index, 1);
    const category = ['blunder','mistake','inaccuracy','sound','inconclusive'].includes(review.category)
      ? review.category : 'inconclusive';
    const entry = {
      ...position,
      bestMove: typeof review.bestMove === 'string' ? review.bestMove : null,
      lossCp: Number.isFinite(review.lossCp) ? Math.max(0, Math.round(review.lossCp)) : null,
      reviewDepth: Number.isFinite(review.reviewDepth) ? review.reviewDepth : 0,
      category,
      motifs: Array.isArray(review.motifs) ? review.motifs.filter(x => typeof x === 'string').slice(0, 8) : [],
      bestLine: Array.isArray(review.bestLine) ? review.bestLine.filter(x => typeof x === 'string').slice(0, 12) : [],
      playedLine: Array.isArray(review.playedLine) ? review.playedLine.filter(x => typeof x === 'string').slice(0, 12) : [],
      bestLineMotifs: Array.isArray(review.bestLineMotifs) ? [...new Set(review.bestLineMotifs.filter(x => typeof x === 'string'))].slice(0, 12) : [],
      playedLineMotifs: Array.isArray(review.playedLineMotifs) ? [...new Set(review.playedLineMotifs.filter(x => typeof x === 'string'))].slice(0, 12) : [],
      positionPhase: ['opening','middlegame','endgame'].includes(review.positionPhase) ? review.positionPhase : 'unknown',
      reviewedAt: review.reviewedAt || null
    };
    memory.reviewed.push(entry);
    memory.totals.reviewed++;
    if (category === 'blunder') memory.totals.blunders++;
    if (category === 'mistake') memory.totals.mistakes++;
    if (category === 'inaccuracy') memory.totals.inaccuracies++;
    reviewedIds.add(review.id);
  }
  memory.reviewed = memory.reviewed.slice(-LEARNING_REVIEW_LIMIT);
  return { memory, applied: reviewedIds.size };
}

export function summarizeLearningMemory(memoryInput) {
  const memory = createLearningMemory(memoryInput);
  const categories = memory.reviewed.reduce((counts, item) => {
    counts[item.category] = (counts[item.category] || 0) + 1;
    return counts;
  }, {});
  const patterns = {};
  const patternsByPhase = {};
  const successfulPatterns = {};
  const errorPositions = memory.reviewed.filter(item =>
    ['blunder','mistake','inaccuracy'].includes(item.category));
  const successfulPositions = memory.reviewed.filter(item => item.category === 'sound');
  const rankPatterns = source => Object.entries(source)
    .map(([motif, count]) => ({motif, count}))
    .sort((a,b) => b.count-a.count || a.motif.localeCompare(b.motif))
    .slice(0, 8);
  for (const item of errorPositions) {
    const phase = ['opening','middlegame','endgame'].includes(item.positionPhase) ? item.positionPhase : 'unknown';
    patternsByPhase[phase] ||= {};
    for (const motif of [...(item.motifs || []), ...(item.playedLineMotifs || [])]) {
      if (motif.startsWith('no-obvious-')) continue;
      patterns[motif] = (patterns[motif] || 0) + 1;
      patternsByPhase[phase][motif] = (patternsByPhase[phase][motif] || 0) + 1;
    }
  }
  for (const item of successfulPositions) {
    for (const motif of [...(item.motifs || []), ...(item.bestLineMotifs || [])]) {
      if (motif.startsWith('no-obvious-')) continue;
      successfulPatterns[motif] = (successfulPatterns[motif] || 0) + 1;
    }
  }
  const tacticalDrills = memory.reviewed
    .filter(item => ['blunder','mistake'].includes(item.category) &&
      Number(item.lossCp) >= 100 && typeof item.bestMove === 'string' &&
      Array.isArray(item.bestLine) && item.bestLine.length > 0 &&
      Array.isArray(item.bestLineMotifs) && item.bestLineMotifs.length > 0)
    .slice(-200)
    .map(item => ({
      id: item.id, fen: item.fen, solution: item.bestMove,
      solutionLine: item.bestLine, motifs: item.bestLineMotifs,
      phase: item.positionPhase, difficulty: item.category,
      lossCp: item.lossCp, sourceActor: item.actor
    }));
  const topErrorPatterns = rankPatterns(patterns);
  const topSuccessfulPatterns = rankPatterns(successfulPatterns);
  const topErrorPatternsByPhase = Object.fromEntries(
    Object.entries(patternsByPhase).map(([phase, counts]) => [phase, rankPatterns(counts)])
  );
  return {
    pending: memory.pending.length,
    reviewed: memory.reviewed.length,
    recorded: memory.totals.recorded,
    totalReviewed: memory.totals.reviewed,
    blunders: memory.totals.blunders,
    mistakes: memory.totals.mistakes,
    inaccuracies: memory.totals.inaccuracies,
    categories,
    errorPositions: errorPositions.length,
    topErrorPatterns,
    topErrorPatternsByPhase,
    successfulPositions: successfulPositions.length,
    topSuccessfulPatterns,
    tacticalDrills
  };
}
