import { WGE } from './wge.js';

function analyzeMove(beforeFen, afterFen, uci, options={}) {
  const limits={depth:options.depth||3,maxNodes:options.maxNodes||45000,timeMs:options.timeMs||1100};
  const best=WGE.bestMove(beforeFen,limits);
  const played=WGE.bestMove(afterFen,limits);
  if(!best.depth||!played.depth) return {kind:'pending',lossCp:0,detail:'Недостаточно данных поиска'};
  // Scores are from the side-to-move perspective in each position.
  const lossCp=Math.max(0,Math.min(30000,best.score+played.score));
  const isBest=best.move===uci;
  let kind;
  if(isBest) kind='best';
  else if(lossCp<=20) kind='excellent';
  else if(lossCp<=50) kind='good';
  else if(lossCp<=100) kind='inaccuracy';
  else if(lossCp<=250) kind='mistake';
  else kind='blunder';
  let detail='Потеря относительно лучшего найденного хода: '+(lossCp/100).toFixed(2)+' пешки. Лучший вариант WGE: '+best.move+'.';
  if(!isBest && lossCp<=25) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,{depth:3,timeMs:700,maxNodes:30000});
    if(sacrifice && sacrifice.label==='brilliant-candidate') {
      kind='brilliant';
      detail='Кандидат на brilliant: жертва с поисково подтверждённой компенсацией. Лучший вариант WGE: '+best.move+'.';
    }
  }
  return {kind,lossCp,bestMove:best.move,playedMove:uci,detail,depth:Math.min(best.depth,played.depth)};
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
