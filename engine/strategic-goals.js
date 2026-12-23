/*
 * Strategic Goal Engine (SGE) foundation.
 * Pure goal generation and per-game memory reconciliation. Search sessions receive
 * immutable snapshots; speculative search branches must never mutate this memory.
 */
const PHASES = new Set(['opening','middlegame','endgame']);
const clamp = (value,min,max) => Math.max(min,Math.min(max,Number(value)||0));
const goalId = (side,phase,type,target='') => [side,phase,type,target].filter(Boolean).join(':');

function candidate(side,phase,type,title,priority,confidence,progress,evidence,target='') {
  return {
    id:goalId(side,phase,type,target),side,phase,type,title,target,
    priority:clamp(priority,1,100),confidence:clamp(confidence,0,1),
    progress:clamp(progress,0,1),status:progress>=1?'completed':'active',
    evidence:Array.isArray(evidence)?evidence:[],dependencies:[]
  };
}

export function generateStrategicGoalCandidates(input={}) {
  const phase=PHASES.has(input.phase)?input.phase:'middlegame';
  const side=input.side==='b'?'b':'w';
  const s=input.signals||{};
  const goals=[];
  if(input.emergency) {
    goals.push(candidate(side,phase,'king-in-check','Resolve the immediate check',100,1,0,
      ['Side to move is in check'],'king-safety'));
  }
  if(phase==='opening') {
    const undeveloped=clamp(s.undevelopedMinors,0,4);
    if(undeveloped>0)goals.push(candidate(side,phase,'develop-minors','Complete minor-piece development',
      76,0.96,1-undeveloped/4,[`Undeveloped minor pieces: ${undeveloped}`],'minor-development'));
    const central=clamp(s.centralPawns,0,4);
    if(central<2)goals.push(candidate(side,phase,'contest-center','Establish or contest the center',
      70,0.9,central/2,[`Central pawns: ${central}`],'center'));
    if(!s.kingCastled&&s.castlingRights)goals.push(candidate(side,phase,'castle-king','Secure the king by castling',
      82,0.94,0,['Castling remains legally available'],'king-safety'));
    if(s.queenMovedEarly)goals.push(candidate(side,phase,'queen-retreat-tempo','Avoid further queen moves while undeveloped',
      55,0.78,0,['Queen has moved before minor development is complete'],'queen-tempo'));
  } else if(phase==='middlegame') {
    if(s.outpostCount>0)goals.push(candidate(side,phase,'occupy-outpost','Exploit a supported outpost',
      74,0.88,0,[`Supported outposts: ${s.outpostCount}`],'outpost'));
    if(s.rookCount>0&&s.openRookFiles<1)goals.push(candidate(side,phase,'activate-rooks','Activate rooks on open or semi-open files',
      68,0.86,clamp(s.openRookFiles/Math.max(1,s.rookCount),0,1),['Rooks are available for file activation'],'rook-file'));
    if(s.centerControl<3)goals.push(candidate(side,phase,'improve-center-control','Improve central control',
      62,0.82,clamp(s.centerControl/3,0,1),[`Central-control index: ${clamp(s.centerControl,0,20)}`],'center'));
    if(s.space<4)goals.push(candidate(side,phase,'gain-space','Gain useful space without weakening the structure',
      48,0.72,clamp(s.space/4,0,1),[`Space index: ${clamp(s.space,0,20)}`],'space'));
  } else {
    if(s.passedPawns>0)goals.push(candidate(side,phase,'advance-passed-pawn','Advance and support a passed pawn',
      86,0.96,clamp(s.passedPawnProgress,0,1),[`Passed pawns: ${s.passedPawns}`],'passed-pawn'));
    if(s.kingActivity<12)goals.push(candidate(side,phase,'activate-king','Centralize the king',
      72,0.9,clamp(s.kingActivity/12,0,1),[`King activity: ${clamp(s.kingActivity,0,100)}`],'king-activity'));
    if(s.pawnMajority>0)goals.push(candidate(side,phase,'create-passer','Create a passed pawn using the pawn majority',
      66,0.84,0,[`Pawn majority: ${s.pawnMajority}`],'pawn-majority'));
  }
  const available=new Set(goals.map(goal=>goal.type));
  for(const goal of goals) {
    // Dependencies are advisory planning relationships, never hard move gates.
    if(goal.type==='castle-king'&&available.has('develop-minors'))
      goal.dependencies.push(goalId(side,phase,'develop-minors','minor-development'));
    if(goal.type==='advance-passed-pawn'&&available.has('activate-king'))
      goal.dependencies.push(goalId(side,phase,'activate-king','king-activity'));
    if(goal.type==='create-passer'&&available.has('advance-passed-pawn'))
      goal.dependencies.push(goalId(side,phase,'advance-passed-pawn','passed-pawn'));
  }
  return goals.sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
}

export function reconcileStrategicGoalMemory(previous=[],candidates=[],options={}) {
  const prior=Array.isArray(previous)?previous:[];
  const byId=new Map(prior.map(goal=>[goal.id,goal]));
  const next=[];
  const maxAge=Number.isFinite(options.maxStaleUpdates)?options.maxStaleUpdates:2;
  for(const item of candidates) {
    const old=byId.get(item.id);
    const progress=clamp(item.progress,0,1);
    next.push(old?{
      ...item,
      // Preserve goal identity and avoid noisy progress regression between updates.
      progress,
      age:0,
      createdAt:old.createdAt??options.updateIndex??0,
      status:progress>=1?'completed':'active'
    }:{...item,age:0,createdAt:options.updateIndex??0});
    byId.delete(item.id);
  }
  const currentPhase=PHASES.has(options.phase)?options.phase:
    candidates.find(goal=>PHASES.has(goal.phase))?.phase||null;
  for(const old of byId.values()) {
    // A phase transition rebuilds the goal set instead of carrying obsolete
    // opening plans into the middlegame or endgame.
    if(currentPhase&&old.phase!==currentPhase)continue;
    const age=(old.age||0)+1;
    if(age<=maxAge)next.push({...old,age,status:'dormant',dormantReason:'No longer generated by the current position'});
  }
  return next.sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
}

export function createStrategicSearchContext(goals=[],options={}) {
  const active=goals.filter(goal=>goal.status==='active');
  const sorted=[...active].sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
  const emergency=sorted.find(goal=>goal.priority>=100);
  const primary=emergency||sorted[0]||null;
  const secondary=sorted.filter(goal=>goal.id!==primary?.id).slice(0,3);
  const snapshot={
    updateIndex:Number.isFinite(options.updateIndex)?options.updateIndex:0,
    primary:primary?{...primary,evidence:[...(primary.evidence||[])],dependencies:[...(primary.dependencies||[])]}:null,
    secondary:secondary.map(goal=>({...goal,evidence:[...(goal.evidence||[])],dependencies:[...(goal.dependencies||[])]}))
  };
  if(snapshot.primary) {
    Object.freeze(snapshot.primary.evidence);
    Object.freeze(snapshot.primary.dependencies);
    Object.freeze(snapshot.primary);
  }
  for(const goal of snapshot.secondary) {
    Object.freeze(goal.evidence);Object.freeze(goal.dependencies);Object.freeze(goal);
  }
  Object.freeze(snapshot.secondary);
  return Object.freeze(snapshot);
}
