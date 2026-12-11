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
    .map(item => {
      if (!item) return null;
      const teacher = item.teacher && item.teacher.source === 'Stockfish 19' ? item.teacher : null;
      const category = teacher ? teacher.category : item.category;
      const lossCp = teacher ? teacher.lossCp : item.lossCp;
      const solution = teacher ? teacher.bestMove : item.bestMove;
      const solutionLine = teacher ? teacher.bestPv : item.bestLine;
      const motifs = teacher
        ? (teacher.bestLineMotifs?.length ? teacher.bestLineMotifs : ['positional-refutation'])
        : item.bestLineMotifs;
      if (!['blunder','mistake'].includes(category) || Number(lossCp) < 100 ||
          typeof solution !== 'string' || !Array.isArray(solutionLine) || !solutionLine.length ||
          !Array.isArray(motifs) || !motifs.length) return null;
      return {id:item.id,fen:item.fen,solution,solutionLine:solutionLine.slice(0,12),
        history:Array.isArray(item.history)?item.history.slice(-150):[],motifs:motifs.slice(0,12),
        phase:item.positionPhase,difficulty:category,lossCp,sourceActor:item.actor,
        sourceEngine:teacher?'Stockfish 19':'WGE'};
    })
    .filter(Boolean)
    .slice(-safeLimit);
}
