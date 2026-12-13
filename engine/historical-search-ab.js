import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { WGE as Current } from './wge.js';
import { WGE as Baseline } from './wge-baseline-00d1d385.js';

const replay = sequence => {
  let fen = Current.startFEN;
  for (const move of sequence) {
    const next = Current.play(fen, move);
    if (!next) throw new Error('Illegal historical fixture move: ' + move);
    fen = Current.toFEN(next);
  }
  return fen;
};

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
  }
];

const config = {
  depth: 4, maxDepth: 4, maxNodes: 65000, timeMs: 2200,
  useBook: false, fastMode: false
};
const results = [];
let regressions = 0;

for (const position of POSITIONS) {
  const fen = replay(position.sequence);
  const started = performance.now();
  const baseline = Baseline.bestMove(fen, config);
  const baselineMs = +(performance.now() - started).toFixed(1);
  const currentStarted = performance.now();
  const current = Current.bestMove(fen, config);
  const currentMs = +(performance.now() - currentStarted).toFixed(1);
  const baselineRejected = baseline.move !== position.forbiddenMove;
  const currentRejected = current.move !== position.forbiddenMove;
  const regression = baselineRejected && !currentRejected;
  if (regression) regressions++;
  const row = {
    position: position.name,
    forbiddenMove: position.forbiddenMove,
    baseline: {
      move: baseline.move || null, depth: baseline.depth, nodes: baseline.nodes,
      elapsedMs: baselineMs, scoreCp: baseline.score, pv: baseline.pv || []
    },
    current: {
      move: current.move || null, depth: current.depth, nodes: current.nodes,
      elapsedMs: currentMs, scoreCp: current.score, pv: current.pv || []
    },
    baselineRejectedKnownBlunder: baselineRejected,
    currentRejectedKnownBlunder: currentRejected,
    regression
  };
  results.push(row);
  process.stdout.write(JSON.stringify(row) + '\\n');
}

const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  baseline: '00d1d3854e',
  currentVersion: Current.version,
  config,
  summary: {
    positions: POSITIONS.length,
    comparisons: results.length,
    regressions,
    baselineRejected: results.filter(x => x.baselineRejectedKnownBlunder).length,
    currentRejected: results.filter(x => x.currentRejectedKnownBlunder).length,
    moveDisagreements: results.filter(x => x.baseline.move !== x.current.move).length
  },
  results,
  note: 'Historical fixed-limit comparison against commit 00d1d3854e. Search scores are not directly comparable across engine versions; known-blunder avoidance and move/PV changes are diagnostic, not Elo.'
};

await fs.mkdir(new URL('./training/', import.meta.url), { recursive: true });
await fs.writeFile(
  new URL('./training/latest-historical-search-ab.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\\n'
);
console.log('WGE_HISTORICAL_SEARCH_AB_JSON=' + JSON.stringify(report));
if (regressions) process.exitCode = 1;
