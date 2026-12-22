import assert from 'node:assert/strict';
import { WGE } from './wge.js';
import {
  generateStrategicGoalCandidates,
  reconcileStrategicGoalMemory,
  createStrategicSearchContext
} from './strategic-goals.js';

const opening=generateStrategicGoalCandidates({
  phase:'opening',side:'w',
  signals:{undevelopedMinors:4,centralPawns:0,kingCastled:false,castlingRights:true}
});
assert.ok(opening.length>=3,'opening profile should produce several useful goals');
assert.ok(opening.some(goal=>goal.type==='develop-minors'));
assert.ok(opening.some(goal=>goal.type==='contest-center'));
assert.ok(opening.some(goal=>goal.type==='castle-king'));

const endgame=generateStrategicGoalCandidates({
  phase:'endgame',side:'w',
  signals:{passedPawns:1,passedPawnProgress:0.5,kingActivity:4,pawnMajority:2}
});
assert.ok(endgame.some(goal=>goal.type==='advance-passed-pawn'));
assert.ok(endgame.some(goal=>goal.type==='activate-king'));
assert.ok(endgame.some(goal=>goal.type==='create-passer'));

const emergency=generateStrategicGoalCandidates({
  phase:'endgame',side:'w',emergency:true,
  signals:{passedPawns:1,kingActivity:0}
});
assert.equal(emergency[0].type,'king-in-check');
assert.equal(emergency[0].priority,100);

const initial=WGE.analyzeStrategicGoals(WGE.startFEN,'w');
assert.equal(initial.phase,'opening');
assert.ok(initial.bySide.w.candidates.length>0);
assert.ok(initial.bySide.w.searchContext.primary);
assert.ok(initial.bySide.w.searchContext.secondary.length<=3);
assert.ok(Object.isFrozen(initial.bySide.w.searchContext));
assert.ok(Object.isFrozen(initial.bySide.w.searchContext.secondary));

const searched=WGE.bestMove(WGE.startFEN,{
  depth:1,maxDepth:1,maxNodes:50000,timeMs:3000,useBook:false
});
assert.ok(searched.strategicGoalContext,'root search should receive an immutable SGE context');
assert.ok(Array.isArray(searched.strategicGoalMemory),'search should return per-game goal memory for the next turn');
assert.ok(Array.isArray(searched.strategicGoalDiagnostics),'search should expose root goal-ordering diagnostics');
assert.ok(searched.strategicGoalDiagnostics.some(item=>item.bonus>0),
  'at least one root move should receive a bounded bonus for supporting an active goal');
const developedPosition=WGE.play(WGE.startFEN,'g1f3');
assert.ok(developedPosition,'development fixture move should be legal');
const neutralEvaluation=WGE.evaluate(developedPosition);
const goalConditionedEvaluation=WGE.evaluate(developedPosition,{
  w:initial.bySide.w.evaluationTargets,
  b:WGE.analyzeStrategicGoals(WGE.startFEN,'b').bySide.b.evaluationTargets
});
console.log('SGE evaluation diagnostic:',{turn:developedPosition.turn,neutralEvaluation,goalConditionedEvaluation,whiteGoals:initial.bySide.w.goals.map(goal=>({type:goal.type,progress:goal.progress})),whiteTargets:initial.bySide.w.evaluationTargets});
assert.ok(goalConditionedEvaluation<neutralEvaluation,
  'goal-conditioned evaluation should reward progress for the root side without changing tactical rules');

const first=initial.bySide.w.goals;
const repeated=reconcileStrategicGoalMemory(first,first.map(goal=>({...goal,progress:Math.max(0,(goal.progress||0)-0.25)})),{updateIndex:1});
assert.deepEqual(repeated.map(goal=>goal.id).sort(),first.map(goal=>goal.id).sort());
for(const goal of repeated) {
  const prior=first.find(item=>item.id===goal.id);
  assert.ok(goal.progress>=prior.progress,'goal progress must not regress during ordinary refresh');
}

const phaseRebuilt=reconcileStrategicGoalMemory(first,endgame,{updateIndex:2});
assert.ok(phaseRebuilt.length>0);
assert.ok(phaseRebuilt.every(goal=>goal.phase==='endgame'),
  'phase transition should discard stale goals from the previous phase');

const stale=reconcileStrategicGoalMemory(first,[],{updateIndex:2,maxStaleUpdates:2});
assert.ok(stale.every(goal=>goal.status==='dormant'));
const expired=reconcileStrategicGoalMemory(stale,[],{updateIndex:3,maxStaleUpdates:1});
assert.equal(expired.length,0,'stale goals should expire after the configured grace period');

const context=createStrategicSearchContext(emergency,{updateIndex:7});
assert.equal(context.primary.type,'king-in-check');
assert.ok(Object.isFrozen(context.primary));
assert.throws(()=>{context.primary.priority=1;},TypeError);

console.log('SGE foundation tests passed:',{
  openingGoals:opening.length,
  endgameGoals:endgame.length,
  emergencyPriority:context.primary.priority,
  integratedOpeningGoals:initial.bySide.w.candidates.length
});
