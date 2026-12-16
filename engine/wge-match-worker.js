import { WGE as oldWGE } from './wge-baseline-00d1d385.js';
import { WGE as newWGE } from './wge.js';

self.onmessage = event => {
  const { fen, options = {} } = event.data || {};
  try {
    const side = (fen || '').split(' ')[1];
    if (side !== 'w' && side !== 'b') throw new Error('Некорректная FEN-позиция');
    const engine = side === 'w' ? oldWGE : newWGE;
    self.postMessage({ type: 'progress', depth: 0, nodes: 0, engine: side === 'w' ? 'Weytzeug v0.5' : 'Weytzeug v0.6' });
    const result = engine.bestMove(fen, options);
    self.postMessage({ type: 'done', result, engine: side === 'w' ? 'Weytzeug v0.5' : 'Weytzeug v0.6' });
  } catch (error) {
    self.postMessage({ type: 'done', error: error && error.message ? error.message : String(error) });
  }
};
