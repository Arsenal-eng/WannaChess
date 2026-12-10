# WannaChess Gambit Engine (WGE)

Independent classical-chess engine prototype, kept separate from the existing WannaChess variant/game code.

## Selected playing profile
- Strength target: maximum (engineering target, not a current strength claim)
- Aggression: high
- Sacrifices: calculated; no material sacrifice without concrete compensation
- Openings: gambit-oriented, but never forced when objectively unsound

## Architecture plan
1. Rules and position core: 0x88 board, FEN, legal move filtering, castling, en passant, promotion.
2. Search: iterative deepening, Negamax, alpha-beta, quiescence, transposition table, move ordering.
3. Evaluation: material, piece activity, center, pawn advancement, king pressure and safety.
4. Gambit layer: opening repertoire and explicit compensation evaluation.
5. Validation: perft suite, tactical tests, endgame/draw tests, engine-vs-engine matches.

## Current prototype
`wge.js` is an ES module and exposes `WGE`. It is an initial playable search core, not a finished maximum-strength engine. The evaluation and search are intentionally conservative starting points and require deeper testing/tuning.

Example:
```js
import { WGE } from './wge.js';
const result = WGE.bestMove(WGE.startFEN, { depth: 5 });
console.log(result.move, result.score, result.nodes);
```

## Validation targets
- Start position perft: depth 1 = 20, depth 2 = 400, depth 3 = 8902.
- Kiwipete perft and edge-case FENs to be added before integration.
- Existing WannaChess app files are not modified by this engine prototype.
