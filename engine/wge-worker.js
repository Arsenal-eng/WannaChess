import { WGE } from './wge.js';

// One bounded transposition-table namespace per compatible history and search mode.
// The SharedWorker owns this cache, so separate UI tasks can reuse completed nodes.
const workerTranspositionTables=new Map();
export function sharedSearchTable(options={}) {
  const history=Array.isArray(options.history)?options.history.slice(-150):[];
  const mode=[options.fastMode?'fast':'normal',options.disableNullMove?'no-null':'null',
    options.disableLMR?'no-lmr':'lmr',options.disableStrategicVariety?'fixed-root':'variety'].join(':');
  const key=mode+'|'+history.join(';');
  let table=workerTranspositionTables.get(key);
  if(!table){table=new Map();workerTranspositionTables.set(key,table);
    while(workerTranspositionTables.size>6)workerTranspositionTables.delete(workerTranspositionTables.keys().next().value);
  }else{workerTranspositionTables.delete(key);workerTranspositionTables.set(key,table);}
  return table;
}

// analyzeDefensiveIntegrity returns reports under "white" and "black";
// search/game state uses "w" and "b". Keep this translation in one place so
// move-review diagnostics cannot silently read an undefined property.
export function newlyHangingPieces(beforeReport, afterReport, side) {
  const key=side==='w'?'white':side==='b'?'black':null;
  if(!key)return [];
  const before=(beforeReport && beforeReport[key] && beforeReport[key].vulnerable)||[];
  const after=(afterReport && afterReport[key] && afterReport[key].vulnerable)||[];
  return after.filter(piece=>
    (piece && piece.risk)==='hanging'&&
    !before.some(old=>(old && old.square)===piece.square&&(old && old.risk)==='hanging'));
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
  // Review advances one fully completed depth at a time. The UI terminates
  // the worker when the next half-move arrives; time and node budgets must
  // not silently turn a valid review into N/A.
  const requestedDepth=Math.max(2,Math.min(64,Number(options.depth)||4));
  // Move review is explicitly a full-depth task. The caller cancels this
  // worker when the position becomes stale; hidden wall-clock limits turn
  // valid reviews into permanent "N/A" results on slower devices.
  return [{depth:requestedDepth,maxDepth:requestedDepth,
    maxNodes:Infinity,timeMs:Infinity}];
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
  // Report the pre-search safety audit too; otherwise the UI can sit on "…"
  // while these expensive diagnostics run before the first search node.
  if(typeof options.onProgress==='function')
    options.onProgress({stage:'diagnostics',nodes:0,totalNodes:0,depth:0});
  const cachedDiagnostics=options._cachedDiagnostics;
  let diagnostics;
  if(cachedDiagnostics) {
    diagnostics=cachedDiagnostics;
  } else {
    const defenseBefore=WGE.analyzeDefensiveIntegrity(beforeFen);
    const defenseAfter=WGE.analyzeDefensiveIntegrity(afterFen);
    const sideReportKey=mover==='w'?'white':'black';
    const newlyHanging=newlyHangingPieces(defenseBefore,defenseAfter,mover);
    const defensiveBefore=defenseBefore[sideReportKey];
    const defensiveAfter=defenseAfter[sideReportKey];
    diagnostics={defensiveIntegrity:{before:defensiveBefore,after:defensiveAfter,newlyHanging},
      tacticalAlerts:newlyHanging};
  }
  const newlyHanging=diagnostics.tacticalAlerts||[];
  const provisional=(detail,extra={})=>({kind:'provisional',lossCp:0,...diagnostics,...extra,
    detail:'Предварительно: '+detail+formatTacticalAlerts(newlyHanging)});

  // Match live play's full-depth policy. Both candidates are searched to the
  // requested completed depth; the UI terminates this worker on the next ply.
  const tiers=reviewSearchTiers(options);
  const history=Array.isArray(options.history)?options.history:[];
  let best=null, played=null, tierUsed=1;
  const progressTotals={best:0,played:0},lastProgressNodes={best:0,played:0};
  const reportProgress=(stage,progress={})=>{
    if(typeof options.onProgress!=='function')return;
    const nodes=Number(progress.nodes)||0;
    progressTotals[stage]+=nodes>=lastProgressNodes[stage]?nodes-lastProgressNodes[stage]:nodes;
    lastProgressNodes[stage]=nodes;
    options.onProgress({stage,nodes:progressTotals[stage],
      totalNodes:progressTotals.best+progressTotals.played,depth:Number(progress.depth)||0});
  };

  if(options._completedSearchPair) {
    best=options._completedSearchPair.best;
    played=options._completedSearchPair.played;
  } else {
    // Each candidate gets ONE native iterative-deepening search. WGE.bestMove
    // already searches depth 1..N while retaining its transposition table;
    // restarting analyzeMove at every depth discarded that work.
    const bestByDepth=new Map(),playedByDepth=new Map();
    const emitMatchedDepth=depth=>{
      if(depth<2||!bestByDepth.has(depth)||!playedByDepth.has(depth))return;
      const snapshot=analyzeMove(beforeFen,afterFen,uci,{
        ...options,_cachedDiagnostics:diagnostics,_skipBrilliant:true,
        _completedSearchPair:{best:bestByDepth.get(depth),played:playedByDepth.get(depth)}
      });
      if(typeof options.onDepthVerdict==='function')
        options.onDepthVerdict(snapshot,depth);
    };
    const limits=tiers[0]||{depth:Math.max(2,Number(options.depth)||4),maxDepth:Math.max(2,Number(options.depth)||4),
      maxNodes:Infinity,timeMs:Infinity};
    best=WGE.bestMove(beforeFen,{...limits,transpositionTable:sharedSearchTable({...limits,history,fastMode:false}),useBook:false,fastMode:false,disableStrategicVariety:true,history,
      onProgress:p=>reportProgress('best',p),
      onDepthComplete:snapshot=>{bestByDepth.set(snapshot.depth,snapshot);emitMatchedDepth(snapshot.depth);}
    });
    played=WGE.bestMove(beforeFen,{...limits,transpositionTable:sharedSearchTable({...limits,history,fastMode:false}),useBook:false,fastMode:false,disableStrategicVariety:true,history,searchMoves:[uci],
      onProgress:p=>reportProgress('played',p),
      onDepthComplete:snapshot=>{playedByDepth.set(snapshot.depth,snapshot);emitMatchedDepth(snapshot.depth);}
    });
  }
  if(!best || !played || !best.depth || !played.depth)
    return provisional('поиск не набрал достаточную глубину для надёжной оценки.');

  const depth=Math.min(best.depth,played.depth);
  const searchDiagnostics={bestMove:best.move,playedMove:uci,depth,
    depthBefore:best.depth,depthAfter:played.depth,
    nodesBefore:best.nodes,nodesAfter:played.nodes,analysisTier:tierUsed};
  if(best.depth!==played.depth || depth<2)
    return provisional('поиск не смог сравнить варианты на одинаковой глубине (лучший ход: '+best.depth+', сыгранный ход: '+played.depth+'). Потеря материала не утверждается.',searchDiagnostics);

  // Both scores are now from the mover's perspective at the same root.
  const lossCp=Math.max(0,Math.min(30000,best.score-played.score));
  const isBest=best.move===uci;
  const preliminaryCaptureProof=depth===3&&!isBest&&lossCp>80
    ?directlyPunishedHangingPiece(afterFen,played.pv,newlyHanging):null;
  if(depth<2)
    return provisional('поиск пока не завершил даже два полухода расчёта.',searchDiagnostics);

  const confidence=depth>=7?'высокая':depth>=5?'средняя':'низкая';

  let kind;
  if(isBest) kind='best';
  else if(lossCp<=20) kind='excellent';
  else if(lossCp<=50) kind='good';
  else if(lossCp<=100) kind='inaccuracy';
  else if(lossCp<=250) kind='mistake';
  else kind='blunder';

  let detail='Потеря относительно лучшего найденного хода: '+(lossCp/100).toFixed(2)+' пешки. Лучший вариант WGE: '+best.move+'.';
  if(newlyHanging.length)detail+=' DIS: ход оставляет под легальным ударом новые фигуры: '+newlyHanging.map(piece=>piece.piece.toUpperCase()+' на '+piece.square).join(', ')+'.';
  if(preliminaryCaptureProof)detail+=' Тактическое подтверждение: '+preliminaryCaptureProof.reply+' легально забирает '+preliminaryCaptureProof.piece.toUpperCase()+' на '+preliminaryCaptureProof.square+'.';
  detail+=' Глубина: '+best.depth+'/'+played.depth+'; уверенность: '+confidence+'; узлы: '+best.nodes+'/'+played.nodes+'.';
  if(!options._skipBrilliant && !isBest && lossCp<=15 && depth>=4) {
    const sacrifice=WGE.analyzeSacrifice(beforeFen,uci,
      {depth:4,maxDepth:4,timeMs:Infinity,maxNodes:Infinity,useBook:false,fastMode:false,history});
    if(sacrifice && sacrifice.label==='brilliant-candidate' &&
       sacrifice.materialLossCp>=300 && sacrifice.sacrificeCp>=300 &&
       sacrifice.searchVsBaselineCp>=-20) {
      kind='brilliant';
      detail='Brilliant: реальная жертва не менее лёгкой фигуры, лучший ответ соперника принимает её, а поиск подтверждает компенсацию. Лучший вариант WGE: '+best.move+'.';
    }
  }
  return {kind,lossCp,confidence,...diagnostics,...searchDiagnostics,detail};
}

export function handleWGEMessage(data,postMessage=message=>self.postMessage(message),isCancelled=()=>false) {
  try {
    if(data.kind==='positionEvaluation') {
      const fen=data.fen;
      const sideToMove=fen.split(' ')[1]==='b'?'b':'w';
      let depth=Math.max(3,Number(data.depth)||3);
      const evaluateNextDepth=()=>{
        if(isCancelled())return;
        const result=WGE.bestMove(fen,{
          depth,maxDepth:depth,maxNodes:Infinity,timeMs:Infinity,
          transpositionTable:sharedSearchTable({history:data.history,fastMode:false}),history:data.history||[],useBook:false,fastMode:false
        });
        const blackAdvantage=sideToMove==='b'?result.score:-result.score;
        postMessage({type:'positionEvaluation',result:{
          blackAdvantage,depth:result.depth,move:result.move,nodes:result.nodes
        }});
        depth++;
        if(!isCancelled())setTimeout(evaluateNextDepth,0);
      };
      evaluateNextDepth();
      return;
    }
    if(data.kind==='analyzeMove') {
      const options=data.options||{};
      const targetDepth=Math.max(2,Math.min(64,Number(options.depth)||5));
      const result=analyzeMove(data.beforeFen,data.afterFen,data.uci,{
        ...options,depth:targetDepth,maxDepth:targetDepth,
        onProgress:progress=>postMessage({type:'analysisProgress',...progress}),
        onDepthVerdict:(snapshot,depth)=>{
          const result={...snapshot,
            detail:'Предварительный вердикт на глубине '+depth+': '+snapshot.detail,
            confidence:'предварительная'};
          postMessage({type:'analysis',result,depth,intermediate:true});
        }
      });
      postMessage({type:'analysis',result,depth:result.depth||targetDepth,intermediate:false});
      return;
    }
    if(data.kind==='analyzeGame') {
      const moves=Array.isArray(data.moves)?data.moves:[];
      const options=data.options||{};
      let targetDepth=Math.max(2,Math.min(64,Number(options.depth)||4));
      let round=0;
      const yieldToWorker=()=>new Promise(resolve=>setTimeout(resolve,0));
      const reviewForever=async()=>{
        while(!isCancelled()) {
          round++;
          for(let index=0;index<moves.length&&!isCancelled();index++) {
            const move=moves[index];
            try {
              const moveHistory=moves.slice(0,index).map(previous=>previous.beforeFen);
              const result=analyzeMove(move.beforeFen,move.afterFen,move.uci,
                {...options,history:moveHistory,depth:targetDepth,timeMs:1300,
                  onProgress:progress=>postMessage({type:'analysisProgress',index,round,targetDepth,...progress})});
              postMessage({type:'analysis',index,round,targetDepth,result});
            } catch(error) {
              postMessage({type:'analysis',index,round,targetDepth,result:{
                kind:'provisional',detail:'Ошибка анализа: '+((error && error.message)||String(error))
              }});
            }
            await yieldToWorker();
          }
          if(isCancelled())return;
          targetDepth=Math.min(64,targetDepth+1);
        }
      };
      reviewForever();
      return;
    }
    const baseOptions=data.options||{};
    const result = WGE.bestMove(data.fen, {
      ...baseOptions,
      transpositionTable:sharedSearchTable(baseOptions),
      onProgress: progress => postMessage({ type: 'progress', ...progress })
    });
    postMessage({ type: 'done', result });
  } catch (error) {
    postMessage({ type: 'done', error: error && error.message ? error.message : String(error) });
  }
}

if(typeof self!=='undefined' && typeof document==='undefined')
  self.onmessage=event=>handleWGEMessage(event.data||{});
