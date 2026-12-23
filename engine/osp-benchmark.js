import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { WGE } from './wge.js';

const OPENINGS=[
  {name:"Queen's Gambit",moves:['d2d4','d7d5','c2c4']},
  {name:"King's Gambit",moves:['e2e4','e7e5','f2f4']},
  {name:'Italian Game',moves:['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5']},
  {name:'Sicilian Defense',moves:['e2e4','c7c5']},
  {name:"King's Indian Defense",moves:['d2d4','g8f6','c2c4','g7g6','b1c3','f8g7']},
  {name:'Scandinavian Defense',moves:['e2e4','d7d5','e4d5','d8d5']}
];
const args=Object.fromEntries(process.argv.slice(2).map((value,index,all)=>
  value.startsWith('--')?[value.slice(2),all[index+1]]:null).filter(Boolean));
const depth=Math.max(1,Math.min(5,Number(args.depth)||2));
const timeMs=Math.max(250,Math.min(3000,Number(args['time-ms'])||1200));
const maxNodes=Math.max(10000,Number(args.nodes)||120000);

function replay(moves) {
  let fen=WGE.startFEN;
  const history=[fen];
  for(const move of moves) {
    const next=WGE.play(fen,move);
    if(!next)throw new Error('Invalid OSP benchmark fixture move: '+move);
    fen=WGE.toFEN(next);
    history.push(fen);
  }
  return {fen,history:history.slice(0,-1)};
}
function summarize(result,elapsedMs) {
  return {
    move:result.move||null,depth:result.depth,nodes:result.nodes,
    elapsedMs:+elapsedMs.toFixed(2),nps:Math.round(result.nodes*1000/elapsedMs),
    openingFamily:result.strategicGoalAnalysis?.openingRecognition?.family||'unknown',
    openingConfidence:result.strategicGoalAnalysis?.openingRecognition?.confidence||0,
    familyGoals:Object.values(result.strategicGoalAnalysis?.bySide||{})
      .flatMap(side=>side.candidates||[])
      .filter(goal=>goal.type==='opening-family-plan').length
  };
}
async function run(fen,history) {
  const started=performance.now();
  const result=WGE.bestMove(fen,{
    depth,maxDepth:depth,maxNodes,timeMs,useBook:false,fastMode:false,
    history:history||[]
  });
  return summarize(result,Math.max(0.01,performance.now()-started));
}
const median=values=>{
  const sorted=[...values].sort((a,b)=>a-b);
  if(!sorted.length)return 0;
  const middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
};
async function main() {
  const rounds=Math.max(2,Math.min(5,Number(args.rounds)||3));
  WGE.bestMove(WGE.startFEN,{depth:1,maxDepth:1,maxNodes:10000,timeMs:250,useBook:false});
  const results=[];
  for(const opening of OPENINGS) {
    const {fen,history}=replay(opening.moves);
    const samples={withoutHistory:[],withHistory:[]};
    for(let round=0;round<rounds;round++) {
      const pair=round%2===0
        ?{first:'withoutHistory',second:'withHistory'}
        :{first:'withHistory',second:'withoutHistory'};
      const first=await run(fen,pair.first==='withHistory'?history:[]);
      const second=await run(fen,pair.second==='withHistory'?history:[]);
      samples[pair.first].push(first);
      samples[pair.second].push(second);
    }
    const aggregate=Object.fromEntries(Object.entries(samples).map(([key,rows])=>[key,{
      medianNps:Math.round(median(rows.map(row=>row.nps))),
      medianElapsedMs:+median(rows.map(row=>row.elapsedMs)).toFixed(2),
      medianDepth:median(rows.map(row=>row.depth)),
      medianNodes:Math.round(median(rows.map(row=>row.nodes))),
      openingFamily:rows[0].openingFamily,
      openingConfidence:rows[0].openingConfidence,
      familyGoals:rows[0].familyGoals
    }]));
    const npsDeltaPercent=+((aggregate.withHistory.medianNps-
      aggregate.withoutHistory.medianNps)/
      Math.max(1,aggregate.withoutHistory.medianNps)*100).toFixed(1);
    results.push({
      name:opening.name,withoutHistory:aggregate.withoutHistory,
      withHistory:aggregate.withHistory,npsDeltaPercent,
      elapsedDeltaMs:+(aggregate.withHistory.medianElapsedMs-
        aggregate.withoutHistory.medianElapsedMs).toFixed(2),
      samples
    });
    process.stdout.write(JSON.stringify(results[results.length-1])+'\\n');
  }
  const deltas=results.map(item=>item.npsDeltaPercent);
  const report={
    schemaVersion:1,createdAt:new Date().toISOString(),engine:WGE.name,
    engineVersion:WGE.version,
    config:{depth,timeMs,maxNodes,positions:OPENINGS.length,rounds,pairedSearches:OPENINGS.length*rounds*2},
    summary:{
      positions:results.length,rounds,
      recognizedFamilies:results.filter(item=>item.withHistory.openingFamily!=='unknown').length,
      familyGoalSearches:results.filter(item=>item.withHistory.familyGoals>0).length,
      meanNpsDeltaPercent:+(deltas.reduce((sum,value)=>sum+value,0)/
        Math.max(1,deltas.length)).toFixed(1)
    },
    results,
    note:'Paired alternating fixed-limit Node.js searches; medians across repeated rounds reduce runner noise. This is not Elo. Compare only on equivalent runners and limits.'
  };
  await fs.mkdir(new URL('./training/',import.meta.url),{recursive:true});
  await fs.writeFile(new URL('./training/latest-osp-benchmark.json',import.meta.url),
    JSON.stringify(report,null,2)+'\\n');
  console.log('WGE_OSP_BENCHMARK_JSON='+JSON.stringify(report));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
