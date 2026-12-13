import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { WGE } from './wge.js';

// Focused investigation of the only stable move disagreement in the
// pruning matrix. Each root candidate is searched independently so its
// score is not hidden by root move ordering.
const FEN = '8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1';
const CANDIDATES = ['d5b5', 'd5d7'];
const VARIANTS = [
  { id: 'lmr-on', disableLMR: false },
  { id: 'lmr-off', disableLMR: true }
];
const config = {
  depth: 9,
  maxDepth: 9,
  maxNodes: 500000,
  timeMs: 20000,
  useBook: false,
  fastMode: true
};

const legal = new Set(WGE.legalMoves(FEN).map(move => move.uci));
const results = [];
for (const candidate of CANDIDATES) {
  if (!legal.has(candidate)) throw new Error('Illegal candidate move: ' + candidate);
  for (const variant of VARIANTS) {
    const started = performance.now();
    const result = WGE.bestMove(FEN, {
      ...config,
      searchMoves: [candidate],
      disableNullMove: true,
      disableLMR: variant.disableLMR
    });
    results.push({
      candidate,
      variant: variant.id,
      selectedMove: result.move || null,
      legalMove: legal.has(result.move),
      depth: result.depth,
      nodes: result.nodes,
      elapsedMs: +(performance.now() - started).toFixed(1),
      scoreCp: result.score,
      pv: result.pv || [],
      lmrReductions: result.lmrReductions || 0,
      lmrResearches: result.lmrResearches || 0,
      rootSearchDiagnostics: result.rootSearchDiagnostics || null
    });
  }
}

const byCandidate = Object.fromEntries(CANDIDATES.map(candidate => {
  const group = results.filter(row => row.candidate === candidate);
  const on = group.find(row => row.variant === 'lmr-on');
  const off = group.find(row => row.variant === 'lmr-off');
  return [candidate, {
    lmrOnScoreCp: on?.scoreCp ?? null,
    lmrOffScoreCp: off?.scoreCp ?? null,
    noLmrMinusLmrCp: on && off ? +(off.scoreCp - on.scoreCp).toFixed(2) : null,
    lmrOnDepth: on?.depth ?? 0,
    lmrOffDepth: off?.depth ?? 0
  }];
}));
const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  engine: WGE.name,
  engineVersion: WGE.version,
  fen: FEN,
  config: { ...config, disableNullMove: true, rootCandidates: CANDIDATES },
  summary: {
    searches: results.length,
    legalCandidates: CANDIDATES.every(candidate => legal.has(candidate)),
    completedAtLeastDepthSix: results.filter(row => row.depth >= 6).length,
    completedAtRequestedDepth: results.filter(row => row.depth >= config.depth).length
  },
  byCandidate,
  results,
  note: 'Fixed-root-candidate search with NMP disabled in both variants. Scores are WGE self-evaluations, not objective truth; compare candidate deltas only when completed depths match.'
};
await fs.mkdir(new URL('./training/', import.meta.url), { recursive: true });
await fs.writeFile(
  new URL('./training/latest-lmr-rook-endgame-deep.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\\n'
);
console.log('WGE_LMR_ROOK_ENDGAME_DEEP_JSON=' + JSON.stringify(report));
