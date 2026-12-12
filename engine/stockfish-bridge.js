/* Stockfish.js 19 Lite single-threaded loader.
   The engine's Emscripten runtime is asynchronous. Do not announce readiness
   until onRuntimeInitialized fires, otherwise UCI commands can be sent too early. */
(async()=>{
 const FILE='stockfish-19-lite-single';
 const BASES=[
  'https://cdn.jsdelivr.net/npm/stockfish@19.0.1/bin/',
  'https://unpkg.com/stockfish@19.0.1/bin/'
 ];
 let lastError=null;
 for(const base of BASES){
  try{
   const [jsResponse,wasmResponse]=await Promise.all([
    fetch(base+FILE+'.js',{mode:'cors',cache:'no-cache'}),
    fetch(base+FILE+'.wasm',{mode:'cors',cache:'no-cache'})
   ]);
   if(!jsResponse.ok)throw new Error('JS HTTP '+jsResponse.status+' from '+base);
   if(!wasmResponse.ok)throw new Error('WASM HTTP '+wasmResponse.status+' from '+base);
   const [jsSource,wasmBuffer]=await Promise.all([jsResponse.text(),wasmResponse.arrayBuffer()]);
   if(!jsSource.includes('onRuntimeInitialized')||wasmBuffer.byteLength<1000000)
    throw new Error('Получены некорректные файлы Stockfish');
   let initialized=false;
   let resolveRuntime,rejectRuntime;
   const runtimeReady=new Promise((resolve,reject)=>{resolveRuntime=resolve;rejectRuntime=reject;});
   const runtimeTimer=setTimeout(()=>rejectRuntime(new Error('WASM runtime initialization timeout')),45000);
   self.Module={
    wasmBinary:new Uint8Array(wasmBuffer),
    locateFile:path=>base+path,
    onRuntimeInitialized:()=>{
     initialized=true;
     clearTimeout(runtimeTimer);
     self.postMessage({type:'loader-ready'});
     resolveRuntime();
    },
    onAbort:reason=>{
     clearTimeout(runtimeTimer);
     const error=new Error('Stockfish WASM abort: '+String(reason||'unknown'));
     self.postMessage({type:'error',line:error.message});
     rejectRuntime(error);
    },
    print:line=>self.postMessage({type:'uci',line:String(line)}),
    printErr:line=>self.postMessage({type:'log',line:String(line)})
   };
   const blobUrl=URL.createObjectURL(new Blob([jsSource],{type:'text/javascript'}));
   try{importScripts(blobUrl);}finally{URL.revokeObjectURL(blobUrl);}
   await runtimeReady;
   return;
  }catch(error){lastError=error;}
 }
 self.postMessage({type:'error',line:'Stockfish download/initialization failed: '+(lastError&&lastError.message?lastError.message:String(lastError))});
})().catch(error=>{
 self.postMessage({type:'error',line:'Stockfish loader failed: '+(error&&error.message?error.message:String(error))});
});
