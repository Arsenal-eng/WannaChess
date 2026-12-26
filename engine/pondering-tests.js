const messages=[];
globalThis.self={postMessage(message){messages.push(message);}};
await import('./wge-worker.js?ponder-test');
const workerMessage=globalThis.self.onmessage;
function assert(condition,message){if(!condition)throw new Error('FAIL: '+message);}
function waitFor(predicate,timeoutMs=5000){
  return new Promise((resolve,reject)=>{
    const started=Date.now();
    const poll=()=>{
      const found=messages.find(predicate);
      if(found){resolve(found);return;}
      if(Date.now()-started>timeoutMs){reject(new Error('Timed out waiting for worker message'));return;}
      setTimeout(poll,10);
    };
    poll();
  });
}
const startFen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
workerMessage({data:{kind:'ponder',fen:startFen,options:{
  depth:4,maxDepth:4,maxNodes:10000,timeMs:250,history:[]
}}});
const progress=await waitFor(message=>message.type==='ponderProgress');
await waitFor(()=>messages.filter(message=>message.type==='ponderProgress').length>=2);
assert(messages.filter(message=>message.type==='ponderProgress').length>=2,
  'pondering schedules repeated bounded search slices');
assert(progress.nodes>0,'pondering reports real searched nodes');
assert(progress.targetDepth>=3,'pondering reports its target depth');
workerMessage({data:{kind:'stopPonder'}});
assert(messages.some(message=>message.type==='ponderStopped'),
  'stopPonder acknowledges cancellation');
const progressCount=messages.filter(message=>message.type==='ponderProgress').length;
await new Promise(resolve=>setTimeout(resolve,350));
assert(messages.filter(message=>message.type==='ponderProgress').length===progressCount,
  'no additional ponder slices run after stop');

workerMessage({data:{fen:startFen,options:{
  depth:2,maxDepth:2,maxNodes:10000,timeMs:1500,useBook:false,fastMode:false
}}});
const done=messages.findLast(message=>message.type==='done');
assert(done&&done.result&&done.result.move,'normal search resumes after pondering is stopped');
const {WGE}=await import('./wge.js');
assert(WGE.legalMoves(startFen).some(move=>move.uci===done.result.move),
  'resumed live search returns a legal move');
console.log(JSON.stringify({passed:true,ponderDepth:progress.depth,ponderNodes:progress.nodes,
  normalMove:done.result.move,checks:7},null,2));
delete globalThis.self;
