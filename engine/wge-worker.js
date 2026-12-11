import { WGE } from './wge.js';

function analyzeMove(beforeFen, afterFen, uci, options={}) {
  // Review is deliberately independent of the playing repertoire: a book
  // move must never hide a stronger legal alternative from move classification.
  const tiers=[
    {depth:5,maxNodes:160000,timeMs:2800},
    {depth:5,maxNodes:320000,timeMs:4600}
  ];
  let best=null, played=null, tierUsed=0;
  for(let tier=0;tier<tiers.length;tier++) {
    tierUsed=tier+1;
    const limits=tiers[tier];
    if(!best || best.depth<3) best=WGE.bestMove(beforeFen,{...limits,useBook:false,fastMode:true});
    if(!played || played.depth<3) played=WGE.bestMove(afterFen,{...limits,useBook:false,fastMode:true});

    // A depth-3 result with a large apparent loss is not merely "good
    // enough": it is exactly where selective search can mis-rank an unusual
    // opening move. Spend the stronger tier on BOTH positions so the scores
    // remain comparable, rather than immediately returning Unclear.
    const currentDepth=best&&played?Math.min(best.depth,played.depth):0;
    const currentLoss=best&&played?Math.max(0,Math.min(30000,best.score+played.score)):0;
    const unstablePreliminary=currentDepth===3 && best.move!==uci && currentLoss>80;
    if(unstablePreliminary && tier+1<tiers.length) {
      const strongerLimits=tiers[tier+1];
      best=WGE.bestMove(beforeFen,{...strongerLimits,useBook:false,fastMode:true});
      played=WGE.bestMove(afterFen,{...strongerLimits,useBook:false,fastMode:true});
    }
    if(best.depth>=3 && played.depth>=3 && !unstablePreliminary) break;
  }
  if(!best || !played || !best.depth || !played.depth)
    return {kind:'pending',lossCp:0,detail:'Недостаточно данных поиска'};
  // Scores are from the side-to-move perspective in each position.
  const lossCp=Math.max(0,Math.min(30000,best.score+played.score));
  const depth=Math.min(best.depth,played.depth);
  const diagnostics={bestMove:best.move,playedMove:uci,depth,
    depthBefore:best.depth,depthAfter:played.depth,
    nodesBefore:best.nodes,nodesAfter:played.nodes,analysisTier:tierUsed};
  if(depth<3) return {kind:'unclear',lossCp,...diagnostics,
    detail:'После расширенного поиска не достигнута глубина 3 (до хода: '+best.depth+', после: '+played.depth+'). Узлы: '+best.nodes+'/'+played.nodes+'. Оценка оставлена неопределённой.'};
  const isPreliminary=depth===3;
  if(isPreliminary && best.move!==uci && lossCp>80)
    return {kind:'unclear',lossCp,...diagnostics,
      detail:'Предварительная оценка на глубине 3 слишком нестабильна для вердикта. Потеря: '+(lossCp/100).toFixed(2)+' пешки; узлы: '+best.nodes+'/'+played.nodes+'.'};
  const isBest=best.move===uci;
  let kind;
  if(isBest) kind='best';
  else if(isPreliminary && lossCp<=35) kind='excellent';
  else if(isPreliminary) kind='good';
  else if(lossCp<=20) kind='excellent';
  else if(lossCp<=50) kind='good';
  else if(lossCp<=100) kind='inaccuracy';
  else if(lossCp<=250) kind='mistake';
  else kind='blunder';
  let detail='Потеря относительно лучшего найденного хода: '+(lossCp/100).toFixed(2)+' пешки. Лучший вариант WGE: '+best.move+'.';
  detail+=(isPreliminary?' Предварительная оценка.':'')+' Глубина: '+best.depth+'/'+played.depth+'; узлы: '+best.nodes+'/'+played.nodes+'; этап: '+tierUsed+'/2.';
  // Brilliant is a rare, evidence-based label, never a reward for an unusual
  // developing move. Require a real accepted sacrifice and deeper confirmation.
  if(!isBest && lossCp<=15 && depth>=4) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,
      {depth:5,timeMs:2600,maxNodes:140000,useBook:false,fastMode:true});
    if(sacrifice && sacrifice.label==='brilliant-candidate' &&
       sacrifice.materialLossCp>=300 && sacrifice.sacrificeCp>=300 &&
       sacrifice.searchVsBaselineCp>=-20) {
      kind='brilliant';
      detail='Brilliant: реальная жертва не менее лёгкой фигуры, лучший ответ соперника принимает её, а поиск подтверждает компенсацию. Лучший вариант WGE: '+best.move+'.';
    }
  }
  return {kind,lossCp,...diagnostics,detail};
}

self.onmessage = event => {
  try {
    const data=event.data||{};
    if(data.kind==='analyzeMove') {
      self.postMessage({type:'analysis',result:analyzeMove(data.beforeFen,data.afterFen,data.uci,data.options||{})});
      return;
    }
    const result = WGE.bestMove(data.fen, {
      ...(data.options || {}),
      onProgress: progress => self.postMessage({ type: 'progress', ...progress })
    });
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'done', error: error && error.message ? error.message : String(error) });
  }
};
