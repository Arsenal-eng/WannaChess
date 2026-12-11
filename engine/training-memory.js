// Bounded persistent memory for autonomous WGE learning.
// This stores positions and reviewed lessons; it does not change Champion parameters.
export const LEARNING_MEMORY_LIMIT = 500;
export const LEARNING_REVIEW_LIMIT = 1000;

export function createLearningMemory(input = {}) {
  input = input && typeof input === 'object' ? input : {};
  return {
    schemaVersion: 1,
    pending: Array.isArray(input.pending) ? input.pending.slice(-LEARNING_MEMORY_LIMIT) : [],
    reviewed: Array.isArray(input.reviewed) ? input.reviewed.slice(-LEARNING_REVIEW_LIMIT) : [],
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
  return {
    pending: memory.pending.length,
    reviewed: memory.reviewed.length,
    recorded: memory.totals.recorded,
    totalReviewed: memory.totals.reviewed,
    blunders: memory.totals.blunders,
    mistakes: memory.totals.mistakes,
    inaccuracies: memory.totals.inaccuracies,
    categories: memory.reviewed.reduce((counts, item) => {
      counts[item.category] = (counts[item.category] || 0) + 1;
      return counts;
    }, {})
  };
}
