import fs from 'node:fs/promises';
import { WGE } from './wge.js';
import { trainingGameSetup } from './training-game-setup.js';
import { createTrainingCandidate } from './training-candidate.js';
import { addLearningPositions, getLearningBatch, applyLearningReviews, summarizeLearningMemory } from './training-memory.js';

const STATE_PATH = new URL('./training/autonomous-state.json', import.meta.url);
const REPORT_PATH = new URL('./training/latest-report.json', import.meta.url);
const PARAMS_PATH = new URL('./wge-trained-params.js', import.meta.url);
const GAMES_PER_RUN = 10;
const MAX_PLIES = 100;
const SEARCH = { depth: 3, maxDepth: 3, maxNodes: 35000, timeMs: 350, useBook: false, fastMode: true };
const REVIEW_SEARCH = { depth: 3, maxDepth: 3, maxNodes: 18000, timeMs: 180, useBook: false, fastMode: true };
const LEARNING_REVIEWS_PER_RUN = 6;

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
function playGame(gameNo,candidate,champion){
  const setup=trainingGameSetup(gameNo,OPENINGS.length);
  const candidateColor=setup.candidateColor;
  let fen=openingFen(setup.openingIndex),plies=0;
  const history=[],positions=[];
  const finish=(outcome,reason)=>({
    gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,
    outcome,plies,reason,positions
  });
  while(plies<MAX_PLIES){
    const status=WGE.gameStatus(fen,history);
    if(status.terminal)return finish(resultFor(status.winner,candidateColor),status.reason||status.status);
    if(status.claimableDraws.includes('threefold-repetition')||status.claimableDraws.includes('fifty-move-rule'))
      return finish('draw','claimable-draw');
    const side=fen.split(' ')[1];
    const actor=side===candidateColor?'candidate':'champion';
    WGE.setEvaluationParameters(actor==='candidate'?candidate:champion);
    const move=WGE.bestMove(fen,SEARCH);
    if(!move.move)return finish('draw','no-legal-move');
    positions.push({
      id:candidate.id+'-g'+gameNo+'-p'+plies,
      fen,move:move.move,side,actor,candidateId:candidate.id,
      gameNo,ply:plies,recordedAt:new Date().toISOString()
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
    const best=WGE.bestMove(item.fen,REVIEW_SEARCH);
    const played=WGE.bestMove(item.fen,{...REVIEW_SEARCH,searchMoves:[item.move]});
    let category='inconclusive',lossCp=null,reviewDepth=Math.min(best.depth||0,played.depth||0);
    if(best.move&&played.move&&reviewDepth>=2&&Number.isFinite(best.score)&&Number.isFinite(played.score)){
      lossCp=Math.max(0,best.score-played.score);
      category=lossCp>=250?'blunder':lossCp>=100?'mistake':lossCp>=50?'inaccuracy':'sound';
    }
    reviews.push({id:item.id,bestMove:best.move,lossCp,reviewDepth,category,reviewedAt:new Date().toISOString()});
  }
  return reviews;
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
  const state=await readJson(STATE_PATH,{
    schemaVersion:1,champion:baseline,candidate:null,completedCandidates:0,
    lastOutcome:'initialized',updatedAt:new Date().toISOString()
  });
  // The committed parameter module is the source of truth for the active Champion.
  state.champion=baseline;
  if(!state.candidate){
    const proposal=createTrainingCandidate(state.champion);
    state.candidate={id:'candidate-'+Date.now(),parameters:proposal.parameters,mutation:proposal.mutation,result:blankResult(),games:[]};
  }
  const candidate=state.candidate;
  const batch=[],newPositions=[];
  for(let n=0;n<GAMES_PER_RUN;n++){
    const gameNo=candidate.result.games+1;
    const game=playGame(gameNo,candidate.parameters,state.champion);
    addResult(candidate.result,game);
    const {positions,...gameSummary}=game;
    candidate.games.push(gameSummary);
    batch.push(gameSummary);
    newPositions.push(...positions);
  }
  state.learningMemory=addLearningPositions(state.learningMemory,newPositions);
  const learningReviews=reviewLearningPositions(state.learningMemory,state.champion);
  const learningResult=applyLearningReviews(state.learningMemory,learningReviews);
  state.learningMemory=learningResult.memory;
  const learningSummary=summarizeLearningMemory(state.learningMemory);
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
      draws:batch.filter(x=>x.outcome==='draw').length,losses:batch.filter(x=>x.outcome==='loss').length},
    cumulative:candidate.result,scorePercent:Number(scorePct(candidate.result).toFixed(2)),
    mutation:candidate.mutation||null,pairedMatches:summarizePairs(candidate.games),
    learning:{...learningSummary,reviewsThisRun:learningResult.applied,reviewBatch:learningReviews},
    champion:state.champion,candidate:state.candidate?.parameters||null,
    note:'A bounded learning memory records played positions and reviews up to six per run against the current Champion at depth 3. This creates a prioritized error dataset but does not automatically alter evaluation parameters. Candidates change one evaluation parameter at a time. Paired games use the same opening with colors reversed. A candidate is never promoted after only 10 games: it must pass at least 30 games, or 50 when the result remains borderline.'
  };
  await writeJson(REPORT_PATH,report);
  WGE.setEvaluationParameters(state.champion);
  console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
