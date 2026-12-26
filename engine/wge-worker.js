import { WGE } from './wge.js';

// This worker instance belongs to one live game. The UI terminates it when a
// new game starts or the user undoes, so this table never crosses game sessions.
const liveGameTranspositionTable=WGE.createTranspositionTable(50000);

let ponderState={active:false,timer:null,fen:null,history:[],depth:4,maxDepth:8,maxNodes:30000};
function stopPondering(notify=true) {
  const wasActive=ponderState.active;
  ponderState.active=false;
  if(ponderState.timer!==null)clearTimeout(ponderState.timer);
  ponderState.timer=null;
  ponderState.fen=null;
  ponderState.history=[];
  if(notify&&wasActive&&typeof self!=='undefined')self.postMessage({type:'ponderStopped'});
}
function runPonderSlice() {
  const state=ponderState;
  if(!state.active||!state.fen)return;
  state.timer=null;
  try {
    const result=WGE.bestMove(state.fen,{
      depth:state.depth,maxDepth:state.depth,maxNodes:state.maxNodes,timeMs:250,
      useBook:false,fastMode:false,allowClaimDraw:true,history:state.history,
      transpositionTable:liveGameTranspositionTable
    });
    if(!state.active)return;
    self.postMessage({type:'ponderProgress',depth:result.depth||0,targetDepth:state.depth,
      nodes:result.nodes||0,ttEntries:WGE.getTranspositionTableStats(liveGameTranspositionTable).entries});
    if(result.depth>=state.depth&&state.depth<state.maxDepth)state.depth++;
    // Short slices let queued stop/new-position messages reach this worker.
    state.timer=setTimeout(runPonderSlice,50);
  } catch(error) {
    stopPondering(false);
    self.postMessage({type:'ponderError',message:error&&error.message?error.message:String(error)});
  }
}
function startPondering(data={}) {
  stopPondering(false);
  if(typeof data.fen!=='string'||!data.fen.trim())return;
  const options=data.options||{};
  ponderState={
    active:true,timer:null,fen:data.fen,
    history:Array.isArray(options.history)?options.history.slice(-150):[],
    depth:Math.max(3,Math.min(6,Number(options.depth)||4)),
    maxDepth:Math.max(4,Math.min(9,Number(options.maxDepth)||8)),
    maxNodes:Math.max(10000,Math.min(60000,Number(options.maxNodes)||30000))
  };
  self.postMessage({type:'ponderStarted',depth:ponderState.depth});
  ponderState.timer=setTimeout(runPonderSlice,0);
}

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

export function reviewSearchTiers(options={}) {
  const requestedDepth=Math.max(4,Math.min(7,Number(options.depth)||5));
  const requestedNodes=Math.max(250000,Math.min(650000,Number(options.maxNodes)||500000));
  const requestedTime=Math.max(4000,Math.min(10000,Number(options.timeMs)||5000));
  // Give both the best-move and played-move searches a meaningful budget.
  // The second tier retries both candidates at a deeper target; no score is
  // compared unless the completed depths match.
  return [
    {depth:4,maxDepth:4,maxNodes:requestedNodes,timeMs:requestedTime},
    {depth:requestedDepth,maxDepth:requestedDepth,
      maxNodes:Math.min(900000,Math.round(requestedNodes*1.5)),
      timeMs:Math.min(15000,Math.round(requestedTime*1.5))}
  ];
}

export function summarizeSearchHealth(result={}) {
  const tacticalAudits=Array.isArray(result.rootTacticalChainAudits)?result.rootTacticalChainAudits:[];
  const truncatedAudits=tacticalAudits.filter(audit=>audit&&audit.truncated);
  return {
    depth:Number(result.depth)||0,maxDepth:Number(result.maxDepth)||0,nodes:Number(result.nodes)||0,
    emergencyFallback:result.emergencyFallback===true,partialRootSearch:result.partialRootSearch===true,
    fallbackSource:result.fallbackSource||null,searchLimitReached:result.searchLimitReached===true,
    searchLimitReason:result.searchLimitReason||null,tacticalAuditCount:tacticalAudits.length,
    truncatedTacticalAudits:truncatedAudits.length,
    tacticalAuditTruncatedMoves:truncatedAudits.map(audit=>audit.move).filter(Boolean)
  };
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
    return {kind:'provisional',lossCp:0,detail:'Предварительно: ход не найден среди легальных ходов, поэтому оценка невозможна.'};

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
  const provisional=(detail,extra={})=>({kind:'provisional',lossCp:0,...diagnostics,...extra,
    detail:'Предварительно: '+detail+formatTacticalAlerts(newlyHanging)});

  // Match the live game search mode and first-tier budget exactly. The
  // review must not disable safety/tactical ordering that was active in play.
  // Respect the budget supplied by the UI. The old hard-coded 8.5/10.5s
  // tiers silently ignored the caller's 2.8s/160k budget and could pile up
  // expensive workers while the engine was already thinking.
  const tiers=reviewSearchTiers(options);
  const history=Array.isArray(options.history)?options.history:[];
  let best=null, played=null, tierUsed=0;
  const progressTotals={best:0,played:0},lastProgressNodes={best:0,played:0};
  const reportProgress=(stage,progress={})=>{if(typeof options.onProgress!=='function')return;const nodes=Number(progress.nodes)||0;progressTotals[stage]+=nodes>=lastProgressNodes[stage]?nodes-lastProgressNodes[stage]:nodes;lastProgressNodes[stage]=nodes;options.onProgress({stage,nodes:progressTotals[stage],depth:Number(progress.depth)||0,seldepth:Number(progress.seldepth)||0,nps:Number(progress.nps)||0});};
  for(let tier=0;tier<tiers.length;tier++) {
    tierUsed=tier+1;
    const limits=tiers[tier];
    best=WGE.bestMove(beforeFen,{...limits,useBook:false,fastMode:false,history,onProgress:p=>reportProgress('best',p)});
    played=WGE.bestMove(beforeFen,{...limits,useBook:false,fastMode:false,history,searchMoves:[uci],onProgress:p=>reportProgress('played',p)});

    // Never compare scores from different completed depths. If either search
    // stopped early, retry both at the same completed depth with the stronger
    // budget; otherwise keep the result explicitly uncertain.
    const commonDepth=Math.min(best.depth,played.depth);
    if(commonDepth>=2 && best.depth!==played.depth) {
      const matched={...limits,depth:commonDepth,maxDepth:commonDepth};
      // Keep the result already completed at commonDepth. Re-search only the
      // deeper side instead of repeating both expensive searches.
      if(best.depth>commonDepth)
        best=WGE.bestMove(beforeFen,{...matched,useBook:false,fastMode:false,history,onProgress:p=>reportProgress('best',p)});
      if(played.depth>commonDepth)
        played=WGE.bestMove(beforeFen,{...matched,useBook:false,fastMode:false,history,searchMoves:[uci],onProgress:p=>reportProgress('played',p)});
    }
    if(best.depth>=limits.depth && best.depth===played.depth) break;
    // If both searches only reached a shallow common depth, try the larger tier.
  }
  if(!best || !played || !best.depth || !played.depth)
    return provisional('поиск не набрал достаточную глубину для надёжной оценки.',{
      searchHealth:{best:summarizeSearchHealth(best||{}),played:summarizeSearchHealth(played||{})}});

  const depth=Math.min(best.depth,played.depth);
  const bestHealth=summarizeSearchHealth(best),playedHealth=summarizeSearchHealth(played);
  const searchDiagnostics={bestMove:best.move,playedMove:uci,depth,
    depthBefore:best.depth,depthAfter:played.depth,
    nodesBefore:best.nodes,nodesAfter:played.nodes,analysisTier:tierUsed,
    searchHealth:{best:bestHealth,played:playedHealth}};
  if(best.depth!==played.depth || depth<2) {
    const reasons=[];
    if(bestHealth.emergencyFallback||playedHealth.emergencyFallback)reasons.push('сработал аварийный выбор');
    if(bestHealth.searchLimitReached||playedHealth.searchLimitReached)
      reasons.push('исчерпан лимит '+[bestHealth.searchLimitReason,playedHealth.searchLimitReason].filter(Boolean).join('/'));
    if(bestHealth.truncatedTacticalAudits||playedHealth.truncatedTacticalAudits)reasons.push('тактический аудит усечён');
    return provisional('поиск не смог сравнить варианты на одинаковой глубине (лучший ход: '+best.depth+', сыгранный ход: '+played.depth+'). '+
      (reasons.length?'Причины/сигналы: '+reasons.join('; ')+'. ':'')+
      'Потеря материала не утверждается.',searchDiagnostics);
  }

  // Both scores are now from the mover's perspective at the same root.
  const lossCp=Math.max(0,Math.min(30000,best.score-played.score));
  const isBest=best.move===uci;
  const preliminaryCaptureProof=depth===3&&!isBest&&lossCp>80
    ?directlyPunishedHangingPiece(afterFen,played.pv,newlyHanging):null;

  // Depth 3 is not enough for a normal-confidence verdict, but it is useful
  // for a clearly large score loss. Use deliberately wider bands and label
  // the result as shallow so the UI no longer hides every useful signal.
  // Depth 1-2 remains provisional: those searches are too unstable.
  let kind;
  if(depth===3) {
    if(isBest) kind='best';
    else if(lossCp<=30) kind='excellent';
    else if(lossCp<=80) kind='good';
    else if(lossCp<=150) kind='inaccuracy';
    else if(lossCp<=350) kind='mistake';
    else kind='blunder';
    const shallowDetail='Оценка на глубине 3 (пониженная надёжность). Потеря относительно найденного лучшего хода: '+(lossCp/100).toFixed(2)+' пешки.';
    const proof=preliminaryCaptureProof
      ?' Тактическое подтверждение: '+preliminaryCaptureProof.reply+' легально забирает '+preliminaryCaptureProof.piece.toUpperCase()+' на '+preliminaryCaptureProof.square+'.':'';
    return {kind,confidence:'shallow',lossCp,...diagnostics,...searchDiagnostics,
      detail:shallowDetail+' Лучший вариант WGE: '+best.move+'.'+proof+formatTacticalAlerts(newlyHanging)};
  }
  if(depth<4)
    return {kind:'provisional',lossCp,...diagnostics,...searchDiagnostics,
      detail:'Предварительно: глубина '+depth+' недостаточна для классификации. Потеря относительно найденного лучшего хода: '+(lossCp/100).toFixed(2)+' пешки.'+formatTacticalAlerts(newlyHanging)};

  if(isBest) kind='best';
  else if(lossCp<=20) kind='excellent';
  else if(lossCp<=50) kind='good';
  else if(lossCp<=100) kind='inaccuracy';
  else if(lossCp<=250) kind='mistake';
  else kind='blunder';

  let detail='Потеря относительно лучшего найденного хода: '+(lossCp/100).toFixed(2)+' пешки. Лучший вариант WGE: '+best.move+'.';
  if(newlyHanging.length)detail+=' DIS: ход оставляет под легальным ударом новые фигуры: '+newlyHanging.map(piece=>piece.piece.toUpperCase()+' на '+piece.square).join(', ')+'.';
  if(preliminaryCaptureProof)detail+=' Тактическое подтверждение: '+preliminaryCaptureProof.reply+' легально забирает '+preliminaryCaptureProof.piece.toUpperCase()+' на '+preliminaryCaptureProof.square+'.';
  detail+=' Глубина: '+best.depth+'/'+played.depth+'; узлы: '+best.nodes+'/'+played.nodes+'; этап: '+tierUsed+'/2.';
  if(!isBest && lossCp<=15 && depth>=4) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,
      {depth:4,timeMs:Math.min(tiers[0].timeMs,2500),maxNodes:Math.min(tiers[0].maxNodes,90000),useBook:false,fastMode:false,history});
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
    if(data.kind==='ponder') {
      startPondering(data);
      return;
    }
    if(data.kind==='stopPonder') {
      stopPondering(true);
      return;
    }
    // A real search takes priority over background pondering, but retains the
    // same worker and therefore the same per-game transposition table.
    stopPondering(false);
    if(data.kind==='positionEvaluation') {
      const result=WGE.bestMove(data.fen,{
        depth:4,maxNodes:90000,timeMs:1200,useBook:false,fastMode:false
      });
      const sideToMove=data.fen.split(' ')[1]==='b'?'b':'w';
      const blackAdvantage=sideToMove==='b'?result.score:-result.score;
      self.postMessage({type:'positionEvaluation',result:{
        blackAdvantage,depth:result.depth,move:result.move,nodes:result.nodes
      }});
      return;
    }
    if(data.kind==='analyzeMove') {
      const options={...(data.options||{}),onProgress:progress=>self.postMessage({type:'analysisProgress',...progress})};
      self.postMessage({type:'analysis',result:analyzeMove(data.beforeFen,data.afterFen,data.uci,options)});
      return;
    }
    const result = WGE.bestMove(data.fen, {
      ...(data.options || {}),
      transpositionTable:liveGameTranspositionTable,
      onProgress: progress => self.postMessage({ type: 'progress', ...progress })
    });
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'done', error: error && error.message ? error.message : String(error) });
  }
};
