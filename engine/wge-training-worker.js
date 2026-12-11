import { WGE } from './wge.js';
let stopped=false,started=false;
self.onmessage=event=>{
 const data=event.data||{};
 if(data.kind==='stop')stopped=true;
 if(data.kind==='start'&&!started){started=true;run(data).catch(error=>self.postMessage({type:'error',message:error&&error.message?error.message:String(error)}));}
};
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
async function playGame(gameNo,resume){
 let fen=resume&&resume.fen?resume.fen:WGE.startFEN;
 let positions=resume&&Array.isArray(resume.positions)?resume.positions:[];
 let plies=resume&&Number.isFinite(resume.plies)?resume.plies:0;
 let terminal='ply-limit';
 while(plies<80&&!stopped){
  const legal=WGE.legalMoves(fen);
  if(!legal.length){terminal='terminal-position';break;}
  const result=WGE.bestMove(fen,{depth:2,maxDepth:2,maxNodes:16000,timeMs:350,useBook:true,fastMode:true});
  if(!result.move){terminal='no-move';break;}
  positions.push({fen,move:result.move,score:result.score,depth:result.depth,nodes:result.nodes,ply:plies});
  const next=WGE.play(fen,result.move);
  if(!next){terminal='invalid-move';break;}
  fen=WGE.toFEN(next);plies++;
  if(plies%10===0||stopped)self.postMessage({type:'checkpoint',gameNo,fen,plies,positions,status:stopped?'paused':'running',terminal});
  if(plies%5===0)self.postMessage({type:'progress',gameNo,plies});
  await pause();
 }
 if(stopped){self.postMessage({type:'checkpoint',gameNo,fen,plies,positions,status:'paused',terminal:'paused'});return false;}
 self.postMessage({type:'game',gameNo,fen,plies,positions,terminal});
 return true;
}
async function run(config){
 stopped=false;
 const resume=config.resume||null;
 const firstGame=resume?resume.gameNo:(Number(config.nextGame)||1);
 for(let offset=0;offset<5&&!stopped;offset++){
  const gameNo=firstGame+offset;
  const ok=await playGame(gameNo,offset===0?resume:null);
  if(!ok)break;
  await pause();
 }
 self.postMessage({type:'stopped',reason:stopped?'user':'batch-complete'});
}
