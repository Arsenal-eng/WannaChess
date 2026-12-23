import { newlyHangingPieces, formatTacticalAlerts, reviewSearchTiers } from './wge-worker.js';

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
console.log('reviewSearchTiers diagnostic',tiers.map(tier=>({depth:tier.depth,maxNodes:String(tier.maxNodes),timeMs:String(tier.timeMs)})));
assert(tiers.length===1&&tiers[0].depth===5&&tiers[0].maxDepth===5,
  'move review runs one exact requested depth instead of mismatched shallow/deep tiers');
assert(Object.is(tiers[0].maxNodes,Number.POSITIVE_INFINITY)&&Object.is(tiers[0].timeMs,Number.POSITIVE_INFINITY),
  'caller budgets cannot impose hidden node or wall-clock cutoffs');

const deeper=reviewSearchTiers({depth:24,maxNodes:3000000,timeMs:50000});
assert(deeper.length===1&&deeper[0].depth===24&&deeper[0].maxDepth===24,
  'move review accepts depths beyond the former depth-20 ceiling');
assert(Object.is(deeper[0].maxNodes,Number.POSITIVE_INFINITY)&&Object.is(deeper[0].timeMs,Number.POSITIVE_INFINITY),
  'deep move review remains free of artificial node and time limits');

console.log(JSON.stringify({passed:true,checks:10,white,black,warning,tiers,deeper},null,2));
