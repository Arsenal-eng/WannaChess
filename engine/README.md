# WannaChess Gambit Engine (WGE)

Independent classical-chess engine prototype, kept separate from the existing WannaChess variant/game code.

## Selected playing profile
- Strength target: maximum (engineering target, not a current strength claim)
- Aggression: high
- Sacrifices: calculated; no material sacrifice without concrete compensation
- Openings: gambit-oriented, but never forced when objectively unsound

## Architecture plan
1. Rules and position core: 0x88 board, FEN, legal move filtering, castling, en passant, promotion.
2. Search: iterative deepening, PVS alpha-beta, aspiration windows, quiescence, transposition table, SEE, killer moves and history heuristic.
3. Evaluation: material, piece activity, center, pawn advancement, king pressure and safety.
4. Gambit layer: opening repertoire and explicit compensation evaluation.
5. Validation: perft suite, tactical tests, endgame/draw tests, engine-vs-engine matches.

## Current prototype
`wge.js` is an ES module and exposes `WGE` (version 0.2.0). The search now uses Principal Variation Search, aspiration windows, static exchange evaluation, transposition-table move ordering, killer moves and history heuristic. It remains an experimental engine, not a measured 2000-Elo engine. The evaluation and search are intentionally conservative starting points and require deeper testing/tuning.

Example:
```js
import { WGE } from './wge.js';
const result = WGE.bestMove(WGE.startFEN, { depth: 5 });
console.log(result.move, result.score, result.nodes);
```

## Validation targets
- Start position perft: depth 1 = 20, depth 2 = 400, depth 3 = 8902.
- Standard CPW perft positions 1–6: depths 1–3 are checked against the published reference counts, including the canonical Kiwipete FEN.
- Kiwipete perft and edge-case FENs to be added before integration.
- Existing WannaChess app files are not modified by this engine prototype.

## Prioritized opening repertoire

WGE's offline opening book currently prioritizes:
1. Queen's Gambit family and related 1.d4/c4 main lines.
2. King's Gambit, accepted and declined branches.
3. Fried Liver Attack, reached through the Italian Game / Two Knights Defense.

The repertoire is stored as legal UCI move sequences in `wge.js`. Every line is replayed through the engine's own legal-move generator at module initialization; an illegal entry fails immediately instead of silently corrupting the book. Book positions are keyed by piece placement, side to move, castling rights and en-passant square. The engine follows a matching curated book move while the position remains covered; after leaving the book, normal search takes over.

This is an expanded curated offline repertoire, **not a complete dump of all games or all moves from any commercial database**. Added branches are legal-checked on load. They have not yet been individually re-analysed by a locally executed Stockfish binary, so the project does not label every book move as Stockfish-certified. Stockfish recommends deep single-PV analysis for strongest-move selection; MultiPV trades away some best-move quality. Lichess Masters Explorer provides master-game frequency and results, useful as a separate cross-check rather than a Stockfish evaluation. Opening names/classification can be cross-referenced against the public-domain/CC0 [Lichess chess-openings dataset](https://github.com/lichess-org/chess-openings). Popularity and game-result context can be checked in the [365Chess Opening Explorer](https://www.365chess.com/opening.php), which also displays separate Stockfish evaluations. Game frequency and score are reference signals, not proof that a move is objectively best.
