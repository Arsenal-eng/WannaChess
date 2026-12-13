import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { WGE } from './wge.js';

const replay = sequence => {
  let fen = WGE.startFEN;
  for (const move of sequence) {
    const next = WGE.play(fen, move);
    if (!next) throw new Error('Illegal recorded-game fixture move: ' + move);
    fen = WGE.toFEN(next);
  }
  return fen;
};

// These are recorded-game blunder positions already covered by the core
// regression suite. This matrix checks whether selective pruning changes
// the engine's ability to reject the same known losing moves.
const POSITIONS = [
  {
    name: 'Sicilian bishop donation',
    sequence: ['e2e4','c7c5','d2d3','e7e5','b1c3','b8c6'],
    forbiddenMove: 'c1f4'
  },
  {
    name: 'Immediate promotion threat',
    sequence: [
      'e2e4','c7c5','d2d3','e7e5','b1c3','b8c6','c1f4','e5f4',
      'g1f3','d7d6','d3d4','c5d4','f3d4','c6d4','d1d4','d8a5',
      'd4f6','g8f6','e1c1','a5c3','b2c3','f6e4','d1e1','d6d5',
      'f2f3','f8a3','c1d1','e8g8','f3e4','f8d8','e4d5','d8d5',
      'f1d3','c8g4','d1d2','d5d3','c2d3','f4f3','h1g1','f3f2'
    ],
    forbiddenMove: 'e1e6'
  },
  {
    name: 'Rook takes h2 while queen is en prise',
    sequence: [
      'd2d4','g8f6','c2c4','d7d6','g1f3','c8d7','b1c3','h7h6',
      'e2e4','f6e4','c3e4','f7f5','e4d6','e7d6','c1g5','h6g5',
      'f3g5','d8g5','d4d5','d7a4','d1a4','e8f7','f2f4','g5f4','g2g3'
    ],
    forbiddenMove: 'h8h2'
  },
  {
    name: 'Queen takes d6 into bishop recapture',
    sequence: [
      'd2d4','g8f6','c2c4','d7d6','g1f3','c8d7','b1c3','h7h6',
      'e2e4','f6e4','c3e4','f7f5','e4d6','e7d6','c1g5','h6g5',
      'f3g5','d8g5','d4d5','d7a4','d1a4','e8f7','f2f4','g5f4',
      'g2g3','h8h2','g3f4','h2h1','e1d2','h1h2','d2e3','h2b2',
      'a4a3','b2h2','a1e1','b8d7','e1e2','a8e8','e3d2','h2e2',
      'f1e2','a7a6'
    ],
    forbiddenMove: 'a3d6'
  },
  {
    name: 'Queen moves onto a hanging square',
    fen: 'r1b1kbnr/pp3ppp/3p4/q7/3QPp2/2NP4/PPP2PPP/R3KB1R w KQkq - 3 9',
    forbiddenMove: 'd4f6'
  }
];

const VARIANTS = [
  { id: 'full', disableNullMove: false, disableLMR: false },
  { id: 'no-nmp', disableNullMove: true, disableLMR: false },
  { id: 'no-lmr', disableNullMove: false, disableLMR: true },
  { id: 'neither', disableNullMove: true, disableLMR: true }
];

const config = {
  depth: 4,
  maxDepth: 4,
  maxNodes: 65000,
  timeMs: 2200,
  useBook: false,
  fastMode: true
};
const results = [];
let failures = 0;

for (const position of POSITIONS) {
  const fen = position.fen || replay(position.sequence);
  for (const variant of VARIANTS) {
    const started = performance.now();
    const result = WGE.bestMove(fen, {
      ...config,
      disableNullMove: variant.disableNullMove,
      disableLMR: variant.disableLMR
    });
    const row = {
      position: position.name,
      variant: variant.id,
      forbiddenMove: position.forbiddenMove,
      bestMove: result.move || null,
      rejectedKnownBlunder: result.move !== position.forbiddenMove,
      legalMove: WGE.legalMoves(fen).some(move => move.uci === result.move),
      depth: result.depth,
      nodes: result.nodes,
      elapsedMs: +(performance.now() - started).toFixed(1),
      scoreCp: result.score,
      pv: result.pv || [],
      nullMoveAttempts: result.nullMoveAttempts || 0,
      nullCutoffs: result.nullCutoffs || 0,
      lmrReductions: result.lmrReductions || 0,
      lmrResearches: result.lmrResearches || 0,
      forbiddenMoveSafety: (result.rootQuickSafetyDiagnostics || [])
        .find(item => item.move === position.forbiddenMove) || null
    };
    results.push(row);
    if (!row.rejectedKnownBlunder || !row.bestMove || !row.legalMove) failures++;
    if (position.name === 'Rook takes h2 while queen is en prise' &&
        (!row.forbiddenMoveSafety || row.forbiddenMoveSafety.unresolvedExposurePenaltyCp <= 0))
      failures++;
    process.stdout.write(JSON.stringify(row) + '\n');
  }
}

const byPosition = Object.fromEntries(POSITIONS.map(position => {
  const group = results.filter(row => row.position === position.name);
  return [position.name, {
    forbiddenMove: position.forbiddenMove,
    variants: group.map(row => ({
      variant: row.variant,
      bestMove: row.bestMove,
      depth: row.depth,
      rejectedKnownBlunder: row.rejectedKnownBlunder
    })),
    moveAgreement: group.every(row => row.bestMove === group[0]?.bestMove),
    allVariantsRejectedBlunder: group.every(row => row.rejectedKnownBlunder)
  }];
}));

const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  engine: WGE.name,
  engineVersion: WGE.version,
  config,
  summary: {
    positions: POSITIONS.length,
    variants: VARIANTS.length,
    searches: results.length,
    failures,
    allKnownBlundersRejected: results.every(row => row.rejectedKnownBlunder),
    completedAtLeastDepthTwo: results.filter(row => row.depth >= 2).length,
    incompleteSearches: results.filter(row => row.depth < 2).length
  },
  byPosition,
  results,
  note: 'Deterministic regression matrix over recorded WGE blunders. This tests known tactical safety, not Elo or objective best-move strength.'
};

await fs.mkdir(new URL('./training/', import.meta.url), { recursive: true });
await fs.writeFile(
  new URL('./training/latest-pruning-tactical.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\n'
);
console.log('WGE_PRUNING_TACTICAL_JSON=' + JSON.stringify(report));
if (failures) process.exitCode = 1;
