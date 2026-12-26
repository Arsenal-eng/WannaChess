import { newlyHangingPieces, formatTacticalAlerts, reviewSearchTiers, sharedSearchTable } from './wge-worker.js';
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
assert(tiers.length===1&&tiers[0].depth===5&&tiers[0].maxDepth===5,
  'move review runs one exact requested depth instead of mismatched shallow/deep tiers');
assert(tiers[0].maxNodes===Infinity&&tiers[0].timeMs===Infinity,
  'caller budgets cannot impose hidden node or wall-clock cutoffs');

const deeper=reviewSearchTiers({depth:24,maxNodes:3000000,timeMs:50000});
assert(deeper.length===1&&deeper[0].depth===24&&deeper[0].maxDepth===24,
  'move review accepts depths beyond the former depth-20 ceiling');
assert(deeper[0].maxNodes===Infinity&&deeper[0].timeMs===Infinity,
  'deep move review remains free of artificial node and time limits');

console.log(JSON.stringify({passed:true,checks:10,white,black,warning,tiers,deeper},null,2));


// Exercise the real search path: a second compatible search must hit entries
// produced by the first search through the worker-owned shared table.
const actualSharedTable=sharedSearchTable({history:[],fastMode:false});
const sharedFen='r1bqkbnr/pppp1ppp/2n5/2b1p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 4 3';
const firstSharedSearch=WGE.bestMove(sharedFen,{
  depth:3,maxDepth:3,maxNodes:120000,timeMs:4000,useBook:false,
  transpositionTable:actualSharedTable
});
const secondSharedSearch=WGE.bestMove(sharedFen,{
  depth:3,maxDepth:3,maxNodes:120000,timeMs:4000,useBook:false,
  searchMoves:[firstSharedSearch.move],transpositionTable:actualSharedTable
});
assert(actualSharedTable.size>0,'shared worker search stores reusable transposition entries');
assert(firstSharedSearch.move&&secondSharedSearch.move===firstSharedSearch.move,
  'a restricted follow-up search preserves the selected legal move');
assert(secondSharedSearch.ttHits>0,
  'a second search really reuses transpositions from the shared table');

// Shared-worker searches with the same repetition history reuse one TT;
// unrelated histories and fast/normal modes remain isolated.
const sharedTableA=sharedSearchTable({history:['fen-a','fen-b'],fastMode:false});
sharedTableA.set('shared-worker-test',{depth:4,score:23,flag:'exact'});
assert(sharedSearchTable({history:['fen-a','fen-b'],fastMode:false}).get('shared-worker-test')?.score===23,
  'same history and mode reuse the same transposition table');
assert(sharedSearchTable({history:['fen-a','fen-c'],fastMode:false})!==sharedTableA,
  'different repetition histories use separate tables');
assert(sharedSearchTable({history:['fen-a','fen-b'],fastMode:true})!==sharedTableA,
  'fast and normal searches use separate tables');
assert(sharedSearchTable({history:['fen-a','fen-b'],fastMode:false,disableLMR:true})!==sharedTableA,
  'searches with different pruning settings use separate tables');
