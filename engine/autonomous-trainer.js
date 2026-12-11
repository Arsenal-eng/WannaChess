import fs from 'node:fs/promises';
import { WGE } from './wge.js';
import { trainingGameSetup } from './training-game-setup.js';
import { createTrainingCandidate } from './training-candidate.js';

const STATE_PATH = new URL('./training/autonomous-state.json', import.meta.url);
const REPORT_PATH = new URL('./training/latest-report.json', import.meta.url);
const PARAMS_PATH = new URL('./wge-trained-params.js', import.meta.url);
const GAMES_PER_RUN = 10;
const MAX_PLIES = 100;
const SEARCH = { depth: 3, maxDepth: 3, maxNodes: 35000, timeMs: 350, useBook: false, fastMode: true };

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
  const history=[];
  while(plies<MAX_PLIES){
    const status=WGE.gameStatus(fen,history);
    if(status.terminal){
      const outcome=resultFor(status.winner,candidateColor);
      return {gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,outcome,plies,reason:status.reason||status.status};
    }
    if(status.claimableDraws.includes('threefold-repetition')||status.claimableDraws.includes('fifty-move-rule'))
      return {gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,outcome:'draw',plies,reason:'claimable-draw'};
    const side=fen.split(' ')[1];
    WGE.setEvaluationParameters(side===candidateColor?candidate:champion);
    const move=WGE.bestMove(fen,SEARCH);
    if(!move.move)return {gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,outcome:'draw',plies,reason:'no-legal-move'};
    history.push(fen);
    const next=WGE.play(fen,move.move);
    if(!next)throw new Error('Engine returned illegal move '+move.move+' in game '+gameNo);
    fen=WGE.toFEN(next);
    plies++;
  }
  return {gameNo,candidateColor,openingIndex:setup.openingIndex,pairIndex:setup.pairIndex,outcome:'draw',plies,reason:'ply-limit'};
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
  const batch=[];
  for(let n=0;n<GAMES_PER_RUN;n++){
    const gameNo=candidate.result.games+1;
    const game=playGame(gameNo,candidate.parameters,state.champion);
    addResult(candidate.result,game);
    candidate.games.push(game);
    batch.push(game);
  }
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
    cumulative:candidate.result,scorePercent:Number(scorePct(candidate.result).toFixed(2)),\n    mutation:candidate.mutation||null,pairedMatches:summarizePairs(candidate.games),
    champion:state.champion,candidate:state.candidate?.parameters||null,
    note:'Candidates change one evaluation parameter at a time. Paired games use the same opening with colors reversed. A candidate is never promoted after only 10 games: it must pass at least 30 games, or 50 when the result remains borderline.'
  };
  await writeJson(REPORT_PATH,report);
  WGE.setEvaluationParameters(state.champion);
  console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
