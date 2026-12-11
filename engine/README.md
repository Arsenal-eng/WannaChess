## Search 0.13 terminal-aware quiescence and king shelter

- Quiescence now checks legal moves before static evaluation, so a stalemate reached exactly at the search horizon is scored as a draw rather than an arbitrary positional score.
- The quiescence candidate list is built from legal moves, avoiding a separate pseudo-legal path and retaining full check evasions.
- Quiet forcing continuations (especially checks) are considered for three quiescence plies instead of two. This can reveal short mating nets and forcing counter-checks; node/time limits still bound the search.
- Added a modest, phase-scaled pawn-shelter term for flank-castled kings. It rewards nearby pawns without applying a castling-shell penalty to central kings or pawnless endgames.
- Regression checks: start-position perft depth 3 = 8902; Kiwipete depth 3 = 97862; bare kings evaluate to 0; mate-in-one remains verified as f7e8.
- This is a targeted search/evaluation improvement, not proof that all mating nets or endgames are solved.

# WannaChess Gambit Engine (WGE)

Independent classical-chess engine prototype, kept separate from the existing WannaChess variant/game code.

## Selected playing profile
- Strength target: maximum (engineering target, not a current strength claim)
- Aggression: high
- Sacrifices: calculated; no material sacrifice without concrete compensation
- Openings: gambit-oriented, but never forced when objectively unsound

## Architecture plan
1. Rules and position core: 0x88 board, FEN, legal move filtering, castling, en passant, promotion.
2. Search: iterative deepening, PVS alpha-beta, aspiration windows, quiescence, transposition table, SEE, killer moves, history heuristic, Late Move Reductions (LMR), guarded Null Move Pruning and a bounded 50,000-entry transposition table.
3. Evaluation: material, piece activity, center, pawn advancement, king pressure and safety.
4. Gambit layer: opening repertoire and explicit compensation evaluation.
5. Validation: perft suite, tactical tests, endgame/draw tests, engine-vs-engine matches.

## Current prototype
`wge.js` is an ES module and exposes `WGE` (version 0.15.0). The search uses Principal Variation Search, aspiration windows, static exchange evaluation, transposition-table move ordering, killer moves, history heuristic, Late Move Reductions, guarded Null Move Pruning, bounded transposition storage, check extensions, tactical quiescence search, and search-backed sacrifice diagnostics, passed-pawn evaluation, open-file activity, king-zone pressure and deeper sacrifice analysis. It remains an experimental engine, not a measured 2000-Elo engine. The evaluation and search are intentionally conservative starting points and require deeper testing/tuning.

Example:
```js
import { WGE } from './wge.js';
const result = WGE.bestMove(WGE.startFEN, { depth: 5 });
console.log(result.move, result.score, result.nodes);
```

## Search 0.8 check-evasion awareness

- When the side to move is in check, the move-ordering layer identifies the actual checking piece(s) and prioritizes legal captures of a checker, interpositions on a sliding attack ray, and king evasions.
- A quiet interposition that leaves its blocking piece attacked and undefended is pushed down the ordering. This is only a search-order hint: the full continuation decides whether the block survives, whether the opponent can win material, and whether a new tactical threat appears.
- All legal evasions remain available to search. Double check is handled by the legal move generator, which naturally rejects non-king responses when they do not resolve every check.
- This is not a hard-coded preference for blocking. In a test where a bishop could block a rook check but would then be lost, WGE preferred a king move; in a separate test it chose to capture the checking rook.
- Validation: start-position perft depth 3 remained 8902; test FENs confirmed a bishop interposition and capture of the checking rook are legal; search smoke tests completed at depth 4–5; mate-in-one remained found. These are focused regression checks, not a complete tactical suite or Elo measurement.

## Search 0.15 tactical motif diagnostics

- Added a structured tactical-motif report to `WGE.analyzeTactics(fen, uci)`.
- Reports direct knight/slider-style forks when the moved piece attacks the enemy king plus a valuable piece, or at least two valuable enemy pieces.
- Separately reports newly uncovered attacks on valuable enemy pieces, newly created pin signatures, and deflection/overloaded-defender candidates.
- Fork move-ordering bonuses now require a multi-target motif rather than rewarding a move simply for attacking one valuable piece.
- Motif reports are candidate signals, not proof of a forced win. Legal search remains responsible for checking whether the opponent can escape, exchange or counterattack.
- Focused diagnostics: a knight move e4-f6 was identified as a king-and-queen fork; a knight move d1-b2 uncovered a rook attack on a queen; the existing d5 deflection fixture remained detected.
- Regression checks: start-position perft depth 3 = 8902; mate-in-one remains verified; start-position depth-4 search completes.
- Remaining limitations: pin signatures and discovered-attack reporting are geometric candidate detectors. They do not yet prove that moving the pinned/attacked piece loses material. Curated tactical test coverage is still small.

## Search 0.14 checks, captures and threats (CCT)

- Added a dedicated CCT move-ordering pass. Every searched position is considered from the side-to-move perspective; because the search alternates sides, both players' checks, captures and threats are examined throughout the tree.
- Checks receive an explicit forcing-move signal; captures continue to use SEE; newly created attacks on enemy queens, rooks and minor pieces receive threat-ordering bonuses.
- Added a safety scan for friendly valuable pieces left attacked after a candidate move. Newly exposed, undefended pieces receive a move-ordering penalty; defended pieces attacked by a cheaper unit receive a smaller penalty.
- Moves that relieve pressure on valuable friendly pieces receive a modest bonus.
- Exposed `WGE.analyzeCCT(fen)` for diagnostics. It reports legal checks, captures with SEE estimates, newly created threats and candidate moves that do not leave a valuable friendly piece newly exposed.
- CCT signals only order candidates. They do not declare a threat winning: full legal search decides whether the opponent can capture, defend, exchange or counterattack.
- Validation: six stored perft fixtures matched their current known baselines through depth 3; start-position search completed at depth 4; CCT diagnostic found checking moves and a newly attacked queen in a tactical test.
- This is not a tactical-proof system. Pin, x-ray, overloaded-defender and quiet-move threat detection still need broader curated test suites.

## Search 0.12 mate-distance verification

- Added mate-distance pruning to narrow search windows when a forced mate is already bounded.
- Added principal-variation extraction from the transposition table. The returned `pv` contains legal UCI moves recovered from the searched line.
- `bestMove` now reports `mateDistancePlies` and `mateVerified`. Verification is conservative: the recovered line must end in an actual checkmate and its length must match the mate distance.
- Fixed quiescence mate scoring to retain the absolute search ply. Previously, a mate reached at the quiescence boundary could be reported one or more plies too quickly because quiescence restarted its local ply counter.
- Smoke test: the known mate-in-one position returns `f7e8`, score `29999`, PV `f7e8`, `mateDistancePlies: 1`, and `mateVerified: true`.
- A missing or truncated PV does not get labelled verified. The mate score can still be useful, but the explicit verification flag remains false.

## Search 0.11 endgame evaluation and Zwischenzug candidates

- Added a tapered game-phase model. Opening development bonuses and king-zone attack pressure fade as queens, rooks and minor pieces leave the board.
- Endgame king activity now rewards centralization and modest opposition, while passed-pawn scoring considers phase, king support and a rule-of-the-square estimate.
- Added dead-position recognition for bare kings, king plus one minor versus a bare king, and bishop-only positions where every bishop is confined to the same square color. Such positions evaluate as drawn and search returns zero.
- Null-move pruning is disabled in sparse queenless endings where losing a tempo can be decisive (zugzwang sensitivity).
- Low-material positions receive one extra iterative-deepening ply, subject to the caller's `maxDepth`, node and time limits.
- Quiet forcing-threat detection now includes attacks on minor pieces when the new attacker is cheaper, extending the existing queen/rook threat logic for Zwischenzug-style continuations. Checks continue to be searched as forcing moves.
- Added `WGE.endgameInfo(fen)` for phase, piece counts, zugzwang sensitivity and insufficient-material diagnostics.
- Smoke tests: bare kings and K+B/K+N versus bare king evaluate to 0; a clear passed-pawn race selects `b6b7`; mate-in-one remains `f7e8`.
- All six CPW move-generation reference positions still match their depth 1-3 perft counts (20/400/8902; 48/2039/97862; 14/191/2812; 6/264/9467; 44/1486/62379; 46/2079/89890).
- These changes improve general endgame guidance but are not a tablebase. Exact KPK/KRPK knowledge, fortress recognition and deep conversion technique remain future work; no Elo claim is made.

## Search 0.10 deflection and overloaded-defender awareness

- Added a deflection-candidate detector. It looks for a move that newly attacks an enemy defender which is the sole geometric defender of an already-attacked high-value enemy piece (queen, rook, bishop or knight).
- If one defender is the only support for multiple attacked targets, the detector reports an overload candidate and gives the move a larger ordering bonus.
- The signal is used in move ordering and in shallow quiescence continuations. It does not declare the defender trapped or the target won: the normal legal search must still calculate captures, counterattacks, exchanges and escapes.
- Added the diagnostic API `WGE.analyzeTactics(fen, uci)`, which reports deflection targets, newly created pins and forcing-threat status for a legal move.
- Regression fixture for the basic deflection motif:
  - FEN: `4k3/8/5n2/3q4/6P1/8/8/3RK3 w - - 0 1`
  - Move: `g4g5`
  - The pawn attacks the black knight on f6; that knight is the sole geometric defender of the black queen on d5, which is already attacked by the white rook on d1. Expected diagnostic: `deflectionTargets: ["d5"]`.
- The detector uses geometric attack maps and is intentionally a candidate generator. Pins, king safety, legal recaptures and whether the defender can ignore the threat are resolved only by search. This first version has not yet been validated through a tactical test runner or engine match suite.

## Search 0.9 tactical continuation awareness

- Tactical move ordering now gives modest priority to newly created pins against a king, queen or rook, and to newly created attacks on an enemy queen or rook.
- Quiescence search now considers a narrowly filtered set of quiet forcing counter-threats against queens and rooks, in addition to captures, promotions and checks. This helps examine Zwischenzug-style moves where an intermediate threat may be stronger than an automatic recapture.
- These motifs are candidate signals only. The normal search evaluates the opponent's legal replies and the continuation; no pin, fork or threat is assumed to win material just because the geometry appears on the board.
- Validation: all six standard CPW perft positions match their reference counts at depths 1–3 (including Kiwipete: 48 / 2039 / 97862). Focused check-evasion, checking-piece capture, mate-in-one and start-position search smoke tests also completed.

## Search 0.8 check-evasion awareness

- Added a tactical ordering bonus for direct multi-target attacks created by the moving piece (fork candidates against high-value pieces and checking targets).
- Added a discovered-line bonus when vacating a square uncovers a rook, bishop, or queen attack on a high-value enemy target.
- Added a restrained ordering bonus when a valuable piece leaves a square currently attacked by the opponent.
- These are move-ordering hints only: they do not add material or positional evaluation points, and the normal search must still verify the continuation. This reduces the risk of teaching WGE to hallucinate forks or sacrifice material just because a motif appears geometrically.
- Move-order scores are computed once per candidate before sorting, avoiding repeated tactical scans inside sort comparators.

Validation performed on the updated module: JavaScript module syntax loaded successfully; perft matched the tested reference counts for the start position and CPW positions 3, 4, and 5 at depths 1–3. Search smoke tests completed on the start position, a tactical middlegame position, and a mate-in-one position. These checks do not establish an Elo gain or validate every tactical motif.

## Per-move WGE review stickers (app integration)

The classic-game UI has an optional **“Анализ по мнению WGE”** switch. When enabled, each played move is annotated asynchronously in the move list. The review worker searches the position before the move and the resulting position, compares both scores from the mover's perspective, and assigns preliminary labels: Best, Excellent, Good, Inaccuracy, Mistake or Blunder. A narrowly qualified sacrifice may be marked **Brilliant?** only when the sacrifice helper also identifies a brilliant-candidate.

These are depth-limited engine opinions, not official Chess.com classifications or a substitute for deeper post-game analysis. A move can receive a different label at greater depth or with different time/node limits. The review runs in a separate Web Worker so it does not block the board UI; it is available in classical chess only.

## Search 0.6 positional compensation
- Passed-pawn bonuses are based on the absence of enemy pawns on the same or adjacent files ahead of the pawn, with a rank-scaled bonus.
- Rooks and queens receive modest activity bonuses on semi-open/open files; rooks on the seventh rank receive a small additional bonus.
- King-zone pressure counts distinct enemy attackers and applies a capped, type-weighted penalty when at least two pieces coordinate against the king.
- `analyzeSacrifice(position, uci, options)` now searches the opponent's best reply and then the original side's best continuation. It measures material lost after the opponent's reply and compares the continuation score with the pre-move evaluation. This can identify sacrifices beyond a piece simply being left en prise.
- The sacrifice analyzer is a bounded two-stage search and may be expensive. It is an analysis helper, not called automatically on every engine move. Results remain heuristic and depth-limited; they are not proof of a forced win or official brilliant-move annotation.
- Positional bonuses are intentionally modest. They have not yet been validated through a statistically meaningful engine match suite or Elo test.

## Search 0.5 sacrifice diagnostics
- `bestMove()` reports a `sacrifice` object for its selected move. The engine checks whether the moved non-pawn piece can be profitably captured, then compares the searched position score with the pre-move static evaluation.
- Labels are deliberately conservative: `brilliant-candidate`, `sound-sacrifice`, `dubious-sacrifice`, `blunder`, or `normal`. A brilliant label is only a candidate, not an official human-style annotation; it requires a material exposure of at least 3 pawns and the searched score to stay within 0.25 pawns of the baseline.
- `analyzeSacrifice(position, uci)` provides the same diagnostic for a specified legal move, using a follow-up search after the opponent's best reply. Incomplete searches are reported as `analysis-incomplete`.
- Compensation is measured in centipawns and is an engine heuristic, not a proof of forced compensation. The present detector focuses on pieces left en prise; positional sacrifices without an immediate profitable capture may not be tagged. Further testing is required before using these labels as a game-review truth source.

## Search 0.4 tactical improvements
- Check extensions add one ply to selected checked nodes (up to depth 6).
- Quiescence search searches all legal check evasions, captures, promotions and shallow quiet checking moves. It never uses stand-pat while in check; at its hard limit it resolves a check before returning a static score.
- Quiet checking moves receive ordering priority. Evaluation adds modest penalties for attacked undefended pieces and bonuses for knight attacks on multiple valuable targets. These are heuristic signals, not a substitute for legal tactical calculation.

## Search 0.3 safeguards
- LMR is restricted to late quiet moves at sufficient depth; an improving reduced result is re-searched at normal depth.
- Null-move pruning is restricted to non-PV nodes outside check, with non-pawn material, sufficient depth, a safe distance from the 50-move threshold and no consecutive null moves. This is a conservative first implementation; zugzwang and tactical suites remain necessary.
- The transposition table is capped at 50,000 entries with FIFO replacement. Its key includes the halfmove clock because that clock affects the 50-move draw rule.
- Search results expose node count, TT hits, null-move cutoffs and current TT entry count for diagnostics.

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
