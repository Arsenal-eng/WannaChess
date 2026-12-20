import { newlyHangingPieces, formatTacticalAlerts, reviewSearchTiers } from './wge-worker.js';
import { WGE } from './wge.js';

function assert(condition,message){
  if(!condition)throw new Error('FAIL: '+message);
}

const before={
  white:{vulnerable:[{square:'d4',piece:'q',risk:'hanging'}]},
  black:{vulnerable:[{square:'e5',piece:'r',risk:'pressured'}]}
};
const after={
  white:{vulnerable:[
    {square:'d4',piece:'q',risk:'hanging'},
    {square:'a1',piece:'r',risk:'hanging'},
    {square:'c3',piece:'n',risk:'pressured'}
  ]},
  black:{vulnerable:[
    {square:'e5',piece:'r',risk:'pressured'},
    {square:'h8',piece:'q',risk:'hanging'}
  ]}
};

const white=newlyHangingPieces(before,after,'w');
const black=newlyHangingPieces(before,after,'b');
assert(white.length===1&&white[0].square==='a1',
  'white side key w maps to report.white and detects only newly hanging pieces');
assert(black.length===1&&black[0].square==='h8',
  'black side key b maps to report.black and detects only newly hanging pieces');
assert(newlyHangingPieces(before,after,'x').length===0,
  'unknown side returns an empty result rather than reading an undefined report');
assert(newlyHangingPieces({},after,'w').length===2,
  'missing before report treats all currently hanging pieces as newly exposed');

const warning=formatTacticalAlerts(white);
assert(warning.includes('R на a1')&&warning.includes('Тактическое предупреждение'),
  'tactical warning text survives independently of the search verdict');
assert(formatTacticalAlerts([])==='',
  'no tactical warning is emitted when no newly hanging pieces exist');

const tiers=reviewSearchTiers({depth:5,maxNodes:160000,timeMs:2800});
assert(tiers[0].depth===4&&tiers[0].maxNodes===160000&&tiers[0].timeMs===2800,
  'first review tier respects the exact caller-supplied budget');
assert(tiers[1].depth===5&&tiers[1].maxNodes===240000&&tiers[1].timeMs===4200,
  'second review tier scales the caller-supplied budget by 1.5');

const deeper=reviewSearchTiers({depth:14,maxNodes:900000,timeMs:20000});
assert(deeper[1].depth===14,'review tiers accept progressively deeper searches');
assert(deeper[0].maxNodes===500000&&deeper[1].maxNodes===750000,
  'deep review passes cap node budgets to protect browser responsiveness');
assert(deeper[0].timeMs===10000&&deeper[1].timeMs===15000,
  'deep review passes cap per-search time');


const pinnedExchangeFen='5k2/8/5n2/3p4/8/8/8/K2R1R2 w - - 0 1';
const pinnedExchange=WGE.analyzeTacticalOrder(pinnedExchangeFen,'d1d5');
assert(!!pinnedExchange&&pinnedExchange.exchangeSee>=90,
  'SEE must not count the absolutely pinned knight on f6 as a legal recapturer of the rook on d5');

const queenTempoFen='rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const earlyQueen=WGE.analyzeOpeningQueenTempo(queenTempoFen,'d1h5',[]);
const repeatedQueen=WGE.analyzeOpeningQueenTempo(queenTempoFen,'d1h5',[
  {color:'w',piece:'q',move:'d1d2'}
]);
assert(!!earlyQueen&&earlyQueen.penalty>0&&earlyQueen.undevelopedMinors>=3,
  'early queen sortie is penalized while most minor pieces remain undeveloped');
assert(!!repeatedQueen&&repeatedQueen.penalty>earlyQueen.penalty,
  'repeated queen movement pays an additional development-tempo cost');

// A white queen on e2 protects the white pawn on e4 from the black knight f6.
// The knight may geometrically capture the pawn, but Qxe4 wins the knight;
// the legal exchange evaluator must therefore report no profitable capture.
const queenProtectedPawnFen='k7/8/5n2/8/4P3/8/4Q3/K7 b - - 0 1';
const queenProtectedPawnSafety=WGE.analyzeTacticalSafety(queenProtectedPawnFen,'w').w;
const protectedPawn=queenProtectedPawnSafety.vulnerable.find(item=>item.square==='e4');
assert(!!protectedPawn,'tactical safety profile includes attacked pawns');
assert(protectedPawn.defenders.some(item=>item.square==='e2'&&item.piece==='q'),
  'queen is retained as a legal defender of the pawn');
assert(protectedPawn.captureGain===0&&protectedPawn.risk===0,
  'a pawn protected by a queen is not scored as a profitable capture');
const pawnStatus=WGE.analyzeTacticalStatus(queenProtectedPawnFen).pressured.find(item=>item.square==='e4');
assert(!!pawnStatus&&pawnStatus.defenders.some(item=>item.piece==='q'),
  'tactical status reports pawn attacks and queen defence');

// Fast mode must still detect a newly exposed minor piece. A black c6-pawn
// can take the bishop after Bc4-b5, and there is no profitable recapture.
const fastSacrificeFen='k7/8/2p5/8/2B5/8/8/7K w - - 0 1';
const fastSacrificeAudit=WGE.bestMove(fastSacrificeFen,{
  depth:1,maxDepth:1,timeMs:2000,maxNodes:10000,useBook:false,
  fastMode:true,searchMoves:['c4b5']
});
const fastSacrificeRisk=fastSacrificeAudit.rootQuickSafetyDiagnostics
  .find(item=>item.move==='c4b5');
assert(!!fastSacrificeRisk&&fastSacrificeRisk.newlyExposedAfterMove
  .some(item=>item.square==='b5'&&item.piece==='b'&&item.captureGain>=300),
  'fast mode detects a bishop newly exposed to a pawn capture');

console.log(JSON.stringify({passed:true,checks:19,white,black,warning,tiers,deeper,
  pinnedExchange,earlyQueen,repeatedQueen,queenProtectedPawnSafety,pawnStatus,
  fastSacrificeAudit},null,2));
