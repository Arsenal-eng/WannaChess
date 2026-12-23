import assert from 'node:assert/strict';
import { WGE } from './wge.js';
import {
  generateStrategicGoalCandidates,
  reconcileStrategicGoalMemory,
  reconcileStrategicGoalState,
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
assert.ok(opening.find(goal=>goal.type==='castle-king').dependencies.length>0,
  'strategic dependencies should be recorded as advisory relationships');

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
assert.ok(Array.isArray(initial.journal),'SGE analysis should expose an auditable lifecycle journal');
assert.ok(initial.statistics.created>0,'SGE should count newly generated goals');
const journalRoundTrip=WGE.analyzeStrategicGoals(WGE.startFEN,'w',
  initial.bySide.w.goals,1,initial.journal);
assert.ok(journalRoundTrip.journal.length>=initial.journal.length,
  'public SGE API should accept and retain the prior lifecycle journal');
const exposedQueen='k7/8/5n2/3Q4/8/8/8/7K w - - 0 1';
const urgentPlan=WGE.analyzeStrategicGoals(exposedQueen,'w');
assert.equal(urgentPlan.bySide.w.searchContext.primary.type,'protect-tactical-piece',
  'a legally attacked high-value piece should generate a P0 emergency goal');
assert.equal(urgentPlan.bySide.w.searchContext.primary.target,'d5');
assert.equal(urgentPlan.bySide.w.searchContext.primary.priority,100);
const completedFixture=reconcileStrategicGoalState([],[
  {...opening[0],progress:0,status:'active'}
],{updateIndex:3,phase:'opening'});
assert.equal(completedFixture.events[0].type,'created');
assert.ok(completedFixture.goals[0].history.some(event=>event.type==='created'));
const completionFixture=reconcileStrategicGoalState(completedFixture.goals,[
  {...opening[0],progress:1,status:'completed'}
],{updateIndex:4,phase:'opening'});
assert.ok(completionFixture.events.some(event=>event.type==='completed'),
  'goal completion should be recorded in the lifecycle journal');
const completedRetained=reconcileStrategicGoalState(completionFixture.goals,[],{
  updateIndex:5,phase:'opening'
});
assert.equal(completedRetained.goals[0].status,'completed',
  'completed goals should remain completed during their retention window');
const reopened=reconcileStrategicGoalState(completedRetained.goals,[
  {...opening[0],progress:0.2,status:'active'}
],{updateIndex:6,phase:'opening'});
assert.ok(reopened.events.some(event=>event.type==='reopened'),
  'a goal whose progress becomes incomplete again should be recorded as reopened');

const searched=WGE.bestMove(WGE.startFEN,{
  depth:1,maxDepth:1,maxNodes:50000,timeMs:3000,useBook:false
});
assert.ok(searched.strategicGoalContext,'root search should receive an immutable SGE context');
assert.ok(Array.isArray(searched.strategicGoalMemory),'search should return per-game goal memory for the next turn');
assert.ok(Array.isArray(searched.strategicGoalDiagnostics),'search should expose root goal-ordering diagnostics');
assert.ok(Array.isArray(searched.strategicGoalJournal),'search should return persistent per-game goal journal');
assert.ok(searched.strategicGoalStatistics.created>0,'search should return goal lifecycle statistics');
assert.ok(searched.strategicGoalDiagnostics.some(item=>item.bonus>0),
  'at least one root move should receive a bounded bonus for supporting an active goal');
const developedPosition=WGE.play(WGE.startFEN,'g1f3');
assert.ok(developedPosition,'development fixture move should be legal');
const neutralEvaluation=WGE.evaluate(developedPosition);
const goalConditionedEvaluation=WGE.evaluate(developedPosition,{
  w:initial.bySide.w.evaluationTargets,
  b:WGE.analyzeStrategicGoals(WGE.startFEN,'b').bySide.b.evaluationTargets
});
assert.ok(goalConditionedEvaluation<neutralEvaluation,
  'goal-conditioned evaluation should reward progress for the root side without changing tactical rules');

const first=initial.bySide.w.goals;
const repeated=reconcileStrategicGoalMemory(first,first.map(goal=>({...goal,progress:Math.max(0,(goal.progress||0)-0.25)})),{updateIndex:1});
assert.deepEqual(repeated.map(goal=>goal.id).sort(),first.map(goal=>goal.id).sort());
for(const goal of repeated) {
  const prior=first.find(item=>item.id===goal.id);
  const current=opening.find(item=>item.id===goal.id);
  assert.equal(goal.progress,Math.max(0,(current.progress||0)-0.25),
    'goal progress must reflect the current position, including legitimate regressions');
  assert.equal(goal.createdAt,prior.createdAt,'goal identity and age should survive ordinary refresh');
}
const completedGoals=first.map(goal=>({...goal,status:'completed',progress:1}));
assert.equal(createStrategicSearchContext(completedGoals).primary,null,
  'completed goals must leave the active search context');

const phaseRebuilt=reconcileStrategicGoalMemory(first,endgame,{updateIndex:2});
assert.ok(phaseRebuilt.length>0);
assert.ok(phaseRebuilt.every(goal=>goal.phase==='endgame'),
  'phase transition should discard stale goals from the previous phase');
const emptyPhaseRebuilt=reconcileStrategicGoalMemory(first,[],{updateIndex:2,phase:'endgame'});
assert.equal(emptyPhaseRebuilt.length,0,
  'phase transition must clear obsolete goals even when the new phase generates no candidates');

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
