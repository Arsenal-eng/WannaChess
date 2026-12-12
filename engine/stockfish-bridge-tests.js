import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('./stockfish-bridge.js',import.meta.url),'utf8');

async function runBridge({abortFirst=false,failBoth=false}={}){
 const messages=[];
 let imports=0;
 const self={Module:null,postMessage:message=>messages.push(message)};
 const fetch=async url=>{
  if(failBoth)return {ok:false,status:503,text:async()=>'',arrayBuffer:async()=>new ArrayBuffer(0)};
  return {ok:true,status:200,text:async()=> '/* Emscripten runtime callback: onRuntimeInitialized */',
   arrayBuffer:async()=>new ArrayBuffer(1000001)};
 };
 const context={
  self,fetch,Promise,Error,String,Uint8Array,setTimeout,clearTimeout,
  Blob:class{constructor(parts,options){this.parts=parts;this.options=options;}},
  URL:{createObjectURL:()=> 'blob:mock-engine',revokeObjectURL:()=>{}},
  importScripts:()=>{
   imports++;
   if(abortFirst&&imports===1){self.Module.onAbort('simulated CDN runtime failure');return;}
   setTimeout(()=>{
    self.Module.onRuntimeInitialized();
    self.Module.print('uciok');
   },10);
  }
 };
 vm.runInNewContext(source,context);
 const deadline=Date.now()+1500;
 while(Date.now()<deadline&&!messages.some(message=>message.type==='loader-ready'||message.type==='error')){
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 return {messages,imports};
}

const fallback=await runBridge({abortFirst:true});
assert.equal(fallback.imports,2,'the second CDN must be tried after a runtime abort');
assert.equal(fallback.messages.filter(message=>message.type==='loader-ready').length,1,
 'readiness must be announced only after successful runtime initialization');
assert.equal(fallback.messages.some(message=>message.type==='error'),false,
 'a failed first CDN must not leak a fatal error before fallback finishes');
assert.equal(fallback.messages.some(message=>message.type==='uci'&&message.line==='uciok'),true,
 'UCI output must be forwarded to the parent worker');

const failed=await runBridge({failBoth:true});
assert.equal(failed.messages.length,1,'exhausted CDN attempts should produce one clear error');
assert.equal(failed.messages[0].type,'error');
assert.match(failed.messages[0].line,/download\/initialization failed/);

console.log(JSON.stringify({
 passed:true,
 checks:[
  'fallback CDN is attempted after a runtime abort',
  'loader-ready is emitted only after WASM runtime initialization',
  'failed first CDN does not abort fallback',
  'UCI output is forwarded',
  'both CDN failures produce one explicit error'
 ]
},null,2));
