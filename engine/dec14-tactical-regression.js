import { WGE } from './wge.js';

const replay = sequence => {
  let fen = WGE.startFEN;
  for (const move of sequence) {
    const next = WGE.play(fen, move);
    if (!next) throw new Error('Illegal Dec 14 fixture move: ' + move);
    fen = WGE.toFEN(next);
  }
  return fen;
};

const line = [
  'e2e4','e7e5','b1c3','b8c6','g1f3','d8f6','c3d5','f6d8',
  'd2d4','f8d6','c2c4','e5d4','f3d4','c6e7','d4e7','d8e7',
  'f2f3','e7h4','e1e2','d6h2','d5c6','d7c6','c1e3','c8e6',
  'h1h2','e6c4','e2d2','a8d8'
];

const checkpoints = [
  {
    name: 'bishop walks onto the d-file rook',
    sequence: line,
    forbiddenMove: 'e3d4'
  },
  {
    name: 'second bishop is captured on d3',
    sequence: [...line,'e3d4','d8d4'],
    forbiddenMove: 'f1d3'
  },
  {
    name: 'queen walks onto the bishop diagonal',
    sequence: [...line,'e3d4','d8d4','f1d3','d4d3','d2e2','d3b3'],
    forbiddenMove: 'd1d3'
  }
];

const config = {
  depth: 4, maxDepth: 4, maxNodes: 65000, timeMs: 2200,
  useBook: false, fastMode: false
};
const failures = [];
const rows = [];

for (const fixture of checkpoints) {
  const fen = replay(fixture.sequence);
  const legal = WGE.legalMoves(fen).some(move => move.uci === fixture.forbiddenMove);
  if (!legal) throw new Error('Forbidden move is not legal in fixture: ' + fixture.name);
  const result = WGE.bestMove(fen, config);
  const diagnostic = (result.rootQuickSafetyDiagnostics || [])
    .find(item => item.move === fixture.forbiddenMove) || null;
  const row = {
    name: fixture.name, fen, forbiddenMove: fixture.forbiddenMove,
    bestMove: result.move, depth: result.depth, nodes: result.nodes,
    rejected: result.move !== fixture.forbiddenMove,
    legalBestMove: WGE.legalMoves(fen).some(move => move.uci === result.move),
    safetyDiagnostic: diagnostic
  };
  rows.push(row);
  console.log(JSON.stringify(row));
  if (!row.rejected || !row.legalBestMove) failures.push(fixture.name + ': engine selected forbidden move or no legal move');
  if (!diagnostic || !(diagnostic.penalty > 0)) failures.push(fixture.name + ': no positive root safety penalty for known tactical blunder');
}

console.log(JSON.stringify({
  suite: 'Dec 14 recorded-game tactical regression',
  searches: rows.length, failures, passed: failures.length === 0, config, rows
}, null, 2));
if (failures.length) process.exitCode = 1;
