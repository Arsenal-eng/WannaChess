import { WGE } from './wge.js';

export function distinctBestMoveList(best, second) {
  const moves=[];
  if(best&&typeof best.move==='string')moves.push({move:best.move,score:best.score});
  if(second&&typeof second.move==='string'&&!moves.some(item=>item.move===second.move))
    moves.push({move:second.move,score:second.score});
  return moves;
}

const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
let activeToken=0;
self.onmessage=async event=>{
  const data=event.data||{};
  if(data.kind==='stop'){activeToken++;return;}
  if(data.kind!=='start')return;
  const token=++activeToken,fen=data.fen;
  try{
    const legal=WGE.legalMoves(fen).map(item=>item.uci).filter(Boolean);
    if(!legal.length){self.postMessage({type:'done',result:null});return;}
    let latest=null;
    for(let depth=1;;depth++){
      if(token!==activeToken)return;
      // This position owns the worker until the UI terminates it on the next ply.
      const options={depth,maxDepth:depth,maxNodes:Infinity,timeMs:Infinity,
        useBook:false,fastMode:false};
      const best=WGE.bestMove(fen,options);
      if(token!==activeToken)return;
      let second=null;
      if(legal.length>1&&best.move){
        second=WGE.bestMove(fen,{...options,searchMoves:legal.filter(move=>move!==best.move)});
      }
      if(token!==activeToken)return;
      const moves=distinctBestMoveList(best,second);
      latest={moves,depth:Math.min(best.depth,second?second.depth:best.depth),
        nodes:(best.nodes||0)+(second?.nodes||0),score:best.score};
      self.postMessage({type:'progress',result:latest});
      await pause();
    }
    if(token===activeToken)self.postMessage({type:'done',result:latest});
  }catch(error){
    if(token===activeToken)self.postMessage({type:'error',message:error?.message||String(error)});
  }
};
