// Adaptive tactical curriculum and controlled candidate exam.
// Drill selection is diagnostic; only tournament results can promote parameters.
export function selectAdaptiveCurriculum(drills, limit = 12) {
  const max = Math.max(0, Math.min(50, Math.floor(limit)));
  if (!max || !Array.isArray(drills)) return [];
  const usable = drills.filter(item => item && typeof item.id === 'string' &&
    typeof item.fen === 'string' && typeof item.solution === 'string' &&
    Array.isArray(item.motifs) && item.motifs.length);
  const seen = new Set();
  const candidates = usable.filter(item => !seen.has(item.id) && seen.add(item.id));
  const selected = [];
  const motifUse = new Map();
  const phaseUse = new Map();
  while (selected.length < max && candidates.length) {
    let bestIndex = -1, bestScore = -Infinity;
    for (let i=0;i<candidates.length;i++) {
      const item=candidates[i];
      const motifs=[...new Set(item.motifs)].filter(x=>typeof x==='string');
      const motifNeed=motifs.reduce((sum,m)=>sum+1/(1+(motifUse.get(m)||0)),0)/Math.max(1,motifs.length);
      const phase=['opening','middlegame','endgame'].includes(item.phase)?item.phase:'unknown';
      const phaseNeed=1/(1+(phaseUse.get(phase)||0));
      const severity=Math.max(0.5,Math.min(3,(Number(item.lossCp)||0)/100));
      const score=severity*(motifNeed+0.5*phaseNeed);
      if(score>bestScore || (score===bestScore && String(item.id)<String(candidates[bestIndex]?.id||''))) {
        bestScore=score;bestIndex=i;
      }
    }
    const [chosen]=candidates.splice(bestIndex,1);
    const motifs=[...new Set(chosen.motifs)].filter(x=>typeof x==='string');
    const phase=['opening','middlegame','endgame'].includes(chosen.phase)?chosen.phase:'unknown';
    for(const motif of motifs)motifUse.set(motif,(motifUse.get(motif)||0)+1);
    phaseUse.set(phase,(phaseUse.get(phase)||0)+1);
    selected.push({...chosen,curriculumPriority:Number(bestScore.toFixed(3))});
  }
  return selected;
}

export function runTacticalCurriculumExam(engine, championParams, candidateParams, curriculum, options = {}) {
  const limits={depth:3,maxDepth:3,maxNodes:18000,timeMs:180,useBook:false,fastMode:true,...options};
  const maxPositions=Math.max(0,Math.min(20,Math.floor(limits.maxPositions??12)));
  delete limits.maxPositions;
  const results=[];
  const restore=()=>engine.setEvaluationParameters(championParams);
  try {
    for(const drill of (Array.isArray(curriculum)?curriculum:[]).slice(0,maxPositions)) {
      if(!drill || typeof drill.fen!=='string')continue;
      engine.setEvaluationParameters(championParams);
      const history=Array.isArray(drill.history)?drill.history:[];
      const championBest=engine.bestMove(drill.fen,{...limits,history});
      // A time/node-limited search still has a useful last fully completed
      // iteration. Compare all variants at that same depth instead of throwing
      // away every position that misses the requested maximum depth.
      const comparisonDepth=championBest.depth||0;
      if(!championBest.move || comparisonDepth<2) {
        results.push({id:drill.id,category:'inconclusive',reason:'champion-search-below-minimum-depth',
          requestedDepth:limits.depth,championDepth:comparisonDepth,nodes:championBest.nodes});
        continue;
      }
      engine.setEvaluationParameters(candidateParams);
      const candidateBest=engine.bestMove(drill.fen,{
        ...limits,depth:comparisonDepth,maxDepth:comparisonDepth,history
      });
      if(!candidateBest.move || candidateBest.depth!==comparisonDepth) {
        results.push({id:drill.id,category:'inconclusive',candidateMove:candidateBest.move||null,
          requestedDepth:limits.depth,championDepth:comparisonDepth,candidateDepth:candidateBest.depth||0,
          nodes:candidateBest.nodes,reason:'candidate-search-incomplete'});
        continue;
      }
      // Judge the candidate's chosen move using Champion weights at the same
      // root and completed depth. This avoids comparing incompatible eval scales.
      engine.setEvaluationParameters(championParams);
      const candidateUnderChampion=engine.bestMove(drill.fen,{
        ...limits,depth:comparisonDepth,maxDepth:comparisonDepth,
        history,searchMoves:[candidateBest.move]
      });
      if(!candidateUnderChampion.move || candidateUnderChampion.depth!==championBest.depth) {
        results.push({id:drill.id,category:'inconclusive',candidateMove:candidateBest.move,
          requestedDepth:limits.depth,depth:comparisonDepth,nodes:candidateUnderChampion.nodes,
          reason:'restricted-search-incomplete'});
        continue;
      }
      const lossCp=Math.max(0,Math.min(30000,championBest.score-candidateUnderChampion.score));
      results.push({id:drill.id,candidateMove:candidateBest.move,referenceMove:drill.solution,
        referenceMatch:candidateBest.move===drill.solution,lossCp,depth:comparisonDepth,
        requestedDepth:limits.depth,nodes:{champion:championBest.nodes,candidate:candidateBest.nodes,reference:candidateUnderChampion.nodes},
        category:lossCp<=50?'solved':lossCp<=100?'partial':'miss',
        motifs:Array.isArray(drill.motifs)?drill.motifs.slice(0,8):[],
        phase:drill.phase||'unknown'});
    }
  } finally { restore(); }
  const completed=results.filter(item=>item.category!=='inconclusive');
  const solved=completed.filter(item=>item.category==='solved').length;
  return {
    positions:results.length,completed:completed.length,inconclusive:results.length-completed.length,
    solved,partial:completed.filter(item=>item.category==='partial').length,
    missed:completed.filter(item=>item.category==='miss').length,
    scorePercent:completed.length?Number((100*solved/completed.length).toFixed(1)):null,
    results
  };
}
