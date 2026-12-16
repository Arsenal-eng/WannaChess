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

const tiers=reviewSearchTiers({depth:5,maxNodes:240000,timeMs:6000});
assert(tiers[0].depth===3&&tiers[0].maxDepth===3&&tiers[0].maxNodes===240000&&tiers[0].timeMs===6000,
  'first review tier targets a useful depth-3 verdict with the supplied budget');
assert(tiers[1].depth===5&&tiers[1].maxDepth===5&&tiers[1].maxNodes===360000&&tiers[1].timeMs===9000,
  'second review tier scales the deeper search budget by 1.5');
const minimumTiers=reviewSearchTiers({depth:2,maxNodes:1000,timeMs:100});
assert(minimumTiers[0].maxNodes===100000&&minimumTiers[0].timeMs===3000,
  'review budgets are clamped to minimum useful values');

console.log(JSON.stringify({passed:true,checks:9,white,black,warning,tiers},null,2));
