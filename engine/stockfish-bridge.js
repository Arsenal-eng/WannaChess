/* Stockfish.js 19.0.2 Lite single-threaded loader.
   Fetch assets with CORS, then execute the glue as a blob worker script.
   This avoids cross-origin importScripts(), which some Safari/WebView builds reject. */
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
    fetch(base+FILE+'.js',{mode:'cors',cache:'force-cache'}),
    fetch(base+FILE+'.wasm',{mode:'cors',cache:'force-cache'})
   ]);
   if(!jsResponse.ok)throw new Error('JS HTTP '+jsResponse.status+' from '+base);
   if(!wasmResponse.ok)throw new Error('WASM HTTP '+wasmResponse.status+' from '+base);
   const [jsSource,wasmBuffer]=await Promise.all([jsResponse.text(),wasmResponse.arrayBuffer()]);
   self.Module=self.Module||{};
   self.Module.wasmBinary=new Uint8Array(wasmBuffer);
   self.Module.locateFile=(path)=>base+path;
   const blobUrl=URL.createObjectURL(new Blob([jsSource],{type:'text/javascript'}));
   try{importScripts(blobUrl);}finally{URL.revokeObjectURL(blobUrl);}
   self.postMessage({type:'loader-ready'});
   return;
  }catch(error){lastError=error;}
 }
 self.postMessage({type:'error',line:'Stockfish download failed: '+(lastError&&lastError.message?lastError.message:String(lastError))});
})().catch(error=>{
 self.postMessage({type:'error',line:'Stockfish loader failed: '+(error&&error.message?error.message:String(error))});
});
