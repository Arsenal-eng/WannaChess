# WannaChess

## WGE 0.83.0 · Search throughput and bounded quiescence

- Quiescence always searches captures, en-passant captures, promotions and every legal check evasion. Only at the first q-ply, it may additionally inspect a tightly bounded set of quiet checks, one forcing threat, one exchange intermezzo and one best defensive retreat; deeper q-plies do not expand quiet moves.
- Quiescence move ordering uses SEE-based capture ordering and skips root-only safety, opening and tactical-motif audits.
- Move ordering reuses the already-created child position instead of cloning it a second time for each candidate.
- Expensive tactical motif ordering is restricted to the root, while deeper plies use cheaper TT, capture, check, killer and history ordering.
- Root exposure extensions are capped at one extra ply per candidate so stacked safety heuristics cannot inflate the tree without bound.
- Attack detection and piece-colour lookup use direct piece-code checks to reduce repeated string conversions and temporary allocations.
- These are search-performance changes, not an Elo claim. Perft, tactical regressions and fixed-position benchmarks remain the acceptance tests.

## WGE 0.82.1 · Chess-rule and analysis correctness

- Search can explicitly claim threefold and 50-move draws, while preferring a searched win; the trainer no longer auto-draws every claimable position.
- Repetition identity checks whether en-passant is actually legal, including pinned-pawn cases. K+NN versus a bare king is recognized as dead material.
- Move generation never emits a capture of the opposing king.
- Move review and sacrifice analysis retain prior game history for repetition-aware scoring and continuations.
- Local self-play stops on terminal positions and uses the same optional draw-claim logic.
- Regression tests cover draw claims, dead material, en-passant repetition and king-capture exclusion.

## WGE 0.81.0 · Tactical ordering and analysis parity

- Move review now runs with `fastMode:false`, matching the live engine's tactical and root safety checks.
- The first review tier matches the live game search budget (depth 4, 300k nodes, 8.5s); the deeper retry uses a larger budget.
- Tactical move ordering now counts newly created legal attacks rather than geometric attacks, ignores safely defended targets, and caps motif bonuses. Pins remain modest ordering hints, not proof of a winning tactic.
- Added regression coverage for conservative tactical ordering.
- Root search now handles optional threefold and 50-move claims without auto-drawing winning positions; training and Stockfish matches claim only when the searched continuation does not beat the draw.
- Repetition identity now ignores en-passant targets when every en-passant capture is illegal due to a pin; K+NN versus a bare king is recognized as dead material, and pseudo-legal generation cannot capture the enemy king.
- Move review and sacrifice analysis now receive the actual prior game history, so repetition-aware scores and PVs are used when judging played moves.
- Adaptive learning retains Stockfish's played-line motifs; SPRT uses the observed draw rate, and the engine fingerprint includes tournament pairings, opening repertoire, base parameters and SPRT logic.
- PGN teacher import now honors SetUp/FEN headers. Supabase foreign-key indexes and tracked migration files were added for the cloud-learning schema.

## WGE 0.80.0 · PV, mate-distance and learning-memory correctness

- Root transposition entries are rewritten after final move selection so the returned principal variation begins with the actual move played, including root-only safety/tactical adjustments.
- Mate scores are normalized when stored in the transposition table and restored for the current search ply, preserving mate distance across transpositions.
- Emergency fallback evaluates every legal root move instead of silently ignoring moves after the first 64.
- Stockfish teacher reviews now preserve played-line motifs in persistent learning memory; adaptive focus and teacher error summaries use motifs from the refutation of the played move rather than motifs from the best line.
- Stockfish teacher loss now preserves mate-distance changes instead of treating all forced wins as equal or turning a faster forced loss into an arbitrary 30,000 cp loss.
- Regression tests cover PV alignment, TT mate normalization, persisted Stockfish motifs and mate-distance loss.
- Claimable threefold and 50-move draws are now optional search choices: WGE claims when the searched continuation is not better, but continues when it has a winning move. The autonomous trainer and Stockfish matches no longer turn every claimable position into an automatic draw.
- SPRT now estimates its draw probability from the observed W/D/L sample unless an explicit draw-rate assumption is supplied.

## WGE 0.79.0 · Root search correctness

- Root-only safety, tactical-chain and opening-response adjustments are now isolated from the minimax alpha/beta window. Root alpha updates use only unadjusted search scores.
- Root transposition-table entries now store the clean minimax score and its corresponding move, never a score modified by root-only heuristics.
- If a root-only adjustment could change the selected move after a PVS fail-low, that candidate is re-searched with a full window before comparison.
- Fixed emergency fallback perspective: child evaluation is negated to return the score for the side that made the move. The fallback also applies verified Damiano Defense recognition so a depth-zero interruption does not discard the known `Nxe5` refutation.
- Added regression coverage for emergency scoring perspective and root score isolation.

## WGE 0.78.0 · Damiano Defense tactical recognition

- Added a position-specific tactical audit for the Damiano Defense. As Black, `...f6` is penalized when the verified `Nxe5`, `...fxe5`, `Qh5+`, `...g6`, `Qxe5+`, `...Qe7`, `Qxh8` refutation is legal.
- Added the matching White-side recognition so WGE actively prioritizes `Nxe5` after `1.e4 e5 2.Nf3 f6`, rather than merely knowing that Black's `...f6` is bad.
- Added regression coverage for the unrestricted White search selecting `Nxe5` and for the integrated tactical bonus. The line is validated with legal moves before the bonus is applied.

## WGE 0.70.0 · Clone-free legal move filtering

- Replaced per-candidate full-position cloning in legal move generation with reversible in-place board updates and exact restoration. The legality test now handles ordinary moves, captures, promotions, en-passant and castling without allocating a new position for each candidate.
- Added regression checks that the board's FEN is byte-for-byte unchanged after legal move generation across the starting position and special-move fixtures.


## WGE 0.69.0 · Search throughput optimization

- Added reverse attack lookup by target square and used it for tactical safety and king-zone pressure evaluation, replacing repeated full-board attacker scans.
- Skipped the detailed endgame plan calculation in positions where the phase-scaled endgame term is zero or negligible (phase above 18).
- Limited expensive tactical motif and counter-threat move-order scans to the root and first two plies; deeper search uses cheaper tactical, TT, killer and history ordering.
- Added regression coverage for reverse attack lookup. Benchmark now defaults to production search ordering; pass `--fast true` only for the reduced-ordering diagnostic.


## WGE 0.67.3 · Root mate-threat safety

- Fixed the bishop long-diagonal metric: a bishop only receives a long-ray score when the diagonal is genuinely clear for at least three squares; blocked diagonals no longer receive phantom activity.
- Knight-versus-bishop comparison now compares average piece quality rather than total accumulated scores, so a side with two knights is not automatically judged to prefer knights over one bishop.
- Evaluation now scores bishop colour-complex activity from reachable enemy pawns, own-pawn blockages and genuinely open diagonals instead of counting every same-colour pawn as if the bishop could reach it.
- Added recorded-game regressions for the Bf4 bishop hang, the f-pawn promotion threat, the rook capture line and the mate-in-one blunder.
- Replayed the final position after 22...Rxe8: all six legal White moves allow immediate mate, so 23.h3 is not the unique decisive blunder. The irreversible mistake is the earlier 22.Re8+ line that allows the rook capture.
- Fixed iterative deepening stopping when the current shallow result was a forced loss. WGE now keeps searching for a defensive resource instead of treating an opponent's mate as a reason to stop.
- Added a root-level legal mate-in-one reply scan: a candidate that allows an immediate checkmate is scored as a forced loss before shallow search can overlook it.

- Corrected adaptive-learning labels: phase coverage now uses the engine's 24-unit material phase, and Stockfish focus is learned from motifs in the played-move refutation rather than motifs in the best alternative line.
- Stockfish teacher reports now store both best-line and played-line tactical motifs; the training workflow's review-count message matches its actual 32-position setting.

## WGE 0.68.4 · Opening-aware minor-piece guidance and move ordering

- Keyed root mate-threat caching by the full FEN, including move counters, to avoid stale-position collisions.
- Added opening-aware knight and bishop deployment analysis. It compares legal candidate squares by legal pawn pressure, legal attackers and defenders, safe mobility, central influence and tactical targets.
- Integrated a bounded minor-piece deployment bonus into root move ordering during the opening. It rewards safe, useful development and penalizes landing on squares under legal pawn pressure; it only orders candidates and never bans a move.
- Added regression checks confirming that the opening search ordering actually scores safe knight and bishop development candidates, not just the standalone analysis report.
- Alekhine Defense and Sicilian Defense are identified only from supplied legal FEN history; the engine does not guess an opening from an isolated board.
- Corrected opening guidance to distinguish the legal retreats of the f6-knight in Alekhine from the b8-knight's ...Nc6/...Nd7 choices in the Sicilian.
- Alekhine guidance compares retreat and counterplay options for the challenged f6-knight instead of treating retreat to the starting square as a universal rule.
- Sicilian guidance compares ...Nc6, ...Nf6, ...Nd7 and delaying ...Nf6 according to actual pawn attacks and legal candidate squares.
- Bishop reports distinguish light-square and dark-square bishops and compare safe development options. No fixed opening rule overrides concrete tactics.
- Added regression fixtures for Alekhine, Sicilian, missing history and bishop-square-colour reporting.

## WGE 0.65–0.66 · Search safety and evaluation performance

- Removed multi-branch four-ply safety audits from the pre-search ordering path. The live search now uses a cheap immediate exposure scan for root candidates, applies a bounded extension to newly exposed valuable pieces, and retains the detailed four-ply audit for the selected-move report.
- Added a regression fixture from the recorded Sicilian game: the queen move to f6 is identified as hanging to the g8-knight and g7-pawn, and the engine search rejects it.
- Move review now escalates to a larger analysis budget when both searches stop at depth 3. At preliminary depth, a blunder/mistake can still be labelled when the principal variation's legal reply directly captures a newly hanging piece.
- Replaced duplicate full minor-piece comparison work inside every evaluation with lightweight pawn-colour and knight-outpost terms. Detailed knight/bishop and light-/dark-square bishop comparisons remain available through the analysis API.
- Regression tests cover the root audit budget, queen-hanging position, preliminary direct-capture proof and exposed-rook extension.


## WGE 0.63 · Contextual Minor-Piece Intelligence

- Compares knights and bishops against the current pawn structure, including closed/open centers, stable outposts, safe mobility, attacks on valuable pieces and endgame phase.
- Scores light-square and dark-square bishops separately, including same-color pawn congestion, enemy same-color targets and blocked/open diagonals.
- Adds a deliberately modest contextual term to evaluation so the engine does not blindly prefer one minor piece type.
- Exposes `analyzeMinorPieceComparison(fen)` and `analyzeKnightDeployment(fen, color)` to compare a knight's safest legal retreat with its most active legal deployment. This is a positional heuristic, not a forced multi-ply proof.


Шахматная игра WannaChess. Основная игра и WGE работают локально; режим Stockfish загружает браузерную WASM-сборку по сети при первом запуске.

## WGE 0.61 · Resilient Search Completion

- If iterative deepening is interrupted before completing its first depth, WGE no longer returns an empty move while legal moves exist. It first reuses the best fully searched root candidate from the interrupted pass; if none completed, it performs a bounded static evaluation of legal root moves and returns the best fallback.
- Emergency choices are explicitly marked with `emergencyFallback`, `fallbackSource`, and `partialRootSearch`; the reported completed depth remains zero, so a fallback is never presented as a completed search result.
- The browser worker watchdog now allows 12 seconds for startup and response while the engine has a 5.5-second internal search budget. The main-thread retry also verifies that the returned move is legal before applying it.
- Regression tests cover legal fallback output and ensure a restricted search cannot choose a move outside its requested root set.

## Возможности

- Root Major-Piece Exposure Extension (0.49.0): если ход оставляет ферзя доступным для легального взятия с чистым статическим выигрышем не менее 500 cp, корневой поиск получает два дополнительных полухода; для ладьи порог 250 cp и добавляется один полуход. Это не запрет жертв: расширение позволяет проверить форсированную компенсацию глубже. Диагностика доступна в `majorPieceExposureExtensions`.

- Легальные ходы с проверкой шаха
- Рокировка
- Взятие на проходе (en passant)
- Превращение пешки в ферзя, ладью, слона или коня
- Шах, мат и пат
- Отмена хода, новая партия и переворот доски
- История ходов
- WGE 0.50.0: дебютный планировщик оценивает развитие лёгких фигур, пешечный центр, безопасность короля и преждевременный выход ферзя; история FEN используется для выявления повторных дебютных манёвров. Анти-повтор влияет только на порядок поиска, не запрещает ходы и не заменяет расчёт.
- WGE 0.49.0: эндшпильная стратегия, профилактика угроз и прогноз тихих атак противника, тактическая оценка, безопасность короля, планы миттельшпиля, однофакторное автономное обучение и экспериментальный репертуар Alien Gambit
- WGE 0.54.0 Capture-Recapture Extension: в поиске ограниченно продлевает ветку взятия, только если после него у соперника существует легальное ответное взятие на том же поле. Это помогает не обрывать размен на горизонте поиска; расширение ограничено одним дополнительным полуходом на линию, глубиной до 4 и общим бюджетом расширений. Диагностика: `recaptureExtensions` и `recaptureExtensionSamples`. Это не полный расчёт всех разменов и не гарантия оценки жертвы.
- Root safety audit проверяет состояние фигур до хода, после него, после forcing-ответа противника, нашего ответа и следующего forcing-ответа противника (до четырёх полуходов). Учитывает легальных атакующих и защитников, связанные фигуры, шахи, взятия, новые угрозы и чистый материальный баланс разменов. Ветви ограничены по числу для контроля стоимости поиска; тихие продолжения и все возможные ветви не перебираются, поэтому это эвристическая проверка, а не полный доказательный поиск.
- Defensive Structure Profile выявляет фигуры, которые являются единственными защитниками нескольких атакованных целей, взаимную поддержку фигур и скрытые линии ладей/слонов/ферзей за единственным блокером. Потеря ключевого защитника и открытие скрытой линии добавляют штраф к root move ordering. Диагностика доступна через `WGE.analyzeDefensiveStructure(fen, color)`; это геометрическая и тактическая эвристика, а не полный расчёт всех последствий ухода фигуры.

- Endgame Intelligence (0.45.0) оценивает активность короля, прямую/дистанционную оппозицию, пешечное большинство на флангах, связанные и внешние проходные пешки, поддержку королём и блокаду проходной. Диагностика доступна через `WGE.analyzeEndgamePlan(fen)`. Это позиционная эвристика, а не таблицы окончаний: точные форсированные выигрыши/ничьи требуют tablebases или более глубокого поиска. Также оценивает доступ короля к ключевым полям перед проходными пешками с учётом дистанции до короля соперника и темпа хода. Это приближённая эвристика, не доказательство форсированной победы.
- Checking Queen Tempo Audit выявляет шахи ферзём, на которые легальный пешечный ответ одновременно перекрывает линию шаха и нападает на ферзя. Такие ходы получают штраф в root move ordering; дебютная книга не фиксирует движок на таком продолжении, если доступна другая книжная альтернатива. Диагностика: `WGE.analyzeCheckingMove(fen, move)`. Это узкая эвристика против потери темпа, а не запрет шахов: тактические исключения должен подтверждать поиск.
- Prophylactic Threat Forecast перебирает легальные ответы противника после каждого root-кандидата, ищет новые атаки на фигуры, новые связки и шахи, затем проверяет самые опасные варианты легальными атакующими/защитниками. Результат доступен через `WGE.analyzeProphylaxis(fen, move)`; при пропуске move анализируется гипотетический ход противника. Детально проверяются не более пяти самых перспективных угроз, поэтому это ограниченный прогноз, а не полный поиск всех тихих планов.
- Анализ партий: дебютная теория, классификация ошибок и ориентировочная самооценка качества игры
- WGE Arena: WGE vs WGE или WGE (белые) vs Stockfish 19 Lite (чёрные)

## Запуск

Скачайте репозиторий и откройте `index.html` в браузере. Для публикации через GitHub Pages выберите ветку `main` и папку `/ (root)` в Settings → Pages.

## Stockfish

В арене используется Stockfish.js 19.0.2, Lite single-threaded WASM-сборка движка Stockfish 19 (около 1,8 МБ). Это облегчённая сборка, заметно слабее полной версии Stockfish; она не называется Stockfish 19.3. Файлы движка загружаются с jsDelivr при первом запуске режима, поэтому для игры против Stockfish нужен интернет. Однопоточная сборка не требует COOP/COEP-заголовков. Stockfish.js и Stockfish распространяются по GNU GPL v3; см. [проект Stockfish.js](https://github.com/nmrugg/stockfish.js) и [лицензию Stockfish](https://github.com/official-stockfish/Stockfish/blob/master/Copying.txt).


## Multi-teacher learning

- `engine/teacher-library.js` imports PGN games with source attribution for Stockfish 19, Mittens, and Torch. It resolves SAN to legal WGE moves, records positions, phases, tactical motifs and material commitments, and keeps separate source-specific style summaries.
- `engine/import-teacher-pgn.js` imports a PGN file into `engine/training/teacher-library.json`: `node engine/import-teacher-pgn.js Mittens games.pgn` or `Torch games.pgn`. Up to 100 games / 10 MB per batch are accepted. Unknown or ambiguous sources are rejected rather than guessed.
- Phone-friendly import: open [Import teacher PGNs](https://github.com/Arsenal-eng/WannaChess/actions/workflows/import-teacher-pgn.yml), choose **Run workflow**, select the source, paste the PGN text and run. The workflow validates SAN/legal moves and commits new games to the persistent teacher library. Each submission accepts up to 60 KB of PGN text.
- Imported moves are examples, not target moves. They are not blindly copied into the opening book or evaluation function. Style-aware parameter tuning remains disabled until there is enough independently reviewed material to establish reliable patterns.

## Автономное обучение WGE

- `.github/workflows/wge-autonomous-training.yml` запускает автономный турнир каждые 2 часа и при ручном запуске.
- `engine/autonomous-trainer.js` играет кандидата против текущего Champion, чередуя цвета и фиксированные дебютные позиции.
- Каждый запуск проводит 10 партий; пары используют один дебют с перестановкой цветов. Партия продолжается до объективного завершения/заявляемой ничьей или до 200 полуходов; последний исход отдельно помечается как `max-ply-adjudication`, а не как доказанная теоретическая ничья. Продвижение проверяется последовательным приближённым последовательным тестом W/D/L: гипотезы −5/+5 Elo, alpha=beta=0.05, заранее заданная доля ничьих 80%, минимум 20 и максимум 200 партий. Модель считает результаты отдельных партий независимыми, хотя дебюты и цвета спарены; это внутренний SPRT-style фильтр, не сертифицированный OpenBench тест. Если результат неубедителен к лимиту, кандидат отклоняется, а не объявляется улучшением.
- Это тест изменения относительно текущего Champion, а не абсолютный рейтинг. Фиксированная модель ничьих 80% является допущением; для публикационного рейтинга нужны независимые матчи и отдельный контрольный пул.
- Обучение оптимизирует пять ограниченных множителей оценки: план миттельшпиля, структуру пешек, активность лёгких фигур, тактическую безопасность и укрытие короля.
- Лучшие параметры публикуются в `engine/wge-trained-params.js`; история кандидатов и отчёт хранятся в `engine/training/` и Git-коммитах.
- Это эволюционная настройка эвристик, а не обучение нейросети. Кандидат соревнуется с Champion на фиксированном наборе стартовых позиций.
- Независимый учитель: официальный Stockfish 19 для Linux x86-64 загружается из официального релиза в GitHub Actions и кешируется между запусками. Версия и UCI-анализ проверяются отдельным smoke test.
- Каждый запуск передаёт Stockfish до 24 ожидающих позиций. Для каждой позиции движок сравнивает лучший ход Stockfish с реально сыгранным ходом через отдельные UCI-поиски одинаковой глубины 13.
- Внешняя оценка сохраняется отдельно от самооценки WGE. Stockfish-подтверждённые ошибки могут стать тактическими задачами; повторяющиеся мотивы влияют на выбор следующего однофакторного эксперимента.
- Анализ учителя получает FEN позиции, но не всю историю повторений партии. Поэтому его оценка не заменяет проверку правил ничьей и не используется как единственный критерий продвижения кандидата.
- Stockfish 19 распространяется по GNU GPL v3; исходный официальный релиз: https://github.com/official-stockfish/Stockfish/releases/tag/sf_19.


### Autonomous trainer: controlled parameter experiments

The autonomous trainer now uses one-factor-at-a-time candidate generation: each candidate changes exactly one evaluation multiplier, records the parameter and delta, and is compared in paired games using the same opening with colors reversed. Reports include completed paired-match summaries. This improves attribution and reduces color/opening bias; it is still heuristic parameter tuning, not neural-network training or proof of Elo improvement.



## Benchmark Lab

- Запускайте [WGE Benchmark Lab](https://github.com/Arsenal-eng/WannaChess/actions/workflows/wge-benchmark.yml) через **Run workflow** с телефона: выберите глубину и лимит времени.
- `engine/benchmark.js` прогоняет фиксированный набор из восьми позиций, измеряет узлы, время, достигнутую глубину и NPS, затем сохраняет JSON-отчёт как GitHub Actions artifact.
- Регрессионный workflow дополнительно выполняет короткий benchmark smoke test и сохраняет отчёт. NPS зависит от runner/CPU, версии Node.js и лимитов поиска; это метрика производительности, не Elo.
- SPRT и benchmark не заменяют внешние рейтинговые листы. Для сопоставления с CCRL нужны одинаковые условия, достаточно партий и независимый контрольный набор.


- WGE 0.55.0 Exchange-Aware Quiescence: взятия в quiescence сортируются с учётом SEE. Явно проигрышное взятие может быть отсечено только при одновременном выполнении консервативной delta-границы и отрицательного legal-SEE; легальные размены учитывают связанные фигуры и ограничения короля. Отсечение отключено при шахе, превращении и взятиях с шахом. Диагностика: `quiescenceSeePruned`, `quiescenceSeeSamples`; публичный `analyzeQuiescence()` позволяет проверять поведение отдельно.

- WGE 0.56.0 Zwischenzug Quiescence: quiescence дополняет тихие форсирующие ходы поиском промежуточного темпа против фигуры, которая сама атакует нашу ценную фигуру. Учитываются и пешечные атакующие, не только ферзи/ладьи. Расширение ограничено двумя такими ходами на узел и глубиной qsearch до 3; полный поиск проверяет, работает ли идея тактически. Диагностика: `quiescenceIntermezzoMoves`, `quiescenceIntermezzoSamples`, API `analyzeZwischenzugTargets(fen, move)`.

## WGE 0.51 · Tactical Exposure Extension

- Root search now extends lines when a moved knight, bishop, rook or queen can be legally captured for a positive static-exchange gain.
- Thresholds are piece-sensitive: 180 cp for knights/bishops, 250 cp for rooks and 500 cp for queens. Every qualifying exposure receives at most one extra ply; the search then tests the opponent's legal capture and any continuation within the normal extension budget.
- This is a search extension, not a prohibition on sacrifices. The continuation still decides whether compensation justifies the material loss.
- Regression coverage includes a knight moving onto a square controlled by an enemy knight, alongside the existing rook and queen exposure cases.
- Quiescence now also examines a small bounded set of quiet forcing moves: newly created queen/rook attacks and deflections of sole defenders. This improves coverage of zwischenzug-style ideas without expanding every quiet move.


## WGE 0.52 · Search-Tree Tactical Exposure

- Tactical exposure is now checked below the root as well as at the root. At shallow search nodes, if a move leaves a knight, bishop, rook or queen on a square attacked by the opponent, the engine verifies whether a legal capture has a positive static-exchange gain.
- A qualifying move receives one extra ply, subject to the existing per-line extension budget. This is deliberately bounded to avoid uncontrolled search growth.
- Search results expose `tacticalExposureExtensions` and a capped `tacticalExposureSamples` list for diagnostics. Root-only exposure reporting remains available separately.
- Regression tests cover a non-root knight move that walks onto a square where it can be legally captured.


## WGE 0.53 · Defensive Structure Awareness

- Root move ordering now audits whether a candidate abandons an overloaded key defender, breaks mutual piece support, or opens a latent enemy slider line onto a valuable target.
- Structural concessions receive a bounded ordering penalty only. They are never illegal-move filters and the full search can still choose them when tactics justify the cost.
- Search results expose `rootDefensiveStructureAudits`; the public `analyzeDefensiveStructureMove(fen, move)` API reports the same structural deltas for move review.
- Regression tests cover legal/illegal candidate handling, bounded penalties and quiet opening moves.


## Albin Countergambit repertoire expansion

WGE's Black opening book now includes a deeper Albin Countergambit tree (D08-D09): the main ...Nge7 development plan and ...Ng6/...Ngxe5 pawn recovery, Nbd2 and a3 setups, the Spassky Variation, the Lasker Trap motif, and declined-gambit branches after 3.Nc3 and 3.Nf3. These are opening-book preferences, not an engine claim that every stored continuation is objectively best. Regression tests replay the critical branches and verify that the expected book replies are recognized.


## WGE 0.57 · Legal Tactical Motif Recognition

- Tactical motif reporting now validates target attacks through legal capture tests. Pinned attackers and pieces whose capture would expose their own king are excluded from fork/discovered-attack evidence.
- Fork reports distinguish king-and-piece and double-valuable motifs, expose the legal target squares, and mark whether the motif is confirmed by at least one legal attack.
- The new regression suite checks a knight fork against king and queen, verifies legal-attack confirmation, and rejects illegal candidate moves. Motif labels remain search-ordering/diagnostic evidence, not proof that the target can be won after the opponent's best reply.



## WGE Learning Core 1.0

- Autonomous training now fingerprints the engine and training source files. A candidate is tied to that fingerprint and engine version; when either changes, the in-progress candidate is archived instead of mixing results from different engine generations.
- Each training game contributes up to four spread-out positions (plies 8, 24, 40 and 56), rather than only two fixed samples. The bounded memory remains capped and deduplicates position IDs.
- Review batches are selected with deterministic phase, actor and game diversity, reducing the chance that one long game or one position type dominates a batch. Up to 32 positions are reviewed per run by WGE and, when configured, Stockfish 19.
- Parameter focus now requires repeated Stockfish-confirmed evidence (minimum six motif observations) before a motif influences the next candidate's parameter focus. Candidate promotion remains controlled by the independent paired-game SPRT; tactical exams and pattern counts cannot promote a candidate.
- Reports now include source fingerprint, engine version, commit provenance, candidate archival status, sample coverage by phase/actor, and the evidence-backed adaptive focus list.
- This is a more disciplined classical-engine training loop, not neural-network or NNUE training. It improves data selection and experiment hygiene; strength gains still require independent tournament evidence.

## WGE 0.60 · Middlegame Plan Diversity

- Adds strategic-plan labels for central pawn breaks, central control, space expansion, outpost occupation, rook activity, king safety, minor development, and piece manoeuvres.
- Reconstructs recent plan labels from supplied game history. In middlegame positions only, if the best quiet move repeats a recent plan, WGE checks up to two alternative quiet plans with a full-window search.
- A different plan is selected only when its verified score is within 25 centipawns of the best move and it repeats the plan less often. Captures, checks, positions in check, opening positions, and endgames are excluded from this diversification step.
- Search results expose `strategicVariety`; `analyzeStrategicPlanMove` provides a diagnostic for a candidate move. This is a bounded variety preference, not a strategic evaluation override.

## WGE 0.59 · Evaluated Opening Diversity

- The opening lottery now influences the actual root move: WGE re-searches its selected repertoire candidate with a full window and plays it only when its score is within 55 centipawns of the best searched move.
- A clearly inferior book move is rejected; search-budget exhaustion also falls back to the best completed search result. Recent repeated minor-piece moves and immediate backtracks add a small centipawn diversity cost. The root transposition-table entry is updated when a variation is accepted so the displayed principal variation begins with the move actually played. This is controlled variety, not blind randomness.
- Results expose `openingVariety` with the candidate score, best score, centipawn loss, safety margin and acceptance reason. Deterministic `openingRoll` values make the selection reproducible in regression tests.



- WGE 0.58.1 fixes confidence classification for newly created pins: pin diagnostics are numeric, so pin-only motifs now correctly receive the confirmed-motif label. A dedicated regression fixture verifies a rook-line pin created by moving a bishop off the file.

- Root move ordering now evaluates newly created legal forks, discovered attacks, pins, and attacks on overloaded defenders. Motif evidence uses legal attacker/defender checks so pinned pieces are not counted as usable attackers.
- The bounded motif bonus is a move-ordering hint only. It never removes legal moves, declares a sacrifice sound, or overrides the search score. The root result exposes `rootTacticalMotifAudits`, and `analyzeTactics(fen, move)` returns a detailed `tacticalAudit` alongside the earlier motif report.
- Regression tests cover a legal king-and-queen fork, bounded scoring, a quiet non-tactical move, and integration with root search. This remains a tactical heuristic, not a proof of a forced win.


## WGE 0.62 · Mandatory Own-Piece Safety

- Root candidates now reuse a full four-ply safety audit instead of calculating the same audit separately for ordering and search.
- The audit explicitly reports valuable pieces newly exposed immediately after a move, including pieces uncovered when a different friendly piece leaves a file or diagonal.
- When a candidate exposes a valuable piece, suffers a forcing material-loss sequence, or creates a sharp defensive collapse, root search receives one additional ply (bounded to root depths 1–4). This is a search extension, not a move ban: sound sacrifices and forced material concessions remain legal and can still be selected.
- Search results include rootSafetyExtensions and selectedMoveSafety, so the chosen move's own-piece risk and the reason for any extension can be inspected.
- Regression tests include a knight move that uncovers a rook to an enemy rook. The test verifies the rook is identified even though the moved knight is safe, and that root search extends the candidate.
- This improves tactical verification but does not prove complete safety: the audit remains bounded and deeper quiet manoeuvres can still require deeper search.


### WGE 0.71.0: legal self-preservation evaluation
- Tactical safety evaluation now counts legal attackers and legal defenders, so pinned pieces cannot falsely count as protection.
- Shared-defender load is tracked across multiple pressured pieces; one defender is no longer treated as an unlimited resource.
- Sacrifice exposure and root tactical-exposure checks now use legal static-exchange evaluation. The faster geometric SEE remains for inexpensive ordering.
- Added a regression fixture where a rook geometrically defends a queen but is pinned to its king and cannot legally recapture.
- Fixed benchmark runner: production search is the default; reduced-ordering mode requires `--fast true`.
- This corrects evaluation and measurement; it does not establish an Elo rating.


### WGE 0.72.2: bounded branching exchange search
- Replaced greedy least-attacker legal SEE with a bounded minimax exchange tree.
- The exchange evaluator explores alternative legal recaptures, accounts for promotions, allows either side to decline an unfavourable exchange, and conservatively stops local exchange accounting when a check has another legal evasion.
- Search sacrifice-exposure checks and quiescence pruning use the improved evaluator.
- Added regression coverage for multiple recapture candidates, clean captures, and source-position immutability.
- Exchange tree is capped at 24 nodes and 8 recapture plies, with targeted pseudo-move generation and individual legality checks. The more expensive minimax version is used for quiescence pruning; root exposure extensions use a cheaper legal greedy exchange scan to protect search throughput to bound search overhead. It is still a local exchange evaluator, not a substitute for full search of zwischenzugs or positional compensation.


### WGE 0.72.3: clone-free legal attack maps
- Legal attacker and defender checks now reuse the reverse attack map and temporarily move pieces on the board, checking king safety in place and restoring every square.
- This removes repeated full-position cloning from the evaluation's tactical safety profile while preserving pinned-piece legality.


### WGE 0.72.4: pin-ray legality
- Replaced per-attacker board mutation checks with a per-side absolute-pin ray map.
- Pinned pieces may still count as attackers/defenders when the destination remains on the pin ray; moves off the ray are excluded.
- This preserves legal along-the-pin captures while keeping evaluation lightweight.


### WGE 0.72.5: king safety in attack maps
- King attacks/defences now require the destination square to be unattacked after the king captures there. A nearby king cannot be counted as a defender of a piece when the opponent controls the capture square.


### WGE 0.72.6: cached pin maps
- Tactical safety and defensive-structure profiles now build each side's absolute-pin map once per position/profile and reuse it for every pressured target, rather than rescanning the king rays for each piece.


### WGE 0.72.7: shared tactical safety data
- Evaluation now computes both sides' pin maps once per position, shares candidate attack lists between legal filtering and safety scoring, and avoids a separate preliminary ray scan for every pressured piece.


### WGE Stockfish Match Benchmark
- Every scheduled autonomous training run (every two hours) plays four games against the official Stockfish 19 binary. Push-triggered training runs skip these extra matches.
- The four-game block uses two fixed openings and swaps WGE's color within each opening, giving WGE two games as White and two as Black.
- Stockfish searches at fixed depth 10 with one thread and 128 MB hash; WGE uses the same fixed depth-3 / 350 ms training search each run.
- Reports include wins/draws/losses, score percentage, mean plies across completed games, mean plies in WGE losses, color splits, and a rolling-20 / cumulative comparison scoped to the same candidate ID and engine fingerprint.
- Full UCI move lists and final FENs are stored in `engine/training/stockfish-match-history.json` for later review. The match history is diagnostic and does not automatically promote a candidate.
- Four games are a small sample. Use the rolling-20 and longer same-candidate history rather than treating a single batch's average plies as proof of strength.


### WGE 0.74.0: exchange-aware overloaded-defender audit
- Root safety profiling now evaluates captures with the bounded branching legal static-exchange evaluator rather than relying only on the cheapest greedy exchange estimate.
- Detects newly overloaded defenders: one piece that is the sole legal defender of two or more attacked friendly pieces.
- Audits whether the overloaded defender is itself attacked, and applies a bounded centipawn penalty to root candidates that create a new dependency. This affects the searched score, not only move ordering.
- Adds `analyzeOwnPieceSafety(fen, color)` to inspect legal exchange exposure and shared-defender dependencies for either side.
- Regression fixture models a queen as the sole defender of two separately attacked pieces, with an exchange sequence that can deflect the queen and expose the second target.
- The exchange calculation remains local to the contested square; full search is still required to resolve intermezzos, tactical counterplay, and positional compensation.


### WGE 0.74.1: overload-aware search extension
- Root search now spends one additional ply on candidates that create a newly overloaded defender with a meaningful combined target value.
- Diagnostics include the newly overloaded defender and its critical targets, so a tactical deflection is visible rather than buried in a generic safety score.
- Added a forced-root regression where a pawn move opens a rook line and creates a queen-defender overload; the search must flag and extend that candidate.


### WGE 0.77.0: bounded tactical-chain verification

- Adds a bounded minimax audit after risky root candidates. It follows forcing captures, checks, newly created threats and quiet escapes of attacked valuable pieces for up to four additional half-moves with a three-branch beam.
- The leaf score compares net material loss against the position immediately after the candidate move and includes a capped residual own-piece safety risk. A sacrifice that wins material back is therefore not automatically labelled a blunder.
- When the audit confirms a meaningful net loss, a bounded penalty is applied to that root candidate's search score. The audit never bans a legal move.
- Search reports expose `rootTacticalChainAudits`; the public `analyzeTacticalChain(fen, move, options)` API supports direct review.
- The audit is selective and branch-limited. It is not a proof of tactical safety or a replacement for deeper full-width search; branch-pruned lines are labelled selective rather than falsely reported as node-budget truncations; only a genuinely exhausted node budget sets `truncated`. Both selective and incomplete lines are treated as probable rather than proven forced losses. Line diagnostics identify captures, checks, promotions, deflections, zwischenzugs, pins, escapes from attack, and defensive relief. When a line finds material compensation, the generic exposure penalty is reduced so sound sacrifices are not punished twice.


### WGE 0.77.0: Damiano Defense refutation
- Detects the concrete `1.e4 e5 2.Nf3 f6? 3.Nxe5!` tactical pattern at the root.
- Verifies the legal line `...fxe5 Qh5+ g6 Qxe5+ Qe7 Qxh8` before applying a 650cp penalty to `...f6`.
- Exposes `analyzeOpeningTrap(fen, move)` and root diagnostics; includes regression coverage for the full legal sequence and search integration.
