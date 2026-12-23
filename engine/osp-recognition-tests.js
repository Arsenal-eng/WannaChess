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
const mismatched=WGE.analyzeOpeningRecognition(WGE.startFEN,alekhineHistory);
assert.equal(mismatched.positionConsistent,false);
assert.equal(mismatched.source,'history-position-mismatch',
  'an unrelated current position must not inherit an opening label from stale history');

const sicilianHistory=historyFor(['e2e4','c7c5']);
const sicilian=WGE.analyzeOpeningRecognition(sicilianHistory.at(-1),sicilianHistory);
assert.equal(sicilian.family,'Sicilian Defense');
assert.equal(sicilian.eco,'B20');
assert.equal(sicilian.positionConsistent,true);
const sicilianPlan=WGE.analyzeStrategicGoals(sicilianHistory.at(-1),'b',[],2,[],sicilian);
assert.ok(sicilianPlan.bySide.b.candidates.some(goal=>
  goal.type==='opening-family-plan'&&goal.target==='Sicilian Defense'),
  'Sicilian recognition should produce a black-side counterplay plan');

const queenGambitHistory=historyFor(['d2d4','d7d5','c2c4']);
const queenGambit=WGE.analyzeOpeningRecognition(queenGambitHistory.at(-1),queenGambitHistory);
assert.equal(queenGambit.family,"Queen's Gambit");
assert.ok(queenGambit.confidence>=0.7,
  'the shared early Queen’s Gambit prefix should have a confident broad-family classification');
const queenGambitPlan=WGE.analyzeStrategicGoals(queenGambitHistory.at(-1),'w',[],3,[],queenGambit);
assert.ok(queenGambitPlan.bySide.w.candidates.some(goal=>
  goal.type==='opening-family-plan'&&goal.target==="Queen's Gambit"),
  'Queen’s Gambit family recognition should generate a central-pressure plan');

const kingsGambitHistory=historyFor(['e2e4','e7e5','f2f4']);
const kingsGambit=WGE.analyzeOpeningRecognition(kingsGambitHistory.at(-1),kingsGambitHistory);
assert.equal(kingsGambit.family,"King's Gambit",
  'the opening should not be prematurely labelled accepted or declined');
const kingsGambitPlan=WGE.analyzeStrategicGoals(kingsGambitHistory.at(-1),'w',[],3,[],kingsGambit);
assert.ok(kingsGambitPlan.bySide.w.candidates.some(goal=>
  goal.type==='opening-family-plan'&&goal.target==="King's Gambit"),
  "recognized King's Gambit family should shape the opening strategic profile");
assert.ok(kingsGambitPlan.bySide.w.evaluationTargets.developMinors,
  'OSP family profile should feed the goal-conditioned evaluation targets');
const staleProfilePlan=WGE.analyzeStrategicGoals(kingsGambitHistory.at(-1),'w',[],3,[],{
  ...kingsGambit,positionConsistent:false
});
assert.ok(!staleProfilePlan.bySide.w.candidates.some(goal=>goal.type==='opening-family-plan'),
  'position-inconsistent opening metadata must not shape strategic goals');
const integratedOpeningSearch=WGE.bestMove(kingsGambitHistory.at(-1),{
  depth:1,maxDepth:1,maxNodes:50000,timeMs:3000,useBook:false,
  history:kingsGambitHistory.slice(0,-1)
});
assert.equal(integratedOpeningSearch.strategicGoalAnalysis.openingRecognition.family,
  "King's Gambit",
  'live root search should infer the opening family from the actual game history');
assert.ok(integratedOpeningSearch.strategicGoalAnalysis.bySide.b.candidates.some(goal=>
  goal.type==='opening-family-plan'&&goal.target==="King's Gambit"),
  'live root search should pass OSP family context into the SGE goal generator');
const petrovGambitHistory=historyFor(['e2e4','e7e5','f2f4','g8f6']);
const petrovGambit=WGE.analyzeOpeningRecognition(petrovGambitHistory.at(-1),petrovGambitHistory);
assert.equal(petrovGambit.family,"King's Gambit");
assert.match(petrovGambit.name,/Petrov/);

const italianHistory=historyFor(['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5']);
const italian=WGE.analyzeOpeningRecognition(italianHistory.at(-1),italianHistory);
assert.equal(italian.family,'Italian Game');

const frenchHistory=historyFor(['e2e4','e7e6','d2d4','d7d5']);
const french=WGE.analyzeOpeningRecognition(frenchHistory.at(-1),frenchHistory);
assert.equal(french.family,'French Defense');

const caroHistory=historyFor(['e2e4','c7c6','d2d4','d7d5']);
const caro=WGE.analyzeOpeningRecognition(caroHistory.at(-1),caroHistory);
assert.equal(caro.family,'Caro-Kann Defense');

const kingsIndianHistory=historyFor(['d2d4','g8f6','c2c4','g7g6','b1c3','f8g7']);
const kingsIndian=WGE.analyzeOpeningRecognition(kingsIndianHistory.at(-1),kingsIndianHistory);
assert.equal(kingsIndian.family,"King's Indian Defense");
const kingsIndianPlan=WGE.analyzeStrategicGoals(kingsIndianHistory.at(-1),'b',[],6,[],kingsIndian);
assert.ok(kingsIndianPlan.bySide.b.candidates.some(goal=>
  goal.type==='opening-family-plan'&&goal.target==="King's Indian Defense"),
  'King’s Indian recognition should produce a black-side kingside-break plan');

const scandinavianHistory=historyFor(['e2e4','d7d5','e4d5','d8d5']);
const scandinavian=WGE.analyzeOpeningRecognition(scandinavianHistory.at(-1),scandinavianHistory);
assert.equal(scandinavian.family,'Scandinavian Defense');

const unknown=WGE.analyzeOpeningRecognition(WGE.startFEN,[]);
assert.equal(unknown.family,'unknown');
assert.equal(unknown.confidence,0);

console.log('OSP hybrid opening recognition tests passed:',{
  alekhine:{eco:alekhine.eco,family:alekhine.family,confidence:alekhine.confidence},
  sicilian:{eco:sicilian.eco,family:sicilian.family,confidence:sicilian.confidence},
  queenGambit:queenGambit.family,kingsGambit:kingsGambit.family,italian:italian.family,
  french:french.family,caro:caro.family,kingsIndian:kingsIndian.family,scandinavian:scandinavian.family
});
