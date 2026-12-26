import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { WGE as BaselineWGE } from './snapshots/weytzeug-current-2026-12-26.js';
import { WGE as CachedWGE } from './wge.js';

const positions=[
  {name:'start',fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'},
  {name:'open-centre',fen:'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'},
  {name:'queens-gambit',fen:'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3'},
  {name:'rook-endgame',fen:'8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1'}
];
const config={depth:3,maxDepth:3,maxNodes:12000,timeMs:30000,useBook:false,fastMode:true};
const signature=result=>({
  move:result.move??null,score:result.score??null,depth:result.depth??null,
  nodes:result.nodes??null,pv:Array.isArray(result.pv)?result.pv.slice():[]
});
const median=values=>{
  const sorted=values.slice().sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)]||0;
};
const rows=[];
for(const item of positions){
  const legalBaseline=BaselineWGE.legalMoves(item.fen).map(move=>move.uci);
  const legalCached=CachedWGE.legalMoves(item.fen).map(move=>move.uci);
  if(JSON.stringify(legalBaseline)!==JSON.stringify(legalCached))
    throw new Error('Legal move mismatch in '+item.name);
  const perftBaseline=BaselineWGE.perft(BaselineWGE.position(item.fen),2);
  const perftCached=CachedWGE.perft(CachedWGE.position(item.fen),2);
  if(perftBaseline!==perftCached)throw new Error('Perft mismatch in '+item.name);

  // Warm both implementations before measuring. Search limits are node-bound
  // so the comparison is deterministic rather than dependent on wall-clock.
  BaselineWGE.bestMove(item.fen,config);
  CachedWGE.bestMove(item.fen,config);
  const baselineTimes=[],cachedTimes=[];
  let baselineResult=null,cachedResult=null;
  for(let sample=0;sample<3;sample++){
    let started=performance.now();
    baselineResult=BaselineWGE.bestMove(item.fen,config);
    baselineTimes.push(performance.now()-started);
    started=performance.now();
    cachedResult=CachedWGE.bestMove(item.fen,config);
    cachedTimes.push(performance.now()-started);
  }
  const baseline=signature(baselineResult),cached=signature(cachedResult);
  const equivalent=JSON.stringify(baseline)===JSON.stringify(cached);
  if(!equivalent)throw new Error('Search result mismatch in '+item.name+': '+JSON.stringify({baseline,cached}));
  const baselineMs=median(baselineTimes),cachedMs=median(cachedTimes);
  rows.push({
    position:item.name,move:cached.move,score:cached.score,depth:cached.depth,nodes:cached.nodes,
    baselineMedianMs:+baselineMs.toFixed(2),cachedMedianMs:+cachedMs.toFixed(2),
    speedup:+(baselineMs/Math.max(.01,cachedMs)).toFixed(3),
    legalMoves:legalCached.length,perftDepth2:perftCached,equivalent
  });
}
const averageSpeedup=rows.reduce((sum,row)=>sum+row.speedup,0)/Math.max(1,rows.length);
const report={
  createdAt:new Date().toISOString(),
  config,
  positions:rows,
  summary:{
    count:rows.length,allEquivalent:rows.every(row=>row.equivalent),
    averageSpeedup:+averageSpeedup.toFixed(3),
    note:'Compares the saved pre-optimization engine snapshot against the search hot-path allocation. Exact move, score, completed depth, node count, legal moves, and perft must match. Timing is a local microbenchmark, not an Elo result.'
  }
};
await mkdir('./engine/training',{recursive:true});
await writeFile('./engine/training/search-hot-path-benchmark.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
if(!report.summary.allEquivalent)process.exitCode=1;
