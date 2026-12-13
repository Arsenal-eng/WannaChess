import assert from 'node:assert/strict';
import { runTacticalCurriculumExam } from './training-curriculum.js';

function fakeEngine(plan) {
  let params = null;
  let call = 0;
  return {
    setEvaluationParameters(value) { params = value; },
    get params() { return params; },
    bestMove() {
      const current = plan[call++] || { move: 'e2e4', depth: 2, score: 15, nodes: 1000 };
      if (current.throw) throw new Error('simulated search failure');
      return current;
    }
  };
}

const champion = { id: 'champion' };
const candidate = { id: 'candidate' };
const drill = [{ id: 'drill-1', fen: 'test-fen', solution: 'e2e4', motifs: ['fork'] }];

{
  const engine = fakeEngine([
    { move: 'e2e4', depth: 2, score: 20, nodes: 1000 },
    { move: 'd2d4', depth: 2, score: 30, nodes: 1100 },
    { move: 'd2d4', depth: 2, score: 10, nodes: 900 }
  ]);
  const result = runTacticalCurriculumExam(engine, champion, candidate, drill, { timeMs: 100, maxNodes: 5000 });
  assert.equal(result.positions, 1);
  assert.equal(result.completed, 1);
  assert.equal(result.results[0].candidateMove, 'd2d4');
  assert.equal(result.results[0].lossCp, 10);
  assert.deepEqual(engine.params, champion);
}

{
  const engine = fakeEngine([{ move: 'e2e4', depth: 1, score: 0, nodes: 500 }]);
  const result = runTacticalCurriculumExam(engine, champion, candidate, drill);
  assert.equal(result.completed, 0);
  assert.equal(result.inconclusive, 1);
  assert.equal(result.results[0].reason, 'champion-search-below-minimum-depth');
  assert.deepEqual(engine.params, champion);
}

{
  const engine = fakeEngine([
    { move: 'e2e4', depth: 3, score: 20, nodes: 1000 },
    { move: 'd2d4', depth: 2, score: 10, nodes: 900 }
  ]);
  const result = runTacticalCurriculumExam(engine, champion, candidate, drill);
  assert.equal(result.completed, 0);
  assert.equal(result.results[0].reason, 'candidate-search-incomplete');
  assert.deepEqual(engine.params, champion);
}

{
  const engine = fakeEngine([
    { move: 'e2e4', depth: 3, score: 20, nodes: 1000 },
    { move: 'd2d4', depth: 3, score: 10, nodes: 900 },
    { move: null, depth: 2, score: 5, nodes: 800 }
  ]);
  const result = runTacticalCurriculumExam(engine, champion, candidate, drill);
  assert.equal(result.completed, 0);
  assert.equal(result.results[0].reason, 'restricted-search-incomplete');
  assert.deepEqual(engine.params, champion);
}

console.log('Tactical curriculum exam accounting tests passed');
