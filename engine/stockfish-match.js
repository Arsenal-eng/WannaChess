// Fixed, paired WGE-vs-Stockfish match schedule and reporting metrics.
export const STOCKFISH_MATCH_GAMES = 4;
export const STOCKFISH_MATCH_DEPTH = 10;
export const STOCKFISH_MATCH_MAX_PLIES = 200;

export function stockfishMatchSetup(gameNo, openingCount = 2) {
  if (!Number.isInteger(gameNo) || gameNo < 1) throw new RangeError('gameNo must be a positive integer');
  if (!Number.isInteger(openingCount) || openingCount < 1) throw new RangeError('openingCount must be a positive integer');
  const pairIndex = Math.floor((gameNo - 1) / 2);
  return {
    pairIndex,
    openingIndex: pairIndex % openingCount,
    wgeColor: gameNo % 2 === 1 ? 'w' : 'b'
  };
}

function average(values) {
  return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)) : null;
}

function summarizeColor(games, color) {
  const selected = games.filter(game => game.wgeColor === color);
  return {
    games: selected.length,
    wins: selected.filter(game => game.outcome === 'win').length,
    draws: selected.filter(game => game.outcome === 'draw').length,
    losses: selected.filter(game => game.outcome === 'loss').length,
    meanPlies: average(selected.map(game => game.plies))
  };
}

export function summarizeStockfishMatches(games = []) {
  const completed = games.filter(game => game?.completed === true &&
    ['win', 'draw', 'loss'].includes(game.outcome) && Number.isFinite(game.plies));
  const wins = completed.filter(game => game.outcome === 'win').length;
  const draws = completed.filter(game => game.outcome === 'draw').length;
  const losses = completed.filter(game => game.outcome === 'loss').length;
  return {
    games: completed.length,
    wins,
    draws,
    losses,
    scorePercent: completed.length
      ? Number((100 * (wins + 0.5 * draws) / completed.length).toFixed(2))
      : null,
    meanPlies: average(completed.map(game => game.plies)),
    meanLossPlies: average(completed.filter(game => game.outcome === 'loss').map(game => game.plies)),
    white: summarizeColor(completed, 'w'),
    black: summarizeColor(completed, 'b')
  };
}
