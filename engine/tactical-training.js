// Tactical line tracing and drill extraction for autonomous WGE learning.
// This records motifs along a searched principal variation; it does not claim
// that a motif is forced or winning without deeper verification.
export function analyzeTacticalLine(engine, fen, line) {
  let currentFen = fen;
  const steps = [];
  for (const move of (Array.isArray(line) ? line : []).slice(0, 12)) {
    const analysis = engine.analyzeTactics(currentFen, move);
    if (!analysis) break;
    const motifs = [];
    const report = analysis.motifs || {};
    if ((report.fork || []).length) motifs.push('fork');
    if ((report.discoveredAttacks || []).length) motifs.push('discovered-attack');
    if ((report.pins || []).length) motifs.push('pin');
    if ((report.deflections || []).length) motifs.push('deflection');
    if (report.givesCheck) motifs.push('forcing-check');
    steps.push({move, motifs});
    const next = engine.play(currentFen, move);
    if (!next) break;
    currentFen = engine.toFEN(next);
  }
  return steps;
}

export function buildTacticalDrills(reviewed, limit = 200) {
  const safeLimit = Math.max(0, Math.min(500, Math.floor(limit)));
  if (!safeLimit) return [];
  return (Array.isArray(reviewed) ? reviewed : [])
    .filter(item => item && ['blunder','mistake'].includes(item.category) &&
      Number(item.lossCp) >= 100 && typeof item.bestMove === 'string' &&
      Array.isArray(item.bestLine) && item.bestLine.length > 0 &&
      Array.isArray(item.bestLineMotifs) && item.bestLineMotifs.length > 0)
    .slice(-safeLimit)
    .map(item => ({id:item.id,fen:item.fen,solution:item.bestMove,
      solutionLine:item.bestLine.slice(0,12),history:Array.isArray(item.history)?item.history.slice(-150):[],
      motifs:item.bestLineMotifs.slice(0,12),
      phase:item.positionPhase,difficulty:item.category,lossCp:item.lossCp,
      sourceActor:item.actor}));
}
