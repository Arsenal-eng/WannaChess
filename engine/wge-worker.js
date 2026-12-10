import { WGE } from './wge.js';
self.onmessage = event => {
  try {
    const { fen, options } = event.data || {};
    const result = WGE.bestMove(fen, options || {});
    self.postMessage(result);
  } catch (error) {
    self.postMessage({ error: error && error.message ? error.message : String(error) });
  }
};
