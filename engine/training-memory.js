import { buildTacticalDrills } from './tactical-training.js';

// Bounded persistent memory for autonomous WGE learning.
// Stores sampled positions, reviewed lessons and recurring error-context patterns.
export const LEARNING_MEMORY_LIMIT = 500;
export const LEARNING_REVIEW_LIMIT = 1000;

function normalizeEntries(items, bucket, limit) {
  const valid = Array.isArray(items)
    ? items.filter(item => item && typeof item === 'object' && !Array.isArray(item))
    : [];
  return valid.slice(-limit).map((item, index) => {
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
      history: Array.isArray(item.history) ? item.history.filter(x => typeof x === 'string').slice(-150) : [],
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
      teacher: review.teacher && typeof review.teacher === 'object' ? {
        source: review.teacher.source === 'Stockfish 19' ? 'Stockfish 19' : 'unknown',
        bestMove: typeof review.teacher.bestMove === 'string' ? review.teacher.bestMove : null,
        bestScoreCp: Number.isFinite(review.teacher.bestScoreCp) ? Math.round(review.teacher.bestScoreCp) : null,
        playedScoreCp: Number.isFinite(review.teacher.playedScoreCp) ? Math.round(review.teacher.playedScoreCp) : null,
        lossCp: Number.isFinite(review.teacher.lossCp) ? Math.max(0, Math.round(review.teacher.lossCp)) : null,
        depth: Number.isFinite(review.teacher.depth) ? review.teacher.depth : 0,
        bestPv: Array.isArray(review.teacher.bestPv) ? review.teacher.bestPv.filter(x => typeof x === 'string').slice(0, 16) : [],
        playedPv: Array.isArray(review.teacher.playedPv) ? review.teacher.playedPv.filter(x => typeof x === 'string').slice(0, 16) : [],
        category: ['blunder','mistake','inaccuracy','sound','inconclusive'].includes(review.teacher.category) ? review.teacher.category : 'inconclusive',
        bestLineMotifs: Array.isArray(review.teacher.bestLineMotifs) ? [...new Set(review.teacher.bestLineMotifs.filter(x => typeof x === 'string'))].slice(0, 12) : [],
        playedLineMotifs: Array.isArray(review.teacher.playedLineMotifs) ? [...new Set(review.teacher.playedLineMotifs.filter(x => typeof x === 'string'))].slice(0, 12) : []
      } : null,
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
  const teacherReviewed = memory.reviewed.filter(item => item.teacher && item.teacher.source === 'Stockfish 19');
  const teacherCategories = teacherReviewed.reduce((counts, item) => {
    const category = item.teacher.category || 'inconclusive';
    counts[category] = (counts[category] || 0) + 1;
    return counts;
  }, {});
  const teacherPatterns = {};
  const teacherByActor = {};
  const teacherScored = teacherReviewed.filter(item => Number.isFinite(item.teacher.lossCp));
  for (const item of teacherReviewed) {
    const actor = item.actor === 'candidate' ? 'candidate' : 'champion';
    const stats = teacherByActor[actor] ||= {reviewed:0,scored:0,lossTotal:0,blunders:0,mistakes:0,inaccuracies:0,sound:0};
    stats.reviewed++;
    if (Number.isFinite(item.teacher.lossCp)) {
      stats.scored++;
      stats.lossTotal += item.teacher.lossCp;
    }
    const categoryKey = {
      blunder:'blunders', mistake:'mistakes',
      inaccuracy:'inaccuracies', sound:'sound'
    }[item.teacher.category];
    if (categoryKey) stats[categoryKey]++;
  }
  for (const stats of Object.values(teacherByActor)) {
    stats.averageLossCp = stats.scored ? Math.round(stats.lossTotal/stats.scored) : null;
    delete stats.lossTotal;
  }
  for (const item of teacherReviewed.filter(item => ['blunder','mistake','inaccuracy'].includes(item.teacher.category))) {
    // The played line is the teacher's refutation of the error; motifs in
    // the best line describe the correction, not the mistake being learned.
    const motifs = item.teacher.playedLineMotifs?.length
      ? item.teacher.playedLineMotifs
      : ['positional-refutation'];
    for (const motif of motifs) {
      teacherPatterns[motif] = (teacherPatterns[motif] || 0) + 1;
    }
  }
  const tacticalDrills = buildTacticalDrills(memory.reviewed, 200);
  const teacherDrillCount = tacticalDrills.filter(item => item.sourceEngine === 'Stockfish 19').length;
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
    teacherReviewed: teacherReviewed.length,
    teacherScored: teacherScored.length,
    teacherAverageLossCp: teacherScored.length ? Math.round(teacherScored.reduce((sum,item)=>sum+item.teacher.lossCp,0)/teacherScored.length) : null,
    teacherCategories,
    teacherByActor,
    teacherErrorPatterns: rankPatterns(teacherPatterns),
    teacherDrillCount,
    tacticalDrills
  };
}
