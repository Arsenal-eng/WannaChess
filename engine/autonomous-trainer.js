import fs from 'node:fs/promises';
import { WGE } from './wge.js';
import { trainingGameSetup } from './training-game-setup.js';
import { createTrainingCandidate, focusParametersForPatterns } from './training-candidate.js';
import { analyzeTacticalLine } from './tactical-training.js';
import { selectAdaptiveCurriculum, runTacticalCurriculumExam } from './training-curriculum.js';
import { addLearningPositions, getLearningBatch, applyLearningReviews, summarizeLearningMemory } from './training-memory.js';
import { StockfishTeacher, classifyTeacherLoss } from './stockfish-teacher.js';
import { summarizeTeacherLibrary } from './teacher-library.js';

const STATE_PATH = new URL('./training/autonomous-state.json', import.meta.url);
const REPORT_PATH = new URL('./training/latest-report.json', import.meta.url);
const PARAMS_PATH = new URL('./wge-trained-params.js', import.meta.url);
const TEACHER_LIBRARY_PATH = new URL('./training/teacher-library.json', import.meta.url);
const GAMES_PER_RUN = 10;
const MAX_PLIES = 100;
const SEARCH = { depth: 3, maxDepth: 3, maxNodes: 35000, timeMs: 350, useBook: false, fastMode: true };
const REVIEW_SEARCH = { depth: 3, maxDepth: 3, maxNodes: 18000, timeMs: 180, useBook: false, fastMode: true };
const LEARNING_REVIEWS_PER_RUN = 24;
const STOCKFISH_REVIEWS_PER_RUN = 24;
const STOCKFISH_DEPTH = 13;

const OPENINGS = [
  ['e2e4','e7e5','g1f3','b8c6'],
  ['d2d4','d7d5','c2c4','e7e6'],
  ['e2e4','c7c5','g1f3','d7d6'],
  ['d2d4','g8f6','c2c4','g7g6'],
  ['e2e4','e7e6','d2d4','d7d5'],
  ['e2e4','c7c6','d2d4','d7d5'],
  ['g1f3','d7d5','g2g3','c7c5'],
  ['c2c4','e7e5','g2g3','g8f6']
];

function scorePct(r){return r.games?100*(r.wins+0.5*r.draws)/r.games:0;}
function blankResult(){return {games:0,wins:0,draws:0,losses:0,score:0};}
function openingFen(index){
  let fen=WGE.startFEN;
  for(const move of OPENINGS[index%OPENINGS.length]){
    const next=WGE.play(fen,move);
    if(!next)throw new Error('Invalid fixed opening move: '+move);
    fen=WGE.toFEN(next);
  }
  return fen;
}
function resultFor(winner,candidateColor){
  if(!winner)return 'draw';
  return winner===candidateColor?'win':'loss';
}
function playGame(gameNo,candidate,champion,candidateId){
  const setup=trainingGameSetup(gameNo,OPENINGS.length);
  const candidateColor=setup.candidateColor;
  let fen=openingFen(setup.openingIndex),plies=0;
  const history=[],positions=[];
  let fallbackMoves=0,repetitionHits=0;
  const finish=(outcome,reason)=>({
    gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,
    outcome,plies,reason,positions,fallbackMoves,repetitionHits
  });
  while(plies<MAX_PLIES){
    const status=WGE.gameStatus(fen,history);
    if(status.terminal)return finish(resultFor(status.winner,candidateColor),status.reason||status.status);
    if(status.claimableDraws.includes('threefold-repetition')||status.claimableDraws.includes('fifty-move-rule'))
      return finish('draw','claimable-draw');
    const side=fen.split(' ')[1];
    const actor=side===candidateColor?'candidate':'champion';
    WGE.setEvaluationParameters(actor==='candidate'?candidate:champion);
    let move=WGE.bestMove(fen,{...SEARCH,history});
    repetitionHits+=move.repetitionHits||0;
    if(!move.move) {
      const legalMoves=WGE.legalMoves(fen);
      if(!legalMoves.length) {
        const terminal=WGE.gameStatus(fen,history);
        if(terminal.terminal)return finish(resultFor(terminal.winner,candidateColor),terminal.reason||terminal.status);
        throw new Error('WGE returned no move in a non-terminal position: '+fen);
      }
      // A search that times out before completing depth 1 is not a draw.
      // Retry a bounded one-ply search; if that also fails, abort the batch.
      move=WGE.bestMove(fen,{depth:1,maxDepth:1,maxNodes:50000,timeMs:1500,useBook:false,fastMode:true,history});
      if(!move.move)throw new Error('WGE search failed to produce a legal move after retry: '+fen);
      fallbackMoves++;
      repetitionHits+=move.repetitionHits||0;
    }
    if(plies===12 || plies===41) positions.push({
      id:candidateId+'-g'+gameNo+'-p'+plies,
      fen,move:move.move,side,actor,candidateId,
      gameNo,ply:plies,history:history.slice(-150),recordedAt:new Date().toISOString()
    });
    history.push(fen);
    const next=WGE.play(fen,move.move);
    if(!next)throw new Error('Engine returned illegal move '+move.move+' in game '+gameNo);
    fen=WGE.toFEN(next);
    plies++;
  }
  return finish('draw','ply-limit');
}

function reviewLearningPositions(memory,champion){
  const batch=getLearningBatch(memory,LEARNING_REVIEWS_PER_RUN);
  const reviews=[];
  WGE.setEvaluationParameters(champion);
  for(const item of batch){
    const best=WGE.bestMove(item.fen,{...REVIEW_SEARCH,history:item.history||[]});
    const played=WGE.bestMove(item.fen,{...REVIEW_SEARCH,history:item.history||[],searchMoves:[item.move]});
    let category='inconclusive',lossCp=null,reviewDepth=Math.min(best.depth||0,played.depth||0);
    const integrityReport=WGE.analyzeDefensiveIntegrity(item.fen,item.side);
    const integrity=item.side==='w'?integrityReport.white:integrityReport.black;
    const motifs=[];
    if(integrity?.kingInCheck)motifs.push('king-in-check');
    if((integrity?.hangingValue||0)>0)motifs.push('hanging-valuable-piece');
    if((integrity?.overloadedValue||0)>0)motifs.push('overloaded-defense');
    if((integrity?.kingZoneAttacks||0)>=4)motifs.push('king-zone-pressure');

    // Record tactical motifs created by the actual played move, not just
    // static vulnerabilities that happen to exist in the root position.
    const tactical=WGE.analyzeTactics(item.fen,item.move);
    const tacticalMotifs=tactical?.motifs;
    if((tacticalMotifs?.fork||[]).length)motifs.push('fork');
    if((tacticalMotifs?.discoveredAttacks||[]).length)motifs.push('discovered-attack');
    if((tacticalMotifs?.pins||[]).length)motifs.push('pin');
    if((tacticalMotifs?.deflections||[]).length)motifs.push('deflection');
    if(tacticalMotifs?.givesCheck)motifs.push('forcing-check');
    if(!motifs.length)motifs.push('no-obvious-tactical-motif');
    const bestLineAnalysis=analyzeTacticalLine(WGE,item.fen,best.pv||[]);
    const playedLineAnalysis=analyzeTacticalLine(WGE,item.fen,played.pv||[]);
    const bestLineMotifs=[...new Set(bestLineAnalysis.flatMap(step=>step.motifs))];
    const playedLineMotifs=[...new Set(playedLineAnalysis.flatMap(step=>step.motifs))];
    const fullmove=Number(item.fen.split(' ')[5])||1;
    const phaseInfo=WGE.endgameInfo(item.fen);
    const positionPhase=phaseInfo.phase<=8?'endgame':fullmove<=10?'opening':'middlegame';
    if(best.move&&played.move===item.move&&best.depth===played.depth&&reviewDepth>=REVIEW_SEARCH.depth&&Number.isFinite(best.score)&&Number.isFinite(played.score)){
      // Both root scores are from the side-to-move perspective and use the same search depth.
      lossCp=Math.max(0,best.score-played.score);
      category=lossCp>=250?'blunder':lossCp>=100?'mistake':lossCp>=50?'inaccuracy':'sound';
    }
    reviews.push({id:item.id,bestMove:best.move,bestLine:bestLineAnalysis.map(step=>step.move),
      playedLine:playedLineAnalysis.map(step=>step.move),bestLineMotifs,playedLineMotifs,
      lossCp,reviewDepth,category,motifs,positionPhase,reviewedAt:new Date().toISOString()});
  }
  return reviews;
}
async function reviewWithStockfish(positions,champion){
  if(!process.env.STOCKFISH_PATH)return {available:false,engineName:null,reviews:[],errors:['STOCKFISH_PATH is not configured']};
  const teacher=new StockfishTeacher({binaryPath:process.env.STOCKFISH_PATH,depth:STOCKFISH_DEPTH,hashMb:128,timeoutMs:45000});
  const reviews=[],errors=[];
  try{
    const started=await teacher.start();
    WGE.setEvaluationParameters(champion);
    for(const item of positions){
      try{
        const result=await teacher.analyzePosition(item.fen,item.move);
        const bestLine=analyzeTacticalLine(WGE,item.fen,result.bestPv);
        const bestLineMotifs=[...new Set(bestLine.flatMap(step=>step.motifs))];
        reviews.push({
          id:item.id,source:'Stockfish 19',bestMove:result.bestMove,
          bestScoreCp:result.bestScoreCp,playedScoreCp:result.playedScoreCp,
          lossCp:result.lossCp,depth:result.depth,bestPv:result.bestPv,
          playedPv:result.playedPv,category:classifyTeacherLoss(result.lossCp),
          bestLineMotifs,reviewedAt:new Date().toISOString()
        });
      }catch(error){
        const message=String(error?.message||error);
        errors.push({id:item.id,error:message});
        reviews.push({id:item.id,source:'Stockfish 19',category:'inconclusive',
          lossCp:null,depth:0,bestLineMotifs:[],error:message,
          reviewedAt:new Date().toISOString()});
      }
    }
    return {available:true,engineName:started.engineName,reviews,errors};
  }catch(error){
    return {available:false,engineName:teacher.engineName||null,reviews:[],
      errors:[{error:String(error?.message||error)}]};
  }finally{teacher.close();}
}

function summarizePairs(games){
  const pairs=new Map();
  for(const game of games){
    const current=pairs.get(game.pairIndex)||{pairIndex:game.pairIndex,openingIndex:game.openingIndex,games:0,wins:0,draws:0,losses:0,points:0};
    current.games++;
    if(game.outcome==='win'){current.wins++;current.points++;}
    else if(game.outcome==='loss')current.losses++;
    else {current.draws++;current.points+=0.5;}
    pairs.set(game.pairIndex,current);
  }
  const complete=[...pairs.values()].filter(pair=>pair.games===2);
  return {
    completedPairs:complete.length,
    candidatePoints:complete.reduce((sum,pair)=>sum+pair.points,0),
    possiblePoints:complete.length*2,
    scorePercent:complete.length?Number((100*complete.reduce((sum,pair)=>sum+pair.points,0)/(complete.length*2)).toFixed(2)):null,
    results:complete
  };
}

function addResult(total,game){
  total.games++;
  if(game.outcome==='win')total.wins++;
  else if(game.outcome==='loss')total.losses++;
  else total.draws++;
  total.score=Number(scorePct(total).toFixed(2));
}
async function readJson(url,fallback){
  try{return JSON.parse(await fs.readFile(url,'utf8'));}catch(error){if(error.code==='ENOENT')return fallback;throw error;}
}
async function writeJson(url,value){
  await fs.mkdir(new URL('.',url),{recursive:true});
  await fs.writeFile(url,JSON.stringify(value,null,2)+'\n');
}
function writeParams(params){
  const body='// Updated only by the autonomous tournament after a candidate passes validation.\n'+
    'export const WGE_TRAINED_PARAMS = Object.freeze('+JSON.stringify(params,null,2)+');\n';
  return fs.writeFile(PARAMS_PATH,body);
}
function decision(result){
  if(result.games<10)return 'continue';
  const pct=scorePct(result);
  if(result.games===10)return pct<45?'reject':'continue';
  if(result.games===30)return pct>=60?'promote':pct<45?'reject':'continue';
  if(result.games>=50)return pct>=60?'promote':'reject';
  return 'continue';
}

async function main(){
  const baseline=WGE.getEvaluationParameters();
  const teacherLibrary=await readJson(TEACHER_LIBRARY_PATH,{schemaVersion:1,updatedAt:null,games:[]});
  const teacherStyleMemory=summarizeTeacherLibrary(teacherLibrary);
  const state=await readJson(STATE_PATH,{
    schemaVersion:1,champion:baseline,candidate:null,completedCandidates:0,
    lastOutcome:'initialized',updatedAt:new Date().toISOString()
  });
  // The committed parameter module is the source of truth for the active Champion.
  state.champion=baseline;
  if(!state.candidate){
    const priorLearning=summarizeLearningMemory(state.learningMemory);
    const focusParameters=focusParametersForPatterns(priorLearning.teacherErrorPatterns?.length?priorLearning.teacherErrorPatterns:priorLearning.topErrorPatterns);
    const proposal=createTrainingCandidate(state.champion,Math.random,focusParameters);
    state.candidate={id:'candidate-'+Date.now(),parameters:proposal.parameters,mutation:proposal.mutation,
      focusParameters,focusPatterns:priorLearning.topErrorPatterns.slice(0,5),
      result:blankResult(),games:[]};
  }
  const candidate=state.candidate;
  const batch=[],newPositions=[];
  for(let n=0;n<GAMES_PER_RUN;n++){
    const gameNo=candidate.result.games+1;
    const game=playGame(gameNo,candidate.parameters,state.champion,candidate.id);
    addResult(candidate.result,game);
    const {positions,...gameSummary}=game;
    candidate.games.push(gameSummary);
    batch.push(gameSummary);
    newPositions.push(...positions);
  }
  state.learningMemory=addLearningPositions(state.learningMemory,newPositions);
  const teacherBatch=getLearningBatch(state.learningMemory,STOCKFISH_REVIEWS_PER_RUN);
  const teacherResult=await reviewWithStockfish(teacherBatch,state.champion);
  const teacherById=new Map(teacherResult.reviews.map(item=>[item.id,item]));
  const learningReviews=reviewLearningPositions(state.learningMemory,state.champion);
  for(const review of learningReviews){
    const teacherReview=teacherById.get(review.id);
    if(teacherReview)review.teacher=teacherReview;
  }
  const learningResult=applyLearningReviews(state.learningMemory,learningReviews);
  state.learningMemory=learningResult.memory;
  const learningSummary=summarizeLearningMemory(state.learningMemory);
  const tacticalCurriculum=selectAdaptiveCurriculum(learningSummary.tacticalDrills,12);
  const tacticalExam=runTacticalCurriculumExam(
    WGE,state.champion,candidate.parameters,tacticalCurriculum,
    {...REVIEW_SEARCH,maxPositions:12}
  );
  const verdict=decision(candidate.result);
  let promoted=false;
  if(verdict==='promote'){
    state.champion={...candidate.parameters};
    await writeParams(state.champion);
    state.completedCandidates++;
    state.lastOutcome='promoted';
    promoted=true;
    state.candidate=null;
  }else if(verdict==='reject'){
    state.completedCandidates++;
    state.lastOutcome='rejected';
    state.candidate=null;
  }else state.lastOutcome='validation-in-progress';
  state.updatedAt=new Date().toISOString();
  await writeJson(STATE_PATH,state);
  const report={
    createdAt:state.updatedAt,engineVersion:WGE.version,
    candidateId:candidate.id,decision:verdict,promoted,
    batch:{games:batch.length,wins:batch.filter(x=>x.outcome==='win').length,
      draws:batch.filter(x=>x.outcome==='draw').length,losses:batch.filter(x=>x.outcome==='loss').length,
      fallbackMoves:batch.reduce((sum,x)=>sum+(x.fallbackMoves||0),0),
      repetitionHits:batch.reduce((sum,x)=>sum+(x.repetitionHits||0),0),
      drawReasons:Object.fromEntries([...batch.filter(x=>x.outcome==='draw')
        .reduce((map,x)=>map.set(x.reason,(map.get(x.reason)||0)+1),new Map())])},
    cumulative:candidate.result,scorePercent:Number(scorePct(candidate.result).toFixed(2)),
    mutation:candidate.mutation||null,mutationFocus:{parameters:candidate.focusParameters||[],
      patterns:candidate.focusPatterns||[]},pairedMatches:summarizePairs(candidate.games),
    teacherStyleMemory,
    learning:{...learningSummary,reviewsThisRun:learningResult.applied,
      teacher:{available:teacherResult.available,engineName:teacherResult.engineName,
        reviewedThisRun:teacherResult.reviews.length,errors:teacherResult.errors},
      tacticalDrillCount:learningSummary.tacticalDrills.length,
      tacticalDrills:learningSummary.tacticalDrills.slice(0,8),reviewBatch:learningReviews,
      adaptiveCurriculum:{selected:tacticalCurriculum.length,positions:tacticalCurriculum},
      candidateTacticalExam:tacticalExam},
    champion:state.champion,candidate:state.candidate?.parameters||null,
    note:'A bounded learning memory samples up to two positions per game. Imported Mittens and Torch PGNs are retained in a separate source-labelled style library; their moves are not copied blindly into WGE or the opening book. The current report summarizes their move motifs and game phases, but style-aware parameter tuning remains disabled until a sufficiently large, independently reviewed corpus exists. WGE reviews up to 24 positions per run against the Champion at equal depth 3, preserving actual game repetition history. When available, official Stockfish 19 independently reviews up to 24 pending positions per run at depth 13, comparing the played move with the unrestricted best move using separate fresh UCI searches. Stockfish reviews are the external reference for teacher-confirmed tactical drills and parameter-focus patterns; the Stockfish FEN review does not include full repetition history. Principal variations are traced for tactical motifs, and an adaptive curriculum selects recurring motifs and underrepresented phases. Candidate tactical exams remain diagnostic and cannot override tournament promotion. Search timeouts retry at depth 1 and never count as draws. Candidates change one evaluation parameter at a time. Paired games use the same opening with colors reversed. A candidate is never promoted after only 10 games: it must pass at least 30 games, or 50 when the result remains borderline.'
  };
  await writeJson(REPORT_PATH,report);
  WGE.setEvaluationParameters(state.champion);
  console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
