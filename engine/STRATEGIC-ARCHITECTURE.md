# OSP / SGE architecture foundation

## Opening Strategy Profile (OSP)

Opening recognition combines three evidence sources:

1. Legal move history reconstructed from consecutive FEN positions.
2. ECO and named-line metadata from the CC0 Lichess opening catalogue.
3. The current position's dynamically detected phase.

Recognized, sufficiently confident families are passed into SGE during the opening phase. Family-aware plans cover the Queen’s Gambit, King’s Gambit, Italian Game, Sicilian, King’s Indian, and Scandinavian structures. These plans influence goal selection, bounded root move ordering, and the small goal-conditioned evaluation layer; they never override tactical search.

The recognizer returns an explicit record through `WGE.analyzeOpeningRecognition(fen, history)`:
- `eco`, `family`, and `name`;
- `matchedPlies` and a bounded confidence estimate;
- `source`, `positionPhase`, and `positionConsistent`;
- a small list of ambiguous catalogue alternatives.

A short observed prefix must not be assigned a more specific ECO variation than the moves justify. When multiple catalogue lines share the observed prefix, the least-specific matching line is preferred.

## Strategic Goal Engine (SGE)

`engine/strategic-goals.js` is a pure module. It does not inspect or mutate board state. WGE supplies phase-specific signals, while SGE:
- generates candidate goals for opening, middlegame, and endgame;
- assigns priority, confidence, progress, evidence, and dependencies;
- reconciles candidates with caller-owned per-game goal memory, allowing progress to rise or fall with the actual board;
- records creation, progress changes, completion, reopening, dormancy, reactivation, cancellation, and expiry in a bounded journal;
- preserves completed goals for a short retention window without treating them as active plans;
- records soft goal dependencies as planning hints, never as hard move gates;
- marks temporarily missing goals dormant and expires them after a grace period;
- creates an immutable search-context snapshot with one primary and up to three secondary goals.
- elevates check evasions and legally exposed high-value pieces to P0 emergency goals before strategic plans;

The WGE API is `WGE.analyzeStrategicGoals(fen, color, previousGoals, updateIndex, previousJournal)`. The returned `goals` can be passed back as `options.strategicGoals`, and the bounded lifecycle `journal` as `options.strategicGoalJournal`, on a later `bestMove` call. The journal records creation, progress changes, completion, dormancy, reactivation, cancellation, and expiry; aggregate counters are returned as `strategicGoalStatistics`. Callers should retain both memory and journal for one game and discard them when a new game begins. The live chess sidebar renders the current phase, recognized opening family, primary and secondary goals, progress, P0 status, and bounded journal statistics.

## Search integration boundary

At the root, `bestMove` creates immutable goal snapshots for both sides. During search:

- Leaf evaluation applies a small, bounded progress delta against the root snapshot. It reuses phase/evaluation profiles already calculated by WGE.
- Root move ordering may add a small, bounded preference when a move directly supports one of the active goals.
- The same snapshots are used throughout the search; hypothetical branches never regenerate or mutate real goal memory.

This is deliberately not a strategic override:
- captures, checks, transposition-table moves, and tactical safety retain stronger ordering signals;
- Alpha-Beta and Quiescence remain responsible for tactical truth;
- speculative branches do not update the real goal memory;
- the search does not regenerate goals at every Alpha-Beta node;
- returned `strategicGoalMemory` is caller-owned state for the next real move.

The current integration is a foundation, not a claim that the engine now understands every strategic plan. New goal types must be accompanied by signal definitions, bounded search integration, and regression tests.

## Tests

- `engine/strategic-phase-tests.js`: position-driven phase classification.
- `engine/osp-recognition-tests.js`: ECO + legal history + position recognition.
- `engine/strategic-goals-tests.js`: phase-specific goal generation, memory reconciliation, emergency priority, immutable snapshots, and root-search integration.
- `engine/osp-benchmark.js`: paired fixed-limit searches with and without real move history to measure OSP recognition and family-goal overhead.
