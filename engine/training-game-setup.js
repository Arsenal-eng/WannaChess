// Paired candidate-vs-Champion games: same opening, opposite candidate colors.
// A 200-ply adjudication cap gives endgames substantially more time to resolve.
export const TRAINING_MAX_PLIES = 200;
export function trainingGameSetup(gameNo, openingCount) {
  if (!Number.isInteger(gameNo) || gameNo < 1) {
    throw new RangeError('gameNo must be a positive integer');
  }
  if (!Number.isInteger(openingCount) || openingCount < 1) {
    throw new RangeError('openingCount must be a positive integer');
  }
  const pairIndex = Math.floor((gameNo - 1) / 2);
  return {
    pairIndex,
    openingIndex: pairIndex % openingCount,
    candidateColor: gameNo % 2 === 1 ? 'w' : 'b'
  };
}

// Training self-play may auto-claim an available draw to avoid generating
// positions beyond a rule-defined draw. This mirrors the engine's FIDE status API.
export function trainingGameTerminalStatus(engine, fen, history = []) {
  const status = engine.gameStatus(fen, history);
  if (status.terminal) return status.reason || status.status;
  if (status.claimableDraws?.length) return 'claimed-' + status.claimableDraws[0];
  return null;
}


// Keep the four spread-out checkpoints, but also capture the first genuine
// endgame reached later in a long game. Phase checks are sampled every eight
// plies to avoid running endgame analysis on every training move.
export function shouldSampleTrainingPosition(plies, fen, engine, endgameSampled=false) {
  const checkpoint=[8,24,40,56].includes(plies);
  const phaseCheck=!endgameSampled&&plies>=56&&plies%8===0;
  if(!checkpoint&&!phaseCheck)return {sample:false,phase:null,endgameSampled};
  const info=engine.endgameInfo(fen);
  const fullmove=Number(String(fen).split(' ')[5])||1;
  const phase=info.phase<=8?'endgame':fullmove<=10?'opening':'middlegame';
  const sample=checkpoint||(phaseCheck&&phase==='endgame');
  return {sample,phase,endgameSampled:endgameSampled||(phaseCheck&&phase==='endgame')};
}
