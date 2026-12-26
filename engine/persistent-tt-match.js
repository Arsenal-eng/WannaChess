import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { WGE } from './wge.js';

const gamesRequested=Math.max(2,Math.min(100,Number(process.env.MATCH_GAMES)||100));
const pairCount=Math.ceil(gamesRequested/2);
const maxPly=Math.max(60,Math.min(160,Number(process.env.MATCH_MAX_PLY)||120));
const config={depth:3,maxDepth:3,maxNodes:10000,timeMs:350,useBook:false,fastMode:true,allowClaimDraw:true};
const seedFens=[
 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
 'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3',
 'r1bqkbnr/pp2pppp/2n5/2ppP3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 4',
 '8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1',
 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9'
];
function makeOpening(index){
 const start=seedFens[index%seedFens.length];
 // Vary the opening deterministically by following a short legal random line
 // from the standard start position; use curated FENs as periodic tactical/endgame controls.
 if(index%5===4)return start;
 let fen=seedFens[0],state=(0x9e3779b9^(index+1)*0x85ebca6b)>>>0;
 const plies=4+(index%5);
 for(let ply=0;ply<plies;ply++){
  const moves=WGE.legalMoves(fen);
  if(!moves.length)break;
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  const move=moves[state%moves.length].uci;
  const next=WGE.play(fen,move);
  if(!next)break;
  fen=WGE.toFEN(next);
 }
 return fen;
}
function playGame(startFen,persistentSide,gameIndex){
 let fen=startFen;
 const history=[],persistentTable=WGE.createTranspositionTable(50000);
 const stats={persistent:{nodes:0,ttHits:0,moves:0,ms:0},baseline:{nodes:0,ttHits:0,moves:0,ms:0}};
 let status=WGE.gameStatus(fen,history),plies=0;
 while(!status.terminal&&plies<maxPly){
  const side=fen.split(' ')[1]==='w'?'w':'b';
  const arm=side===persistentSide?'persistent':'baseline';
  const options={...config,history};
  if(arm==='persistent')options.transpositionTable=persistentTable;
  const t=performance.now();
  const result=WGE.bestMove(fen,options);
  stats[arm].ms+=performance.now()-t;
  stats[arm].nodes+=Number(result.nodes)||0;
  stats[arm].ttHits+=Number(result.ttHits)||0;
  stats[arm].moves++;
  if(result.claimDraw){status={terminal:true,status:'draw',winner:null,reason:'claimed-draw'};break;}
  if(!result.move){status=WGE.gameStatus(fen,history);if(!status.terminal)status={terminal:true,status:'draw',winner:null,reason:'no-move-result'};break;}
  const next=WGE.play(fen,result.move);
  if(!next)throw new Error('Illegal engine move '+result.move+' at '+fen);
  history.push(fen);
  fen=WGE.toFEN(next);
  plies++;
  status=WGE.gameStatus(fen,history);
 }
 if(!status.terminal)status={terminal:true,status:'draw',winner:null,reason:'ply-cap'};
 const persistentScore=status.winner===persistentSide?1:status.winner===null?.5:0;
 return {game:gameIndex+1,persistentSide,plies,result:status.status,reason:status.reason,winner:status.winner,persistentScore,stats,ttEntries:WGE.getTranspositionTableStats(persistentTable).entries};
}
const started=performance.now(),games=[];
for(let pair=0;pair<pairCount;pair++){
 const fen=makeOpening(pair);
 const first=playGame(fen,'w',pair*2);
 games.push(first);
 if(gamesRequested%2===1&&pair===pairCount-1)break;
 const second=playGame(fen,'b',pair*2+1);
 games.push(second);
}
const played=games.slice(0,gamesRequested);
const wins=played.filter(g=>g.persistentScore===1).length;
const draws=played.filter(g=>g.persistentScore===.5).length;
const losses=played.filter(g=>g.persistentScore===0).length;
const plyCapDraws=played.filter(g=>g.reason==='ply-cap').length;
const aggregate=arm=>{
 const moves=played.reduce((s,g)=>s+g.stats[arm].moves,0);
 const nodes=played.reduce((s,g)=>s+g.stats[arm].nodes,0);
 const ttHits=played.reduce((s,g)=>s+g.stats[arm].ttHits,0);
 const ms=played.reduce((s,g)=>s+g.stats[arm].ms,0);
 return {moves,nodes,ttHits,ms:+ms.toFixed(1),
  nodesPerMove:+(nodes/Math.max(1,moves)).toFixed(1),
  ttHitsPerMove:+(ttHits/Math.max(1,moves)).toFixed(1),
  msPerMove:+(ms/Math.max(1,moves)).toFixed(2)};
};
const report={
 schemaVersion:1,createdAt:new Date().toISOString(),
 config:{games:played.length,pairedOpenings:pairCount,maxPly,search:config},
 result:{persistentWins:wins,draws,persistentLosses:losses,plyCapDraws,score:+(wins+draws*.5).toFixed(1),scorePercent:+((wins+draws*.5)/played.length*100).toFixed(1)},
 aggregate:{persistent:aggregate('persistent'),baseline:aggregate('baseline')},
 games:played,elapsedMs:+(performance.now()-started).toFixed(1),
 interpretation:'Self-play A/B signal only. Both arms use the same engine; this is not an Elo rating or a substitute for a large independent match against a fixed opponent. Each game gives one side a persistent TT across its moves and the other side a fresh TT per search; colors are swapped in paired games.'
};
await mkdir('./engine/training',{recursive:true});
await writeFile('./engine/training/persistent-tt-match.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({config:report.config,result:report.result,aggregate:report.aggregate,elapsedMs:report.elapsedMs,artifact:'engine/training/persistent-tt-match.json'},null,2));
