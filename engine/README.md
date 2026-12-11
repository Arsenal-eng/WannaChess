## Search 0.16 conservative Brilliant classification and piece-anchored review markers

- Brilliant classification is now restricted to a genuinely accepted material sacrifice: the opponent's best reply must take at least a minor piece, the sacrifice exposure must be at least 300 centipawns, and the continuation search must preserve the pre-move evaluation within 20 centipawns.
- A piece merely being geometrically capturable is no longer enough. If the opponent's best reply declines the capture, the move cannot be labelled Brilliant by this detector.
- Review worker depth and node budget were increased; the sacrifice confirmation uses a deeper bounded search. Timeouts were lengthened to accommodate the extra analysis. If either side's review search fails to reach depth 4, the move is labelled Unclear instead of receiving an overconfident quality label. Incomplete searches do not earn Brilliant.
- Board review now places a compact symbol directly on the piece that made the move: ✦ Brilliant, ★ Best, ◆ Excellent, ✓ Good, ?! Inaccuracy, ! Mistake, × Blunder. The badge follows the annotated piece when it moves, disappears if it is captured, and can be inspected through its tooltip; it does not intercept board clicks.
- This remains a depth-limited engine opinion, not an official Chess.com classification or an Elo claim.

# WannaChess Gambit Engine (WGE)

Independent classical-chess engine prototype, kept separate from the existing WannaChess variant/game code.

## Current prototype
`wge.js` is an ES module and exposes `WGE` (version `0.16.0`). The search includes PVS, aspiration windows, SEE, TT move ordering, killer/history heuristics, LMR, guarded null-move pruning, check extensions, tactical quiescence, CCT and tactical-motif diagnostics, plus endgame and sacrifice analysis. It remains experimental; playing strength has not been measured in a statistically meaningful match suite.

## Validation notes
- Existing move-generation and search tests remain regression targets: start position perft depth 3 = 8902; Kiwipete depth 3 = 97862; mate-in-one must remain verified.
- A previous known discrepancy in one CPW reference FEN must not be hidden by this change; the full perft suite still requires independent revalidation.
- Brilliant classification is deliberately conservative and must be tested with both genuine accepted sacrifices and quiet developing moves that must never receive the label.
- No Elo claim is made.
