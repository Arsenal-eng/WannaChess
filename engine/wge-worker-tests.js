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
assert(tiers.length===1&&tiers[0].depth===5&&tiers[0].maxDepth===5,
  'move review runs one exact requested depth instead of mismatched shallow/deep tiers');
assert(tiers[0].maxNodes===Infinity&&tiers[0].timeMs===Infinity,
  'caller budgets cannot impose hidden node or wall-clock cutoffs');

const deeper=reviewSearchTiers({depth:24,maxNodes:3000000,timeMs:50000});
assert(deeper.length===1&&deeper[0].depth===24&&deeper[0].maxDepth===24,
  'move review accepts depths beyond the former depth-20 ceiling');
assert(deeper[0].maxNodes===Infinity&&deeper[0].timeMs===Infinity,
  'deep move review remains free of artificial node and time limits');

// Two compatible searches should share transpositions. The second search is
// restricted to the already-selected move, as in move review's played-move pass.
const sharedTable=new Map();
const sharedFen='r1bqkbnr/pppp1ppp/2n5/2b1p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 4 3';
const firstSearch=WGE.bestMove(sharedFen,{
  depth:3,maxDepth:3,maxNodes:120000,timeMs:4000,useBook:false,
  transpositionTable:sharedTable
});
const secondSearch=WGE.bestMove(sharedFen,{
  depth:3,maxDepth:3,maxNodes:120000,timeMs:4000,useBook:false,
  searchMoves:[firstSearch.move],transpositionTable:sharedTable
});
assert(sharedTable.size>0,'search writes reusable entries into the caller-provided transposition table');
assert(firstSearch.move&&secondSearch.move===firstSearch.move,
  'a restricted follow-up search preserves the selected legal move');
assert(secondSearch.ttHits>0,
  'the follow-up search actually reuses cached transpositions from the first search');

console.log(JSON.stringify({passed:true,checks:13,white,black,warning,tiers,deeper,
  sharedSearch:{firstMove:firstSearch.move,firstNodes:firstSearch.nodes,
    secondNodes:secondSearch.nodes,ttEntries:sharedTable.size,secondTtHits:secondSearch.ttHits}},null,2));
