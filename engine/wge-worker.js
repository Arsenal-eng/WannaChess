import { WGE } from './wge.js';

function analyzeMove(beforeFen, afterFen, uci, options={}) {
  const limits={depth:options.depth||4,maxNodes:options.maxNodes||90000,timeMs:options.timeMs||1900};
  const best=WGE.bestMove(beforeFen,limits);
  const played=WGE.bestMove(afterFen,limits);
  if(!best.depth||!played.depth) return {kind:'pending',lossCp:0,detail:'Недостаточно данных поиска'};
  // Scores are from the side-to-move perspective in each position.
  const lossCp=Math.max(0,Math.min(30000,best.score+played.score));
  const depth=Math.min(best.depth,played.depth);
  const isBest=best.move===uci;
  if(depth<4) return {kind:'unclear',lossCp,bestMove:best.move,playedMove:uci,depth,
    detail:'Недостаточная глубина поиска ('+depth+'). Предварительную оценку не превращаю в Excellent или Brilliant.'};
  let kind;
  if(isBest) kind='best';
  else if(lossCp<=20) kind='excellent';
  else if(lossCp<=50) kind='good';
  else if(lossCp<=100) kind='inaccuracy';
  else if(lossCp<=250) kind='mistake';
  else kind='blunder';
  let detail='Потеря относительно лучшего найденного хода: '+(lossCp/100).toFixed(2)+' пешки. Лучший вариант WGE: '+best.move+'.';
  // Brilliant is a rare, evidence-based label, never a reward for an unusual
  // developing move. Require a real accepted sacrifice and deeper confirmation.
  if(!isBest && lossCp<=15 && Math.min(best.depth,played.depth)>=4) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,{depth:5,timeMs:2100,maxNodes:100000});
    if(sacrifice && sacrifice.label==='brilliant-candidate' &&
       sacrifice.materialLossCp>=300 && sacrifice.sacrificeCp>=300 &&
       sacrifice.searchVsBaselineCp>=-20) {
      kind='brilliant';
      detail='Brilliant: реальная жертва не менее лёгкой фигуры, лучший ответ соперника принимает её, а поиск подтверждает компенсацию. Лучший вариант WGE: '+best.move+'.';
    }
  }
  return {kind,lossCp,bestMove:best.move,playedMove:uci,detail,depth};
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
