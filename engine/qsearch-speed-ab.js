import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { WGE as Candidate } from './wge.js';

const BASELINE_SHA = '55c7ac17b481bcc3658c1ddd88e21230f2a468fa';
const baselinePath = new URL('./.wge-pre-qsearch-baseline-' + process.pid + '.mjs', import.meta.url);

const POSITIONS = [
  { name: 'starting-position', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' },
  { name: 'open-center', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3' },
  { name: 'queens-gambit', fen: 'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3' },
  { name: 'sicilian', fen: 'r1bqkbnr/pp2pppp/2n5/2ppP3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4' },
  { name: 'tactical-middlegame', fen: 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9' },
  { name: 'rook-endgame', fen: '8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1' },
  { name: 'minor-piece-endgame', fen: '8/5pk1/6p1/3b4/3B4/5PK1/8/8 w - - 0 1' },
  { name: 'king-attack', fen: 'r1b2rk1/ppp2ppp/2n1pn2/2bqp3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 8' },
  { name: 'hanging-queen', fen: '7k/8/8/5n2/3Q4/8/8/7K w - - 0 1' },
  { name: 'supported-queen', fen: '7k/8/8/5n2/3Q4/8/8/3R3K w - - 0 1' },
  { name: 'counter-threat', fen: 'q6k/8/8/8/8/1n6/8/R6K w - - 0 1' },
  { name: 'tactical-extension', fen: 'r6k/8/8/8/4B3/8/8/Q6K w - - 0 1' },
  { name: 'passed-pawns', fen: '7k/8/8/8/3PP3/8/8/4K3 w - - 0 1' },
  { name: 'king-opposition', fen: '8/8/4k3/8/4K3/8/8/8 w - - 0 1' },
  { name: 'check-evasion', fen: '4k3/8/8/8/8/8/4r3/4K3 w - - 0 1' },
  { name: 'promotion', fen: '7k/P7/8/8/8/8/8/7K w - - 0 1' },
  { name: 'queen-hanging-square', fen: 'r1b1kbnr/pp3ppp/3p4/q7/3QPp2/2NP4/PPP2PPP/R3KB1R w KQkq - 3 9' }
];

const config = {
  depth: 3,
  maxDepth: 3,
  maxNodes: 20000,
  timeMs: 30000,
  useBook: false,
  fastMode: true
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  try {
    try {
      execFileSync('git', ['cat-file', '-e', BASELINE_SHA + '^{commit}'], { stdio: 'ignore' });
    } catch {
      execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', BASELINE_SHA], { stdio: 'inherit' });
    }
    const source = execFileSync('git', ['show', BASELINE_SHA + ':engine/wge.js'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    await fs.writeFile(baselinePath, source, 'utf8');
    const { WGE: Baseline } = await import(pathToFileURL(baselinePath.pathname).href);

    // Warm both JIT paths before collecting paired timings.
    Baseline.bestMove(POSITIONS[0].fen, { ...config, depth: 2, maxDepth: 2, maxNodes: 4000 });
    Candidate.bestMove(POSITIONS[0].fen, { ...config, depth: 2, maxDepth: 2, maxNodes: 4000 });

    const results = [];
    let mismatches = 0;
    for (let i = 0; i < POSITIONS.length; i++) {
      const item = POSITIONS[i];
      let baseline, candidate, baselineMs, candidateMs;
      const runBaseline = () => {
        const start = performance.now();
        const result = Baseline.bestMove(item.fen, config);
        return { result, elapsed: performance.now() - start };
      };
      const runCandidate = () => {
        const start = performance.now();
        const result = Candidate.bestMove(item.fen, config);
        return { result, elapsed: performance.now() - start };
      };
      let b, c;
      if (i % 2 === 0) { b = runBaseline(); c = runCandidate(); }
      else { c = runCandidate(); b = runBaseline(); }
      baseline = b.result; baselineMs = b.elapsed;
      candidate = c.result; candidateMs = c.elapsed;
      const signature = result => ({
        move: result.move ?? null,
        score: result.score ?? null,
        depth: result.depth ?? null,
        nodes: result.nodes ?? null,
        pv: result.pv ?? [],
        stopReason: result.stopReason ?? result.limitReason ?? null
      });
      const before = signature(baseline), after = signature(candidate);
      const baselineLegal = !!baseline.move && Baseline.legalMoves(item.fen).some(move => move.uci === baseline.move);
      const candidateLegal = !!candidate.move && Candidate.legalMoves(item.fen).some(move => move.uci === candidate.move);
      const identical = same(before, after) && baselineLegal && candidateLegal;
      if (!identical) mismatches++;
      const speedup = baselineMs / Math.max(0.01, candidateMs);
      const row = {
        name: item.name, identical, baselineLegal, candidateLegal,
        baseline: { ...before, elapsedMs: +baselineMs.toFixed(2), nps: Math.round(before.nodes * 1000 / baselineMs) },
        candidate: { ...after, elapsedMs: +candidateMs.toFixed(2), nps: Math.round(after.nodes * 1000 / candidateMs) },
        speedup: +speedup.toFixed(3)
      };
      results.push(row);
      process.stdout.write(JSON.stringify(row) + '\n');
    }
    const speedups = results.map(row => row.speedup).sort((a,b)=>a-b);
    const medianSpeedup = speedups[Math.floor(speedups.length / 2)] || 1;
    const report = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      positionSet: 'curated-17',
      baselineCommit: BASELINE_SHA,
      baselineVersion: Baseline.version,
      candidateVersion: Candidate.version,
      config,
      summary: {
        positions: results.length,
        identical: results.length - mismatches,
        mismatches,
        medianSpeedup: +medianSpeedup.toFixed(3),
        meanSpeedup: +(results.reduce((sum,row)=>sum+row.speedup,0)/results.length).toFixed(3),
        totalBaselineNodes: results.reduce((sum,row)=>sum+(row.baseline.nodes||0),0),
        totalCandidateNodes: results.reduce((sum,row)=>sum+(row.candidate.nodes||0),0)
      },
      results,
      note: 'Paired fixed-node comparison on 17 curated benchmark/tactical positions against the exact parent commit before QSearch optimization. This is not the earlier user-supplied 17-position set. Timing is indicative; promote only when all search signatures match and both moves are legal.'
    };
    await fs.mkdir(new URL('./training/', import.meta.url), { recursive: true });
    await fs.writeFile(new URL('./training/latest-qsearch-speed-ab.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
    process.stdout.write('WGE_QSEARCH_SPEED_AB_JSON=' + JSON.stringify(report) + '\n');
    if (mismatches) process.exitCode = 1;
  } finally {
    await fs.rm(baselinePath, { force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
