import { handleWGEMessage, sharedSearchTable } from './wge-worker.js';
import { handleBestMovesMessage } from './wge-bestmoves-worker.js';

self.onconnect=event=>{
  const port=event.ports[0];
  let cancelled=false;
  port.onmessage=async messageEvent=>{
    const data=messageEvent.data||{};
    if(data.kind==='cancel'){
      cancelled=true;
      port.postMessage({type:'cancelled'});
      return;
    }
    cancelled=false;
    const send=message=>{if(!cancelled)port.postMessage(message);};
    try{
      if(data.kind==='start'||data.kind==='bestMoves'){
        await handleBestMovesMessage(data,send,sharedSearchTable,()=>cancelled);
      }else{
        handleWGEMessage(data,send,()=>cancelled);
      }
    }catch(error){
      send({type:'done',error:(error && error.message)||String(error)});
    }
  };
  port.start();
};
