import { WGE } from './wge.js';

function assert(condition,message) {
  if(!condition)throw new Error('Strategic phase test failed: '+message);
}

const start='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const delayedStart='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 30';
const developed='r2q1rk1/ppp2ppp/2n1pn2/3p4/3P4/2N1PN2/PPP2PPP/R2Q1RK1 w - - 0 8';
const bareKings='8/8/8/8/8/4k3/8/4K3 w - - 0 1';

const opening=WGE.analyzeStrategicPhase(start);
const delayed=WGE.analyzeStrategicPhase(delayedStart);
const middle=WGE.analyzeStrategicPhase(developed);
const endgame=WGE.analyzeStrategicPhase(bareKings);

console.log('Strategic phase samples:',JSON.stringify({opening,delayed,middle,endgame}));

assert(opening.phase==='opening','initial position should be opening');
assert(delayed.phase==='opening','move counters must not force the opening to end');
assert(middle.phase==='middlegame','developed and castled position should leave the opening');
assert(endgame.phase==='endgame','low-material position should be endgame');
assert(Number.isFinite(opening.openingPressure),'opening pressure must be finite');
assert(opening.undevelopedMinors>middle.undevelopedMinors,
  'development completion should reduce undeveloped minor count');

console.log(JSON.stringify({
  passed:true,
  checks:6,
  samples:{opening,delayed,middle,endgame}
},null,2));
