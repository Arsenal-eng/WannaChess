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

export function createTrainingCandidate(base, random=Math.random) {
  if (!base || typeof base !== 'object') throw new TypeError('base parameters are required');
  if (typeof random !== 'function') throw new TypeError('random must be a function');
  const keyIndex=Math.min(TRAINABLE_PARAMETER_KEYS.length-1,Math.floor(random()*TRAINABLE_PARAMETER_KEYS.length));
  const parameter=TRAINABLE_PARAMETER_KEYS[keyIndex];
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
