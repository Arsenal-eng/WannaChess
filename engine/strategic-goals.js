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
    const emergency=typeof input.emergency==='object'?input.emergency:{};
    const type=emergency.type==='protect-tactical-piece'?'protect-tactical-piece':'king-in-check';
    const title=emergency.title||(type==='king-in-check'?'Resolve the immediate check':'Protect the tactically exposed piece');
    const evidence=Array.isArray(emergency.evidence)?emergency.evidence:
      [type==='king-in-check'?'Side to move is in check':'A valuable piece is exposed to a legal attack'];
    goals.push(candidate(side,phase,type,title,100,1,0,evidence,emergency.target||'king-safety'));
  }
  if(phase==='opening') {
    const opening=input.openingProfile;
    if(opening&&opening.positionConsistent===true&&opening.confidence>=0.65) {
      const family=opening.family;
      let title=null,priority=68,progress=0,evidence=[];
      if(family==="King's Gambit") {
        title=side==='w'
          ?'Convert the gambit lead into rapid development and kingside initiative'
          :'Consolidate the kingside while completing development';
        priority=side==='w'?78:73;
        progress=clamp(1-(s.undevelopedMinors||0)/4,0,1);
        evidence=['Recognized opening family: '+family,'Do not trade initiative for material without calculation'];
      } else if(family==='Italian Game') {
        title=side==='w'
          ?'Coordinate the Italian bishop and prepare a central break'
          :'Neutralize the Italian bishop pressure and contest the center';
        priority=side==='w'?74:70;
        progress=clamp((s.centralPawns||0)/2,0,1);
        evidence=['Recognized opening family: '+family,'Prioritize development and central control'];
      } else if(family==="Queen's Gambit") {
        title=side==='w'
          ?'Maintain central pressure after the Queen’s Gambit'
          :'Challenge the Queen’s Gambit center without weakening the structure';
        priority=side==='w'?76:72;
        progress=clamp((s.centralPawns||0)/2,0,1);
        evidence=['Recognized opening family: '+family,'Central tension and piece development'];
      } else if(family==='Sicilian Defense') {
        title=side==='b'
          ?'Prepare timely Sicilian central counterplay'
          :'Maintain central control against the Sicilian counterattack';
        priority=side==='b'?78:70;
        progress=clamp((s.centralPawns||0)/2,0,1);
        evidence=['Recognized opening family: '+family,'Do not force a central break before it is tactically sound'];
      } else if(family==="King's Indian Defense") {
        title=side==='b'
          ?'Maintain central tension while preparing the King’s Indian kingside break'
          :'Preserve central space and restrain the King’s Indian break';
        priority=side==='b'?77:72;
        progress=clamp((s.centralPawns||0)/2,0,1);
        evidence=['Recognized opening family: '+family,'Balance central space against kingside play'];
      } else if(family==='Scandinavian Defense') {
        title=side==='b'
          ?'Secure the advanced queen and finish development'
          :'Use development tempi to challenge the Scandinavian queen';
        priority=side==='b'?76:69;
        progress=clamp(1-(s.undevelopedMinors||0)/4,0,1);
        evidence=['Recognized opening family: '+family,'Avoid repeated queen moves without a concrete reason'];
      }
      if(title)goals.push(candidate(side,phase,'opening-family-plan',title,priority,
        opening.confidence,progress,evidence,family));
    }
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

export function reconcileStrategicGoalState(previous=[],candidates=[],options={}) {
  const prior=Array.isArray(previous)?previous:[];
  const byId=new Map(prior.map(goal=>[goal.id,goal]));
  const next=[],events=[];
  const maxAge=Number.isFinite(options.maxStaleUpdates)?options.maxStaleUpdates:2;
  const updateIndex=Number.isFinite(options.updateIndex)?options.updateIndex:0;
  const emit=(type,goal,details={})=>events.push({
    type,goalId:goal.id,side:goal.side,phase:goal.phase,updateIndex,...details
  });
  for(const item of candidates) {
    const old=byId.get(item.id);
    const progress=clamp(item.progress,0,1);
    const status=progress>=1?'completed':'active';
    const history=old?[...(old.history||[])]:[];
    if(!old) {
      emit('created',item,{progress,status});
      history.push({type:'created',updateIndex,progress});
    } else {
      if(old.status==='dormant') {
        emit('reactivated',item,{progress});
        history.push({type:'reactivated',updateIndex,progress});
      } else if(old.status==='completed'&&status==='active') {
        emit('reopened',item,{progress,reason:'goal-progress-no-longer-complete'});
        history.push({type:'reopened',updateIndex,progress});
      }
      if(Math.abs(progress-(old.progress||0))>=0.05) {
        emit('progress-changed',item,{from:old.progress||0,to:progress});
        history.push({type:'progress-changed',updateIndex,from:old.progress||0,to:progress});
      }
      if(status==='completed'&&old.status!=='completed') {
        emit('completed',item,{progress});
        history.push({type:'completed',updateIndex,progress});
      }
    }
    next.push({
      ...item,progress,status,history:history.slice(-12),age:0,
      createdAt:old?.createdAt??updateIndex
    });
    byId.delete(item.id);
  }
  const currentPhase=PHASES.has(options.phase)?options.phase:
    candidates.find(goal=>PHASES.has(goal.phase))?.phase||null;
  for(const old of byId.values()) {
    if(currentPhase&&old.phase!==currentPhase) {
      emit('cancelled',old,{reason:'phase-transition'});
      continue;
    }
    const age=(old.age||0)+1;
    if(old.status==='completed') {
      if(age<=maxAge)next.push({...old,age,status:'completed'});
      else emit('archived',old,{reason:'completed-goal-retention-ended'});
      continue;
    }
    if(age<=maxAge) {
      if(old.status!=='dormant') {
        emit('dormant',old,{reason:'No longer generated by the current position'});
      }
      next.push({...old,age,status:'dormant',
        dormantReason:'No longer generated by the current position'});
    } else emit('expired',old,{reason:'stale-goal-grace-period-ended'});
  }
  return {
    goals:next.sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id)),
    events
  };
}

export function reconcileStrategicGoalMemory(previous=[],candidates=[],options={}) {
  return reconcileStrategicGoalState(previous,candidates,options).goals;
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
