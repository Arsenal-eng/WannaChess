import { WGE } from './wge.js';
self.onmessage = event => {
  try {
    const { fen, options } = event.data || {};
    const result = WGE.bestMove(fen, {
      ...(options || {}),
      onProgress: progress => self.postMessage({ type: 'progress', ...progress })
    });
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'done', error: error && error.message ? error.message : String(error) });
  }
};
