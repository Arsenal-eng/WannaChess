import { performance } from 'node:perf_hooks';
import { WGE } from './wge.js';
const positions=[
{name:'start',fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'},
{name:'open-centre',fen:'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'},
{name:'queens-gambit',fen:'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3'},
{name:'sicilian',fen:'r1bqkbnr/pp2pppp/2n5/2ppP3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4'},
{name:'rook-endgame',fen:'8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1'},
{name:'tactical',fen:'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9'}];
const config={depth:3,maxDepth:3,maxNodes:18000,timeMs:20000,useBook:false,fastMode:true};
const rows=[];
for(const p of positions){
 const fresh=WGE.createTranspositionTable(50000), kept=WGE.createTranspositionTable(50000);
 const run=table=>{const t=performance.now();const result=WGE.bestMove(p.fen,{...config,transpositionTable:table});return {result,ms:performance.now()-t,stats:WGE.getTranspositionTableStats(table)}};
 const cold=run(fresh), first=run(kept), warm=run(kept);
 const sig=r=>({move:r.move??null,score:r.score??null,depth:r.depth??null});
 const legal=r=>!!r.move&&WGE.legalMoves(p.fen).some(m=>m.uci===r.move);
 rows.push({position:p.name,cold:{...sig(cold.result),nodes:cold.result.nodes,ttHits:cold.result.ttHits,ms:+cold.ms.toFixed(2)},persistentFirst:{...sig(first.result),nodes:first.result.nodes,ttHits:first.result.ttHits,ms:+first.ms.toFixed(2),entries:first.stats.entries},persistentWarm:{...sig(warm.result),nodes:warm.result.nodes,ttHits:warm.result.ttHits,ms:+warm.ms.toFixed(2),entries:warm.stats.entries},legal:legal(cold.result)&&legal(first.result)&&legal(warm.result),stable:JSON.stringify(sig(first.result))===JSON.stringify(sig(warm.result)),equivalent:JSON.stringify(sig(cold.result))===JSON.stringify(sig(warm.result))});
}
const params=WGE.getEvaluationParameters(), table=WGE.createTranspositionTable(50000);
WGE.bestMove(positions[0].fen,{...config,transpositionTable:table});
const populated=WGE.getTranspositionTableStats(table).entries;
WGE.setEvaluationParameters({...params,middlegamePlan:params.middlegamePlan===1?1.01:1});
WGE.bestMove('8/8/8/8/8/8/4k3/7K w - - 0 1',{...config,transpositionTable:table});
const afterChange=WGE.getTranspositionTableStats(table).entries;
WGE.setEvaluationParameters(params);
const report={createdAt:new Date().toISOString(),positions:rows,summary:{count:rows.length,allLegal:rows.every(x=>x.legal),allWarmStable:rows.every(x=>x.stable),sameMoveScoreAsCold:rows.every(x=>x.equivalent),totalColdMs:+rows.reduce((s,x)=>s+x.cold.ms,0).toFixed(2),totalWarmMs:+rows.reduce((s,x)=>s+x.persistentWarm.ms,0).toFixed(2),medianWarmSpeedup:+rows.map(x=>x.cold.ms/Math.max(.01,x.persistentWarm.ms)).sort((a,b)=>a-b)[Math.floor(rows.length/2)].toFixed(3)},invalidation:{populated,entriesAfterParameterChange:afterChange,passed:populated>0&&afterChange===0},note:'Repeated identical FEN microbenchmark; not an Elo or game-strength test.'};
console.log(JSON.stringify(report,null,2));
if(!report.summary.allLegal||!report.summary.allWarmStable||!report.summary.sameMoveScoreAsCold||!report.invalidation.passed)process.exitCode=1;
