import { WGE } from './wge.js';

// analyzeDefensiveIntegrity returns reports under "white" and "black";
// search/game state uses "w" and "b". Keep this translation in one place so
// move-review diagnostics cannot silently read an undefined property.
export function newlyHangingPieces(beforeReport, afterReport, side) {
  const key=side==='w'?'white':side==='b'?'black':null;
  if(!key)return [];
  const before=beforeReport?.[key]?.vulnerable||[];
  const after=afterReport?.[key]?.vulnerable||[];
  return after.filter(piece=>
    piece?.risk==='hanging'&&
    !before.some(old=>old?.square===piece.square&&old?.risk==='hanging'));
}

export function directlyPunishedHangingPiece(afterFen, playedPv, newlyHanging) {
  if(!Array.isArray(playedPv)||playedPv.length<2||!Array.isArray(newlyHanging))return null;
  const reply=playedPv[1];
  if(typeof reply!=='string'||reply.length<4)return null;
  const target=newlyHanging.find(piece=>piece&&piece.risk==='hanging'&&piece.square===reply.slice(2,4));
  if(!target)return null;
  const legalReply=WGE.legalMoves(afterFen).find(move=>move.uci===reply);
  return legalReply?{...target,reply}:null;
}

export function formatTacticalAlerts(pieces=[]) {
  if(!pieces.length)return '';
  return ' Тактическое предупреждение: после этого хода под легальным ударом остаются новые фигуры: '+
    pieces.map(piece=>piece.piece.toUpperCase()+' на '+piece.square).join(', ')+'.';
}

function analyzeMove(beforeFen, afterFen, uci, options={}) {
  if(options.theoryMode) {
    const theory=WGE.openingTheoryMove(beforeFen,uci);
    if(theory)return {kind:'theory',lossCp:0,depth:0,bestMove:uci,theoryName:theory.name,
      detail:'Теоретический ход из дебютной книги WGE: '+theory.name+'. Оценка нейтральная, не является оценкой силы позиции.'};
  }
  // Compare both candidates from the SAME root position and side-to-move.
  // This avoids mixing evaluations from opposite perspectives or different
  // post-move positions, which made small search-depth differences misleading.
  if(!WGE.legalMoves(beforeFen).some(move=>move.uci===uci))
    return {kind:'unclear',lossCp:0,detail:'Ход для анализа не найден среди легальных ходов.'};

  // Tactical diagnostics are independent from search completion. Even when
  // the two searches cannot agree on depth, the reviewer must still report
  // newly exposed pieces instead of hiding that information behind "unclear".
  const mover=beforeFen.split(' ')[1]==='b'?'b':'w';
  const defenseBefore=WGE.analyzeDefensiveIntegrity(beforeFen);
  const defenseAfter=WGE.analyzeDefensiveIntegrity(afterFen);
  const sideReportKey=mover==='w'?'white':'black';
  const newlyHanging=newlyHangingPieces(defenseBefore,defenseAfter,mover);
  const defensiveBefore=defenseBefore[sideReportKey];
  const defensiveAfter=defenseAfter[sideReportKey];
  const diagnostics={defensiveIntegrity:{before:defensiveBefore,after:defensiveAfter,newlyHanging},
    tacticalAlerts:newlyHanging};
  const unclear=(detail,extra={})=>({kind:'unclear',lossCp:0,...diagnostics,...extra,
    detail:detail+formatTacticalAlerts(newlyHanging)});

  // Match the live game search mode and first-tier budget exactly. The
  // review must not disable safety/tactical ordering that was active in play.
  const tiers=[
    {depth:4,maxDepth:4,maxNodes:300000,timeMs:8500},
    {depth:5,maxDepth:5,maxNodes:480000,timeMs:10500}
  ];
  const history=Array.isArray(options.history)?options.history:[];
  let best=null, played=null, tierUsed=0;
  for(let tier=0;tier<tiers.length;tier++) {
    tierUsed=tier+1;
    const limits=tiers[tier];
    best=WGE.bestMove(beforeFen,{...limits,useBook:false,fastMode:false,history});
    played=WGE.bestMove(beforeFen,{...limits,useBook:false,fastMode:false,history,searchMoves:[uci]});

    // Never compare scores from different completed depths. If either search
    // stopped early, retry both at the same completed depth with the stronger
    // budget; otherwise keep the result explicitly uncertain.
    const commonDepth=Math.min(best.depth,played.depth);
    if(commonDepth>=3 && best.depth!==played.depth) {
      const matched={...limits,depth:commonDepth,maxDepth:commonDepth};
      best=WGE.bestMove(beforeFen,{...matched,useBook:false,fastMode:false,history});
      played=WGE.bestMove(beforeFen,{...matched,useBook:false,fastMode:false,history,searchMoves:[uci]});
    }
    if(best.depth>=limits.depth && best.depth===played.depth) break;
    // If both searches only reached depth 3, continue to the larger budget tier.
  }
  if(!best || !played || !best.depth || !played.depth)
    return unclear('Недостаточно данных поиска.');

  const depth=Math.min(best.depth,played.depth);
  const searchDiagnostics={bestMove:best.move,playedMove:uci,depth,
    depthBefore:best.depth,depthAfter:played.depth,
    nodesBefore:best.nodes,nodesAfter:played.nodes,analysisTier:tierUsed};
  if(best.depth!==played.depth || depth<3)
    return unclear('Поиск не смог сравнить варианты на одинаковой глубине (до: '+best.depth+', сыгранный ход: '+played.depth+'). Оценка не выставлена.',searchDiagnostics);

  // Both scores are now from the mover's perspective at the same root.
  const lossCp=Math.max(0,Math.min(30000,best.score-played.score));
  const isBest=best.move===uci;
  const isPreliminary=depth===3;
  const preliminaryCaptureProof=isPreliminary&&!isBest&&lossCp>80
    ?directlyPunishedHangingPiece(afterFen,played.pv,newlyHanging):null;
  if(isPreliminary && !isBest && lossCp>80 && !preliminaryCaptureProof)
    return {kind:'unclear',lossCp,...diagnostics,...searchDiagnostics,
      detail:'Предварительная оценка на глубине 3 слишком нестабильна для вердикта: прямое взятие оставленной фигуры в лучшем ответе не подтверждено. Потеря: '+(lossCp/100).toFixed(2)+' пешки.'+formatTacticalAlerts(newlyHanging)};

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
  if(newlyHanging.length)detail+=' DIS: ход оставляет под легальным ударом новые фигуры: '+newlyHanging.map(piece=>piece.piece.toUpperCase()+' на '+piece.square).join(', ')+'.';
  if(preliminaryCaptureProof)detail+=' Тактическое подтверждение: '+preliminaryCaptureProof.reply+' легально забирает '+preliminaryCaptureProof.piece.toUpperCase()+' на '+preliminaryCaptureProof.square+'.';
  detail+=(isPreliminary?' Предварительная оценка.':'')+' Глубина: '+best.depth+'/'+played.depth+'; узлы: '+best.nodes+'/'+played.nodes+'; этап: '+tierUsed+'/2.';
  if(!isBest && lossCp<=15 && depth>=4) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,
      {depth:5,timeMs:8500,maxNodes:300000,useBook:false,fastMode:false,history});
    if(sacrifice && sacrifice.label==='brilliant-candidate' &&
       sacrifice.materialLossCp>=300 && sacrifice.sacrificeCp>=300 &&
       sacrifice.searchVsBaselineCp>=-20) {
      kind='brilliant';
      detail='Brilliant: реальная жертва не менее лёгкой фигуры, лучший ответ соперника принимает её, а поиск подтверждает компенсацию. Лучший вариант WGE: '+best.move+'.';
    }
  }
  return {kind,lossCp,...diagnostics,...searchDiagnostics,detail};
}

if(typeof self!=='undefined')self.onmessage = event => {
  try {
    const data=event.data||{};
    if(data.kind==='positionEvaluation') {
      const result=WGE.bestMove(data.fen,{
        depth:3,maxNodes:35000,timeMs:450,useBook:false,fastMode:true
      });
      const sideToMove=data.fen.split(' ')[1]==='b'?'b':'w';
      const blackAdvantage=sideToMove==='b'?result.score:-result.score;
      self.postMessage({type:'positionEvaluation',result:{
        blackAdvantage,depth:result.depth,move:result.move,nodes:result.nodes
      }});
      return;
    }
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
