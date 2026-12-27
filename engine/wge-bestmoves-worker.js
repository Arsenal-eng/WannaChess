import { WGE } from './wge.js';

export function distinctBestMoveList(best, second) {
  const moves=[];
  if(best&&typeof best.move==='string')moves.push({move:best.move,score:best.score});
  if(second&&typeof second.move==='string'&&!moves.some(item=>item.move===second.move))
    moves.push({move:second.move,score:second.score});
  return moves;
}

const pause=()=>new Promise(resolve=>setTimeout(resolve,0));

export async function handleBestMovesMessage(data,postMessage,tableProvider,isCancelled=()=>false) {
  if(data.kind!=='start'&&data.kind!=='bestMoves')return;
  const fen=data.fen;
  try {
    const legal=WGE.legalMoves(fen).map(item=>item.uci).filter(Boolean);
    if(!legal.length){postMessage({type:'done',result:null});return;}
    let latest=null;
    const history=Array.isArray(data.history)?data.history:[];
    for(let depth=1;depth<=64&&!isCancelled();depth++){
      const table=tableProvider({history,fastMode:false});
      const options={depth,maxDepth:depth,maxNodes:Infinity,timeMs:Infinity,
        useBook:false,fastMode:false,history,transpositionTable:table};
      const best=WGE.bestMove(fen,options);
      if(isCancelled())return;
      let second=null;
      if(legal.length>1&&best.move){
        second=WGE.bestMove(fen,{...options,searchMoves:legal.filter(move=>move!==best.move)});
      }
      if(isCancelled())return;
      const moves=distinctBestMoveList(best,second);
      latest={moves,depth:Math.min(best.depth,second?second.depth:best.depth),
        nodes:(best.nodes||0)+((second ? second.nodes : undefined)||0),score:best.score};
      postMessage({type:'progress',result:latest});
      await pause();
    }
    if(!isCancelled())postMessage({type:'done',result:latest});
  }catch(error){
    if(!isCancelled())postMessage({type:'error',message:(error && error.message)||String(error)});
  }
}

// Keep the dedicated-worker entry point as a compatibility fallback.
if(typeof self!=='undefined' && typeof document==='undefined') {
  const tables=new Map();
  const tableProvider=options=>{
    const key=(options.fastMode?'fast':'normal')+'|'+(options.history||[]).slice(-150).join(';');
    if(!tables.has(key))tables.set(key,new Map());
    return tables.get(key);
  };
  self.onmessage=event=>handleBestMovesMessage(event.data||{},message=>self.postMessage(message),tableProvider);
}
