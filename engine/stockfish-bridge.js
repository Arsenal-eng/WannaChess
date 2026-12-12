/* Stockfish.js 19 Lite single-threaded loader.
   Wait for the Emscripten runtime before accepting UCI commands.
   A failed CDN attempt must not prevent trying the fallback CDN. */
(async()=>{
 const FILE='stockfish-19-lite-single';
 const BASES=[
  'https://cdn.jsdelivr.net/npm/stockfish@19.0.1/bin/',
  'https://unpkg.com/stockfish@19.0.1/bin/'
 ];
 let lastError=null;
 for(const base of BASES){
  let runtimeTimer=null;
  let resolveRuntime,rejectRuntime;
  let runtimeSettled=false;
  const runtimeReady=new Promise((resolve,reject)=>{
   resolveRuntime=resolve;
   rejectRuntime=reject;
  });
  runtimeReady.catch(()=>{});
  const clearRuntimeTimer=()=>{
   if(runtimeTimer!==null){clearTimeout(runtimeTimer);runtimeTimer=null;}
  };
  try{
   const [jsResponse,wasmResponse]=await Promise.all([
    fetch(base+FILE+'.js',{mode:'cors',cache:'no-cache'}),
    fetch(base+FILE+'.wasm',{mode:'cors',cache:'no-cache'})
   ]);
   if(!jsResponse.ok)throw new Error('JS HTTP '+jsResponse.status+' from '+base);
   if(!wasmResponse.ok)throw new Error('WASM HTTP '+wasmResponse.status+' from '+base);
   const [jsSource,wasmBuffer]=await Promise.all([
    jsResponse.text(),wasmResponse.arrayBuffer()
   ]);
   if(wasmBuffer.byteLength<1000000)
    throw new Error('Получен подозрительно маленький Stockfish WASM');
   runtimeTimer=setTimeout(()=>{
    if(runtimeSettled)return;
    runtimeSettled=true;
    rejectRuntime(new Error('WASM runtime initialization timeout'));
   },45000);
   self.Module={
    wasmBinary:new Uint8Array(wasmBuffer),
    locateFile:path=>base+path,
    onRuntimeInitialized:()=>{
     if(runtimeSettled)return;
     runtimeSettled=true;
     clearRuntimeTimer();
     self.postMessage({type:'loader-ready'});
     resolveRuntime();
    },
    onAbort:reason=>{
     if(runtimeSettled)return;
     runtimeSettled=true;
     clearRuntimeTimer();
     rejectRuntime(new Error('Stockfish WASM abort: '+String(reason||'unknown')));
    },
    print:line=>self.postMessage({type:'uci',line:String(line)}),
    printErr:line=>self.postMessage({type:'log',line:String(line)})
   };
   const blobUrl=URL.createObjectURL(new Blob([jsSource],{type:'text/javascript'}));
   try{
    importScripts(blobUrl);
   }catch(error){
    if(!runtimeSettled){
     runtimeSettled=true;
     clearRuntimeTimer();
     rejectRuntime(error);
    }
    throw error;
   }finally{
    URL.revokeObjectURL(blobUrl);
   }
   await runtimeReady;
   return;
  }catch(error){
   clearRuntimeTimer();
   lastError=error;
  }
 }
 self.postMessage({
  type:'error',
  line:'Stockfish download/initialization failed: '+
   (lastError&&lastError.message?lastError.message:String(lastError))
 });
})().catch(error=>{
 self.postMessage({
  type:'error',
  line:'Stockfish loader failed: '+(error&&error.message?error.message:String(error))
 });
});
