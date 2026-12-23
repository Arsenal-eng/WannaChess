> Current architecture note: the engine has since advanced beyond the historical entries below. See [STRATEGIC-ARCHITECTURE.md](./STRATEGIC-ARCHITECTURE.md) for the current OSP/SGE design, search integration boundaries, and tests.

## WGE 0.29.0: Safe Minor-Piece Mobility

- Replaced raw knight/bishop reach bonuses with a safety-weighted mobility profile.
- A reachable destination receives full weight when it is not geometrically attacked, partial weight (0.45) when attacked but defended, and low weight (0.10) when attacked without a friendly defender.
- Central influence is now weighted by the same destination-safety estimate, so a piece does not receive full credit for a central square that can simply be won.
- Added `WGE.analyzeMinorActivity(fen)` diagnostics reporting raw, safe, defended, unsafe and weighted destinations per minor piece.
- Destination safety is calculated after temporarily moving the piece, so discovered attacks through the vacated source square are considered. The board is restored immediately; a regression test checks that diagnostics do not mutate the position.
- Attack detection is geometric and conservative: pinned enemy attackers may still make a square appear unsafe, and this layer is not a full static-exchange or legal-mobility solver. Search remains responsible for tactical truth.
- Added regression positions for safe, undefended-attacked and defended-attacked destinations. Full Perft, special-move, game-status, MAS, PEI, defensive-tactics and safe-mobility suites remain required.
- This is an evaluation refinement, not an Elo claim.

## WGE 0.28.0: Defensive Tactical Search

- Added a bounded one-ply search extension for positions where the side to move has a valuable piece under attack and that same piece is creating a direct attack on an enemy rook or queen.
- The extension gives the search an extra reply to test whether the counter-threat is real, whether the pressured piece can be saved, and whether the opponent can ignore the threat. It is applied at shallow search nodes only and has a one-extension-per-line budget; null-move probes do not inherit it.
- Added `WGE.analyzeDefenseThreats(fen)` to expose the detected pressured piece, pressure source, enemy major-piece target, and whether the position is extension-eligible.
- Detection is geometric and can include pinned attackers or counterattacking pieces. It is an extension trigger, not a tactical verdict. Legal move generation and normal search still decide whether the idea works.
- Search results now expose `defenseExtensions` as a diagnostic counter. The new regression case verifies that a move creating a rook-versus-queen counter-threat actually triggers the extension.
- The full existing perft, special-move, game-status, MAS and PEI suites remain required. This feature is selective search coverage, not a mate-threat solver and not an Elo claim.

## WGE 0.27.0: Active Defensive Counterattacks

- Extended counter-threat ordering for positions where a valuable friendly piece is already attacked. A candidate move receives an ordering bonus when it creates a new attack on one of the enemy pieces applying that pressure.
- Counterattacks against queens and rooks receive larger ordering bonuses; a counterattack that also gives check receives an additional forcing bonus.
- The bonus is capped and remains a move-ordering heuristic. It does not declare the counterattack sound, override exposure penalties, or remove passive defenses from search. Alpha-beta search still evaluates the opponent's legal replies and resulting position.
- WGE.analyzeCCT(fen) now reports candidate counterattacks separately, including the move, number of enemy attackers hit, and ordering bonus. This is diagnostic information, not a tactical proof.
- This is not yet a full mate-threat solver or a general defense planner. Search depth, quiescence and tactical validation still determine whether the counterattack works.

## WGE 0.26.0: Counterattack Defense (CAD)

- When WGE is in check, legal evasions that also give check are now searched ahead of routine interpositions and king retreats. Capturing the checking piece remains the first ordering priority.
- A countercheck is a forcing defensive resource, not an automatic best move: the normal search still calculates the opponent's legal reply and continuation, so unsound counterchecks can be rejected.
- Existing counter-threat ordering (CCT) continues to prioritize newly created attacks on valuable enemy pieces and relief of attacked friendly pieces. CAD improves the ordering of forcing counterchecks specifically while evading check.
- This is a move-ordering improvement, not a new evaluation bonus and not a guarantee of deeper tactical vision. Its practical strength still needs match testing at meaningful search depths.

## WGE 0.25.0: Positional Exchange Intelligence (PEI)

- Added a bounded positional signal to capture move ordering. It estimates the activity of the captured piece and the capturing piece, distinguishing a trade involving a highly active enemy unit from one involving a passive unit.
- Added a small pawn-structure delta for doubled and isolated pawns. Captures that worsen the mover's pawn structure are demoted; improvements are nudged forward.
- The diagnostic API `WGE.analyzeExchangeStrategy(fen, move)` now exposes activity, pawn-structure change, phase change, and the combined positional ordering adjustment.
- PEI only changes move ordering. It does not alter static evaluation, force exchanges, suppress candidate moves, or replace search/SEE. Activity is approximate: it does not yet model pins, safe mobility, bishop pair, outposts, king attack, fortress risk, or full endgame transition quality.
- Regression tests cover activity sensitivity, returned diagnostics, and bounded ordering impact. Run the full suite with `runAllWGETests()`.

## WGE 0.24.0: Material Advantage Strategy (MAS)

- Added material-aware capture ordering. With a clear material lead, WGE searches sound exchanges earlier and demotes speculative losing exchanges. When materially behind, it demotes neutral exchanges to preserve pieces and prioritizes captures that win clear material. Equal material receives no artificial exchange bias.
- MAS is strictly a move-ordering heuristic: it does not add points to static evaluation, force a trade, suppress a legal candidate, or override tactical search. Search still decides whether a sacrifice or exchange is sound.
- Added `WGE.analyzeExchangeStrategy(fen, move)` to inspect the material balance, static exchange evaluation (SEE), strategic mode, and ordering preference for a legal capture.
- Regression tests cover ahead/behind/equal material policy. The complete Perft, special-move, game-status and MAS suites pass in the local test harness. This is an initial conservative MAS layer; it does not yet assess king attack, pawn structure, opposite-coloured bishops, or fortress/draw risk when simplifying.

## WGE 0.23.0: played-game termination rules

- Added `WGE.gameStatus(fen, history)` for checkmate, stalemate, insufficient material, automatic fivefold repetition, and the automatic 75-move draw.
- Threefold repetition and the 50-move rule are reported as claimable draws, not automatic endings. Search also treats a 50-move claim as an available zero-score option while continuing to search for a win. The 75-move rule is automatic; checkmate and stalemate are checked first.
- `history` is an array of prior FEN positions and excludes the current position. Repetition identity ignores move counters and only includes en-passant when a pawn could potentially capture.
- Added regression cases for each result and threshold, including root-search checks that the engine stops at an automatic 75-move draw but can still choose a forced mate instead of claiming a 50-move draw. The insufficient-material detector remains conservative and does not claim to recognize every theoretically dead position.

## 0.22.x: move-generation regression suite

- Added `engine/perft-tests.js`, a reusable ES-module test runner for the six canonical Chess Programming Wiki perft positions.
- Verified counts: all six reference positions match through depth 3; the starting position also matches depth 4 (197,281 nodes).
- Added targeted legality checks for kingside and queenside castling, castling through an attacked square, legal en-passant, en-passant that exposes the king to a rook, and queen/rook/bishop/knight promotions.
- Run from the repository root with: `node --input-type=module -e "import('./engine/perft-tests.js').then(m => console.log(m.runAllWGETests()))"`.
- The earlier apparent Kiwipete and Position 5 mismatches came from non-canonical FENs in the ad-hoc test harness, not from WGE move generation. The corrected canonical FENs now match the published reference counts.
- This is a regression test suite, not a proof of complete chess-rule correctness; deeper and broader testing remains worthwhile.

## WGE 0.22.0: move-review comparison fix

- Added `searchMoves` to constrain the root move set for analysis.
- Move review now compares the best unrestricted move and the played move from the same before-move position, with both scores expressed from the mover's perspective.
- Review requires equal completed search depths. If the two searches stop at different depths, it retries at a shared depth and returns Unclear rather than comparing incompatible scores.
- This replaces the previous before-score + after-score method, which mixed two separate searches and could produce misleading classifications when their achieved depths differed.
- Opening-book and randomized repertoire choices are still evaluated against the unrestricted search; a book move may therefore be objectively weaker than the engine's top engine-only move. This is a separate policy question, not a perspective bug.
- No Elo claim is made; review calibration still needs a broad set of annotated games.

## WGE 0.21.1: repetition-aware search correction

- Added path-based repetition detection to the main search and quiescence search. Only a third occurrence on the current search line is treated as a draw heuristic. A second occurrence is not a FIDE repetition draw and must not be scored as one.
- Repetition-dependent nodes are not written into the transposition table, because their score depends on the current search path.
- Null-move pruning runs with an isolated repetition path: a speculative null move is not treated as an actual game move.
- Search results expose a `repetitionHits` counter for diagnostics.
- This is search-tree cycle avoidance, not a full threefold-repetition claim detector for the played game. The engine API still needs the actual game-position history to recognize repetitions that began before the current search root.
- No Elo claim is made; endgame and long-game match testing remain necessary.

## WGE 0.20.0: extensive black repertoire

- Added 2,357 named opening lines for Black, converted to legal UCI sequences from the Lichess chess-openings dataset (CC0 public-domain dedication).
- Priority families include 401 Sicilian lines (Najdorf, Dragon, Accelerated Dragon, Scheveningen, Sveshnikov, Taimanov, Kan, Classical, Rossolimo and other branches), 51 Scandinavian, 116 King's Indian, 104 Nimzo-Indian, 88 Grünfeld, 211 French, 110 Caro-Kann, plus Pirc, Alekhine, Modern, Dutch, Slav, Queen's Gambit Declined/Accepted, Benoni, Benko, Budapest, Petrov, Philidor, Queen's Indian, Bogo-Indian and more.
- Black's first response to 1.e4 is weighted 55% toward the Sicilian. Other responses remain in the repertoire, including 1...e5, French, Caro-Kann and Scandinavian.
- Against 1.d4, the weighted repertoire emphasizes ...Nf6 and includes King's Indian, Nimzo-Indian, Grünfeld, Queen's Indian, Dutch, Slav and Queen's Gambit systems.
- Added weighted choices at major Sicilian, Scandinavian, King's Indian and Indian-defense branch points. After the opening choice, the normal search continues to select moves.
- The data contains named main lines and their recorded move sequences, not every possible continuation from every printed opening book. The engine can still calculate outside the book.
- Source: https://github.com/lichess-org/chess-openings (CC0). No Elo claim is made.

## WGE 0.19.0: weighted randomized attacking repertoire

- Added weighted opening selection for games where WGE plays White: Queen's Gambit 30%, King's Gambit 25%, Italian Game 25%, and other attacking systems/gambits 20%.
- The remaining 20% is split between the Halloween Gambit, Tennison/Intercontinental Ballistic Missile Gambit, Vienna Gambit, and Danish Gambit (5% each).
- Added a Halloween Gambit line, the Tennison/ICBM trap line, Vienna and Danish Gambit branches, and a Traxler Counterattack branch within the Italian repertoire.
- Random selection is made only at the relevant early branching positions and then the normal search evaluates the selected move. The opening book remains disabled during move review, so it cannot bias accuracy labels.
- The percentages describe WGE's intended repertoire under the corresponding book/main-line replies; an opponent's deviation can naturally steer the game into another opening.
- ICBM and Halloween are included as surprise weapons, not represented as objectively forced advantages. Search must still reject tactical continuations that fail.
- WGE.openingLottery(fen, roll) exposes deterministic sampling for repertoire tests.
- No Elo claim is made.

## WGE 0.18.0: minor-piece activity and central influence

- Brilliant classification is now restricted to a genuinely accepted material sacrifice: the opponent's best reply must take at least a minor piece, the sacrifice exposure must be at least 300 centipawns, and the continuation search must preserve the pre-move evaluation within 20 centipawns.
- A piece merely being geometrically capturable is no longer enough. If the opponent's best reply declines the capture, the move cannot be labelled Brilliant by this detector.
- Review worker depth and node budget were increased; the sacrifice confirmation uses a deeper bounded search. Timeouts were lengthened to accommodate the extra analysis. Review can return a cautious preliminary grade at depth 3; positions with shallower or unstable searches remain Unclear. Incomplete searches do not earn Brilliant.
- Board review now places a compact symbol directly on the piece that made the move: ✦ Brilliant, ★ Best, ◆ Excellent, ✓ Good, ?! Inaccuracy, ! Mistake, × Blunder. The badge follows the annotated piece when it moves, disappears if it is captured, and can be inspected through its tooltip; it does not intercept board clicks.
- This remains a depth-limited engine opinion, not an official Chess.com classification or an Elo claim.

## Search 0.17.7 adaptive review and Italian opening repertoire

- Move review explicitly disables the opening book. The engine compares all legal root moves instead of allowing a repertoire shortlist to bias the verdict.
- Review uses two bounded search tiers. It starts at depth 5 with 160,000 nodes / 2.8 seconds per position; if either side fails to reach depth 3, only the incomplete side is retried at 320,000 nodes / 4.6 seconds. Review uses a lean move-ordering path and capture-focused quiescence to keep analysis responsive. Depth-3 results are preliminary; larger swings remain Unclear.
- Review results include depth before and after the played move, nodes searched in each position, and the tier used. Depth 3 can produce a cautious preliminary Best/Excellent/Good result. If a depth-3 comparison suggests a loss greater than 0.80 pawns, the worker now reruns BOTH the before- and after-move positions with the stronger tier before deciding; this avoids treating a fragile shallow ranking as a final Unclear. If the deeper comparison is still shallow or unstable, it remains Unclear. Brilliant still requires the deeper accepted-sacrifice confirmation.
- Position evaluation now adds phase-scaled minor-piece mobility and central-square influence. Knights and bishops receive modest credit for reachable squares and pressure on d4/e4/d5/e5 and nearby central squares; the score is capped per piece and is intended to reward useful development rather than merely moving a piece off its starting square. This is a heuristic signal, not a claim that every central attack is safe or strategically correct.
- Sacrifice confirmation in review also runs with the opening book disabled.
- The opening repertoire now includes Giuoco Pianissimo, the classical Giuoco Piano centre, Evans Gambit, Two Knights Defense (including 4.d4), and Hungarian Defense branches, alongside the existing Fried Liver lines. All curated opening families can compete at the root instead of the previous global priority rule effectively locking the engine into only the highest-priority family.
- Service-worker cache was bumped to wannachess-offline-v43.
- These changes improve review coverage and opening familiarity; they do not establish an Elo rating. The engine's playing strength still requires match testing and independent move-generation regression tests.

# WannaChess Gambit Engine (WGE)

Independent classical-chess engine prototype, kept separate from the existing WannaChess variant/game code.

## Current prototype
`wge.js` is an ES module and exposes `WGE` (version `0.17.6`). The search includes PVS, aspiration windows, SEE, TT move ordering, killer/history heuristics, LMR, guarded null-move pruning, check extensions, tactical quiescence, CCT and tactical-motif diagnostics, phase-scaled minor-piece mobility and central influence, plus endgame and sacrifice analysis. It remains experimental; playing strength has not been measured in a statistically meaningful match suite.

## Validation notes
- Existing move-generation and search tests remain regression targets: start position perft depth 3 = 8902; Kiwipete depth 3 = 97862; mate-in-one must remain verified.
- The canonical six-position CPW perft regression suite now passes: all six positions through depth 3, plus the starting position through depth 4. Dedicated checks also cover both castling directions, castling through check, legal en-passant, the en-passant discovered-check pin, and all four promotion choices.
- Brilliant classification is deliberately conservative and must be tested with both genuine accepted sacrifices and quiet developing moves that must never receive the label.
- No Elo claim is made.
