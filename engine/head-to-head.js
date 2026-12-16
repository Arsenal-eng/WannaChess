import fs from 'node:fs/promises';
import { WGE as baseline } from './wge-baseline-00d1d385.js';
import { WGE as candidate } from './wge.js';

const OPENINGS = [
  { name: 'open-e4', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' },
  { name: 'queens-gambit', fen: 'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3' },
  { name: 'sicilian', fen: 'r1bqkbnr/pp2pppp/2n5/2ppP3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4' },
  { name: 'kings-gambit', fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/8/PPPP1P1P/RNBQKBNR b KQkq g3 0 2' }
];

const args = Object.fromEntries(process.argv.slice(2).reduce((out, token, index, all) => {
  if (token.startsWith('--')) out.push([token.slice(2), all[index + 1]]);
  return out;
}, []));
const depth = Math.max(1, Math.min(6, Number(args.depth) || 3));
const timeMs = Math.max(100, Math.min(2000, Number(args['time-ms']) || 300));
const maxNodes = Math.max(5000, Number(args.nodes) || 30000);
const gamesPerOpening = Math.max(2, Math.min(4, Number(args['games-per-opening']) || 2));
const maxPlies = Math.max(40, Math.min(200, Number(args['max-plies']) || 120));

function outcomeForWinner(winner, candidateColor) {
  if (!winner) return 'draw';
  return winner === candidateColor ? 'win' : 'loss';
}

function playGame(opening, gameNo, candidateColor) {
  let fen = opening.fen;
  const history = [fen];
  const moves = [];
  let terminal = null;
  let lastSearch = null;
  for (let ply = 0; ply < maxPlies; ply++) {
    const status = candidate.gameStatus(fen, history.slice(0, -1));
    if (status.terminal) {
      terminal = { status: status.status, reason: status.reason || null };
      break;
    }
    const color = fen.split(' ')[1];
    const engine = color === candidateColor ? candidate : baseline;
    const search = engine.bestMove(fen, {
      depth, maxDepth: depth, maxNodes, timeMs,
      useBook: false, fastMode: true,
      history: history.slice(0, -1)
    });
    lastSearch = { depth: search.depth, nodes: search.nodes };
    if (!search.move) {
      terminal = { status: 'no-legal-move', reason: 'search-returned-no-move' };
      break;
    }
    const next = engine.play(fen, search.move);
    if (!next) throw new Error('Illegal move returned: ' + search.move + ' in ' + fen);
    fen = engine.toFEN(next);
    moves.push({ color, uci: search.move, depth: search.depth, nodes: search.nodes });
    history.push(fen);
  }

  if (!terminal) {
    const status = candidate.gameStatus(fen, history.slice(0, -1));
    terminal = status.terminal
      ? { status: status.status, reason: status.reason || null }
      : { status: 'adjudicated-draw', reason: 'maximum-plies-reached' };
  }

  const sideToMove = fen.split(' ')[1];
  let winner = null;
  if (terminal.status === 'checkmate') winner = sideToMove === 'w' ? 'b' : 'w';
  const outcome = terminal.status === 'checkmate'
    ? outcomeForWinner(winner, candidateColor)
    : 'draw';
  return {
    gameNo, opening: opening.name, candidateColor, outcome,
    terminal, plies: moves.length, finalFen: fen,
    moves, lastSearch
  };
}

const games = [];
for (let openingIndex = 0; openingIndex < OPENINGS.length; openingIndex++) {
  for (let pair = 0; pair < gamesPerOpening / 2; pair++) {
    const candidateColors = pair % 2 === 0 ? ['w', 'b'] : ['b', 'w'];
    for (const candidateColor of candidateColors) {
      const gameNo = games.length + 1;
      const game = playGame(OPENINGS[openingIndex], gameNo, candidateColor);
      games.push(game);
      process.stdout.write(JSON.stringify({
        gameNo, opening: game.opening, candidateColor,
        outcome: game.outcome, plies: game.plies, terminal: game.terminal
      }) + '\\n');
    }
  }
}

const completed = games.filter(game => ['win', 'draw', 'loss'].includes(game.outcome));
const wins = completed.filter(game => game.outcome === 'win').length;
const draws = completed.filter(game => game.outcome === 'draw').length;
const losses = completed.filter(game => game.outcome === 'loss').length;
const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  candidate: { name: candidate.name, version: candidate.version },
  baseline: { name: baseline.name, version: baseline.version },
  config: { depth, timeMs, maxNodes, gamesPerOpening, maxPlies, openings: OPENINGS.map(item => item.name), openingBook: false, fastMode: true },
  summary: {
    games: completed.length, wins, draws, losses,
    scorePercent: completed.length ? Number((100 * (wins + draws / 2) / completed.length).toFixed(2)) : null,
    candidateWhite: completed.filter(game => game.candidateColor === 'w').length,
    candidateBlack: completed.filter(game => game.candidateColor === 'b').length,
    meanPlies: completed.length ? Number((completed.reduce((sum, game) => sum + game.plies, 0) / completed.length).toFixed(1)) : null
  },
  games,
  note: 'Paired fixed-opening engine-vs-engine result, not an Elo estimate. Increase game count and vary openings before drawing strength conclusions.'
};
await fs.mkdir(new URL('./training/', import.meta.url), { recursive: true });
await fs.writeFile(new URL('./training/latest-head-to-head.json', import.meta.url), JSON.stringify(report, null, 2) + '\\n');
console.log('WGE_HEAD_TO_HEAD_JSON=' + JSON.stringify(report));
