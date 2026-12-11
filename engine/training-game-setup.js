// Paired candidate-vs-Champion games: same opening, opposite candidate colors.
export function trainingGameSetup(gameNo, openingCount) {
  if (!Number.isInteger(gameNo) || gameNo < 1) {
    throw new RangeError('gameNo must be a positive integer');
  }
  if (!Number.isInteger(openingCount) || openingCount < 1) {
    throw new RangeError('openingCount must be a positive integer');
  }
  const pairIndex = Math.floor((gameNo - 1) / 2);
  return {
    pairIndex,
    openingIndex: pairIndex % openingCount,
    candidateColor: gameNo % 2 === 1 ? 'w' : 'b'
  };
}
