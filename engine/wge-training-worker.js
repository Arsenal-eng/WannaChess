import { WGE } from './wge.js';
let stopped=false;
self.onmessage=event=>{if(event.data&&event.data.kind==='stop')stopped=true;};
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
async function playGame(gameNo){
 let fen=WGE.startFEN,positions=[],plies=0,terminal='ply-limit';
 while(plies<80&&!stopped){
  const legal=WGE.legalMoves(fen);
  if(!legal.length){terminal='terminal-position';break;}
  const result=WGE.bestMove(fen,{depth:2,maxDepth:2,maxNodes:16000,timeMs:350,useBook:true,fastMode:true});
  if(!result.move){terminal='no-move';break;}
  positions.push({fen,move:result.move,score:result.score,depth:result.depth,nodes:result.nodes,ply:plies});
  const next=WGE.play(fen,result.move);
  if(!next){terminal='invalid-move';break;}
  fen=WGE.toFEN(next);plies++;
  if(plies%6===0){self.postMessage({type:'progress',gameNo,plies});await pause();}
 }
 self.postMessage({type:'game',gameNo,plies,positions,terminal});
}
async function run(){
 for(let gameNo=1;gameNo<=5&&!stopped;gameNo++){await playGame(gameNo);await pause();}
 self.postMessage({type:'stopped',reason:stopped?'user':'batch-complete'});
}
run().catch(error=>self.postMessage({type:'error',message:error&&error.message?error.message:String(error)}));
