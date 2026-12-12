// WGE Learning Core: provenance, version-safe generations and balanced review selection.
export const LEARNING_CORE_VERSION = '1.0.0';

function phaseOf(fen) {
  const fields=String(fen||'').split(' ');
  const placement=fields[0]||'';
  const queens=(placement.match(/q/gi)||[]).length;
  const rooks=(placement.match(/r/gi)||[]).length;
  const minors=(placement.match(/[bn]/gi)||[]).length;
  // Match the engine's conventional 24-unit phase scale instead of using a
  // raw piece-count cutoff that labels many active middlegames as endings.
  const phaseUnits=queens*4+rooks*2+minors;
  const fullmove=Number(fields[5])||1;
  return phaseUnits<=8?'endgame':fullmove<=10?'opening':'middlegame';
}

export function selectDiverseReviewBatch(pending, limit=24) {
  const source=Array.isArray(pending)?pending.filter(x=>x&&typeof x.id==='string'&&typeof x.fen==='string'&&typeof x.move==='string'):[];
  const count=Math.max(0,Math.min(50,Math.floor(Number(limit)||0)));
  const remaining=[...source];
  const selected=[];
  const phaseUse=new Map(),actorUse=new Map(),gameUse=new Map();
  while(selected.length<count&&remaining.length){
    let bestIndex=0,bestScore=-Infinity;
    for(let i=0;i<remaining.length;i++){
      const item=remaining[i];
      const phase=phaseOf(item.fen);
      const actor=item.actor==='candidate'?'candidate':'champion';
      const game=String(item.gameNo??item.id);
      const score=2/(1+(phaseUse.get(phase)||0))+
        1.5/(1+(actorUse.get(actor)||0))+
        1.25/(1+(gameUse.get(game)||0))+
        (item.teacherPriority?Math.min(2,Number(item.teacherPriority)||0):0)-
        i*0.00001;
      if(score>bestScore){bestScore=score;bestIndex=i;}
    }
    const [item]=remaining.splice(bestIndex,1);
    selected.push(item);
    const phase=phaseOf(item.fen),actor=item.actor==='candidate'?'candidate':'champion',game=String(item.gameNo??item.id);
    phaseUse.set(phase,(phaseUse.get(phase)||0)+1);
    actorUse.set(actor,(actorUse.get(actor)||0)+1);
    gameUse.set(game,(gameUse.get(game)||0)+1);
  }
  return selected;
}

export function buildLearningFocus(reviewed, minimumSamples=8) {
  const counts=new Map();
  for(const item of Array.isArray(reviewed)?reviewed:[]){
    const teacher=item?.teacher;
    if(!teacher||teacher.source!=='Stockfish 19'||!['blunder','mistake','inaccuracy'].includes(teacher.category))continue;
    // Learn from the refutation of the played move, not the teacher's
    // preferred line. The best line may contain motifs unrelated to the error.
    const motifs=Array.isArray(teacher.playedLineMotifs)&&teacher.playedLineMotifs.length
      ?teacher.playedLineMotifs:['positional-refutation'];
    const severity=teacher.category==='blunder'?3:teacher.category==='mistake'?2:1;
    for(const motif of new Set(motifs)){
      const row=counts.get(motif)||{motif,count:0,weight:0};
      row.count++;row.weight+=severity;
      counts.set(motif,row);
    }
  }
  return [...counts.values()]
    .filter(x=>x.count>=Math.max(1,minimumSamples))
    .map(x=>({...x,priority:Number((x.weight/Math.sqrt(x.count)).toFixed(3))}))
    .sort((a,b)=>b.priority-a.priority||a.motif.localeCompare(b.motif))
    .slice(0,12);
}

export function reconcileTrainingCandidate(stateInput, identity) {
  const state={...(stateInput&&typeof stateInput==='object'?stateInput:{})};
  state.candidateArchive=Array.isArray(state.candidateArchive)?state.candidateArchive:[];
  const candidate=state.candidate;
  const matches=candidate&&candidate.engineVersion===identity.engineVersion&&
    candidate.engineFingerprint===identity.engineFingerprint;
  if(candidate&&!matches){
    state.candidateArchive.push({
      id:candidate.id||'legacy-candidate',
      engineVersion:candidate.engineVersion||'unknown',
      engineFingerprint:candidate.engineFingerprint||null,
      result:candidate.result||null,
      mutation:candidate.mutation||null,
      archivedAt:identity.createdAt,
      reason:'engine-or-training-source-changed'
    });
    state.candidateArchive=state.candidateArchive.slice(-20);
    state.candidate=null;
    state.lastOutcome='candidate-archived-for-version-change';
  }
  state.trainingIdentity={...identity,coreVersion:LEARNING_CORE_VERSION};
  return {state,archived:!!candidate&&!matches};
}

export function summarizeLearningCoverage(pending, reviewed) {
  const all=[...(Array.isArray(pending)?pending:[]),...(Array.isArray(reviewed)?reviewed:[])];
  const phases={opening:0,middlegame:0,endgame:0};
  const actors={candidate:0,champion:0};
  for(const item of all){
    phases[phaseOf(item.fen)]++;
    actors[item.actor==='candidate'?'candidate':'champion']++;
  }
  const total=all.length;
  return {total,pending:Array.isArray(pending)?pending.length:0,
    reviewed:Array.isArray(reviewed)?reviewed.length:0,phases,actors,
    phaseCoverage:Object.values(phases).filter(x=>x>0).length,
    balanced:total>0&&Object.values(phases).every(x=>x>0)};
}
