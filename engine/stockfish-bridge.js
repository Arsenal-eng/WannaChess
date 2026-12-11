/* Same-origin bridge for the Stockfish.js browser worker.
   The JS glue is loaded from jsDelivr; its matching WASM is resolved there too. */
const STOCKFISH_BASE='https://cdn.jsdelivr.net/npm/stockfish@19.0.2/bin/';
self.Module=self.Module||{};
self.Module.locateFile=function(path){return new URL(path,STOCKFISH_BASE).href;};
importScripts(STOCKFISH_BASE+'stockfish-19-lite-single.js');
