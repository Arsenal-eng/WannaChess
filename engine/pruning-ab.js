import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { WGE } from './wge.js';

const POSITIONS = [
  {name:'starting-position',fen:WGE.startFEN},
  {name:'open-center',fen:'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'},
  {name:'queens-gambit',fen:'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3'},
  {name:'sicilian',fen:'r1bqkbnr/pp2pppp/2n5/2ppP3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4'},
  {name:'tactical-middlegame',fen:'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9'},
  {name:'rook-endgame',fen:'8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1'},
  {name:'minor-piece-endgame',fen:'8/5pk1/6p1/3b4/3B4/5PK1/8/8 w - - 0 1'},
  {name:'king-attack',fen:'r1b2rk1/ppp2ppp/2n1pn2/2bqp3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 8'}
];

const variants = [
  {id:'full',label:'NMP + LMR',disableNullMove:false,disableLMR:false},
  {id:'no-nmp',label:'LMR only',disableNullMove:true,disableLMR:false},
  {id:'no-lmr',label:'NMP only',disableNullMove:false,disableLMR:true},
  {id:'neither',label:'Neither',disableNullMove:true,disableLMR:true}
];
const args=Object.fromEntries(process.argv.slice(2).map((x,i,a)=>x.startsWith('--')?[x.slice(2),a[i+1]]:null).filter(Boolean));
const depth=Math.max(2,Math.min(10,Number(args.depth)||5));
const maxNodes=Math.max(10000,Math.min(500000,Number(args.nodes)||75000));
const timeMs=Math.max(1000,Math.min(20000,Number(args['time-ms'])||10000));
const rows=[];
const baseline=WGE.getEvaluationParameters();

try {
  for(const position of POSITIONS) {
    for(const variant of variants) {
      const start=performance.now();
      const result=WGE.bestMove(position.fen,{
        depth,maxDepth:depth,maxNodes,timeMs,useBook:false,fastMode:true,
        disableNullMove:variant.disableNullMove,
        disableLMR:variant.disableLMR
      });
      const elapsedMs=+(performance.now()-start).toFixed(2);
      const row={
        position:position.name,variant:variant.id,label:variant.label,
        depth:result.depth,nodes:result.nodes,elapsedMs,
        nps:Math.round(result.nodes*1000/Math.max(1,elapsedMs)),
        scoreCp:result.score,bestMove:result.move||null,
        nullMoveAttempts:result.nullMoveAttempts||0,
        nullCutoffs:result.nullCutoffs||0,
        lmrReductions:result.lmrReductions||0,
        lmrResearches:result.lmrResearches||0,
        completed:result.depth>=depth
      };
      rows.push(row);
      process.stdout.write(JSON.stringify(row)+'\n');
    }
  }
} finally {
  WGE.setEvaluationParameters(baseline);
}

const byPosition=Object.fromEntries(POSITIONS.map(p=>{
  const group=rows.filter(r=>r.position===p.name);
  const full=group.find(r=>r.variant==='full');
  return [p.name,{
    variants:group.map(r=>({
      variant:r.variant,bestMove:r.bestMove,scoreCp:r.scoreCp,
      scoreDeltaFromFull:full? r.scoreCp-full.scoreCp:null,
      depth:r.depth,nodes:r.nodes,nps:r.nps,
      nullMoveAttempts:r.nullMoveAttempts,nullCutoffs:r.nullCutoffs,
      lmrReductions:r.lmrReductions,lmrResearches:r.lmrResearches
    })),
    moveAgreement:group.every(r=>r.bestMove===full?.bestMove)
  }];
}));
const report={
  schemaVersion:1,createdAt:new Date().toISOString(),
  engine:WGE.name,engineVersion:WGE.version,
  config:{depth,maxNodes,timeMs,positions:POSITIONS.length,variants:variants.map(v=>v.id),book:false,fastMode:true},
  summary:{
    searches:rows.length,
    completedSearchesAtRequestedDepth:rows.filter(r=>r.completed).length,
    totalNodes:rows.reduce((n,r)=>n+r.nodes,0),
    moveAgreements:Object.values(byPosition).filter(x=>x.moveAgreement).length,
    positions:POSITIONS.length
  },
  byPosition,results:rows,
  note:'Controlled search-behavior A/B only. Equal node ceilings and identical positions; score deltas are engine self-scores, not objective truth or Elo. Playing-strength conclusions require paired games against an external reference engine.'
};
await fs.mkdir(new URL('./training/',import.meta.url),{recursive:true});
await fs.writeFile(new URL('./training/latest-pruning-ab.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log('WGE_PRUNING_AB_JSON='+JSON.stringify(report));
