// One-factor-at-a-time candidate generation for WGE autonomous training.
export const TRAINABLE_PARAMETER_KEYS = Object.freeze([
  'middlegamePlan',
  'pawnStructure',
  'minorActivity',
  'tacticalSafety',
  'kingShelter'
]);

function clamp(value, min=0.65, max=1.35) {
  return Math.max(min, Math.min(max, value));
}

export function focusParametersForPatterns(patterns) {
  const mapping = {
    'hanging-valuable-piece':'tacticalSafety',
    'overloaded-defense':'tacticalSafety',
    'fork':'tacticalSafety',
    'discovered-attack':'tacticalSafety',
    'pin':'tacticalSafety',
    'deflection':'tacticalSafety',
    'king-zone-pressure':'kingShelter',
    'king-in-check':'kingShelter',
    'forcing-check':'kingShelter',
    'doubled-pawn':'pawnStructure',
    'isolated-pawn':'pawnStructure',
    'pawn-island':'pawnStructure',
    'outpost-missed':'minorActivity',
    'inactive-minor':'minorActivity',
    'weak-square':'middlegamePlan',
    'open-file':'middlegamePlan',
    'space-control':'middlegamePlan',
    'center-control':'middlegamePlan',
    'positional-refutation':'middlegamePlan'
  };
  const scores = new Map();
  for (const item of Array.isArray(patterns) ? patterns : []) {
    const key = mapping[item?.motif];
    if (key) scores.set(key,(scores.get(key)||0)+(Number(item.count)||1));
  }
  return [...scores.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
    .slice(0,2).map(([key])=>key);
}

export function createTrainingCandidate(base, random=Math.random, focusKeys=[]) {
  if (!base || typeof base !== 'object') throw new TypeError('base parameters are required');
  if (typeof random !== 'function') throw new TypeError('random must be a function');
  const allowed=[...new Set((Array.isArray(focusKeys)?focusKeys:[])
    .filter(key=>TRAINABLE_PARAMETER_KEYS.includes(key)))];
  const choices=allowed.length?allowed:TRAINABLE_PARAMETER_KEYS;
  const keyIndex=Math.min(choices.length-1,Math.floor(random()*choices.length));
  const parameter=choices[keyIndex];
  const direction=random()<0.5?-1:1;
  const magnitude=0.035+random()*0.085;
  const from=Number.isFinite(Number(base[parameter]))?Number(base[parameter]):1;
  let to=Number(clamp(from+direction*magnitude).toFixed(4));
  // Avoid wasting a candidate when a parameter is already at its selected boundary.
  if (to===from) to=Number(clamp(from-direction*magnitude).toFixed(4));
  const parameters={...base,[parameter]:to};
  return {
    parameters,
    mutation:{
      parameter,
      from:Number(from.toFixed(4)),
      to,
      delta:Number((to-from).toFixed(4))
    }
  };
}
