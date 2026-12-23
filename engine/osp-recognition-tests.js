import assert from 'node:assert/strict';
import { WGE } from './wge.js';

function historyFor(moves) {
  const history=[WGE.startFEN];
  for(const move of moves) {
    const next=WGE.play(history[history.length-1],move);
    assert.ok(next,`fixture move should be legal: ${move}`);
    history.push(WGE.toFEN(next));
  }
  return history;
}

const alekhineHistory=historyFor(['e2e4','g8f6']);
const alekhine=WGE.analyzeOpeningRecognition(alekhineHistory.at(-1),alekhineHistory);
assert.equal(alekhine.family,'Alekhine Defense');
assert.equal(alekhine.eco,'B02');
assert.equal(alekhine.positionConsistent,true);
assert.equal(alekhine.source,'eco+uci-history+position');
assert.ok(alekhine.confidence>=0.7);

const sicilianHistory=historyFor(['e2e4','c7c5']);
const sicilian=WGE.analyzeOpeningRecognition(sicilianHistory.at(-1),sicilianHistory);
assert.equal(sicilian.family,'Sicilian Defense');
assert.equal(sicilian.eco,'B20');
assert.equal(sicilian.positionConsistent,true);

const unknown=WGE.analyzeOpeningRecognition(WGE.startFEN,[]);
assert.equal(unknown.family,'unknown');
assert.equal(unknown.confidence,0);

console.log('OSP hybrid opening recognition tests passed:',{
  alekhine:{eco:alekhine.eco,family:alekhine.family,confidence:alekhine.confidence},
  sicilian:{eco:sicilian.eco,family:sicilian.family,confidence:sicilian.confidence}
});
