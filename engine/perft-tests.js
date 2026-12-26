import { WGE } from './wge.js';
import { directlyPunishedHangingPiece } from './wge-worker.js';
import { trainingGameSetup, trainingGameTerminalStatus, shouldSampleTrainingPosition, TRAINING_MAX_PLIES } from './training-game-setup.js';
import { createTrainingCandidate, focusParametersForPatterns, TRAINABLE_PARAMETER_KEYS } from './training-candidate.js';
import { createLearningMemory, addLearningPositions, getLearningBatch, applyLearningReviews, summarizeLearningMemory } from './training-memory.js';
import { analyzeTacticalLine, buildTacticalDrills } from './tactical-training.js';
import { selectAdaptiveCurriculum, runTacticalCurriculumExam } from './training-curriculum.js';
import { scoreToCentipawns, parseStockfishInfo, classifyTeacherLoss, calculateTeacherLoss } from './stockfish-teacher.js';
import { parseTeacherPgn, createTeacherLibrary, addTeacherGames, summarizeTeacherLibrary } from './teacher-library.js';
import { calculateSprt, sprtCandidateDecision } from './sprt.js';
import { LEARNING_CORE_VERSION, selectDiverseReviewBatch, buildLearningFocus, reconcileTrainingCandidate, summarizeLearningCoverage } from './learning-core.js';
import { stockfishMatchSetup, summarizeStockfishMatches, STOCKFISH_MATCH_GAMES, STOCKFISH_MATCH_DEPTH, STOCKFISH_MATCH_MAX_PLIES } from './stockfish-match.js';

// Canonical Chess Programming Wiki perft positions.
// Counts are leaf nodes at each depth, not cumulative totals.
export const PERFT_CASES = [
  {
    name: 'Start position',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    expected: [20, 400, 8902, 197281]
  },
  {
    name: 'Kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    expected: [48, 2039, 97862]
  },
  {
    name: 'Position 3: en-passant and rook ending',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    expected: [14, 191, 2812]
  },
  {
    name: 'Position 4: promotions and discovered checks',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    expected: [6, 264, 9467]
  },
  {
    name: 'Position 5: tactical middlegame',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    expected: [44, 1486, 62379]
  },
  {
    name: 'Position 6: middlegame',
    fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    expected: [46, 2079, 89890]
  }
];

function requireTest(condition, message) {
  if (!condition) throw new Error('WGE test failed: ' + message);
}

export function runPerftSuite(engine = WGE) {
  const results = [];
  for (const test of PERFT_CASES) {
    const actual = [];
    for (let depth = 1; depth <= test.expected.length; depth++) {
      actual.push(engine.perft(engine.position(test.fen), depth));
    }
    const passed = actual.every((count, i) => count === test.expected[i]);
    results.push({ name: test.name, expected: test.expected, actual, passed });
    requireTest(passed, test.name + ': expected ' +
      test.expected.join('/') + ', received ' + actual.join('/'));
  }
  return results;
}

export function runSpecialMoveTests(engine = WGE) {
  const uciMoves = fen => engine.legalMoves(fen).map(move => move.uci);

  const castleFen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const castleMoves = uciMoves(castleFen);
  requireTest(castleMoves.includes('e1g1'), 'white kingside castling is missing');
  requireTest(castleMoves.includes('e1c1'), 'white queenside castling is missing');

  const attackedCastleFen = 'r3k2r/8/8/8/8/5r2/8/R3K2R w KQkq - 0 1';
  const attackedCastleMoves = uciMoves(attackedCastleFen);
  requireTest(!attackedCastleMoves.includes('e1g1'),
    'castling through an attacked f1 square must be illegal');

  const legalEpFen = '7k/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
  requireTest(uciMoves(legalEpFen).includes('e5d6'),
    'legal en-passant capture e5d6 is missing');

  const pinnedEpFen = 'k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
  requireTest(!uciMoves(pinnedEpFen).includes('e5d6'),
    'en-passant exposing the king to a rook must be illegal');

  const promotionFen = '7k/P7/8/8/8/8/8/7K w - - 0 1';
  const promotionMoves = uciMoves(promotionFen);
  for (const suffix of ['q', 'r', 'b', 'n']) {
    requireTest(promotionMoves.includes('a7a8' + suffix),
      'promotion to ' + suffix + ' is missing');
  }

  return {
    passed: true,
    checks: [
      'both castling sides',
      'castling through check rejected',
      'legal en-passant',
      'en-passant discovered-check rejection',
      'all four promotion choices'
    ]
  };
}


export function runGameStatusTests(engine = WGE) {
  const start='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const illegalKingCapture='4k3/8/8/8/8/8/8/K3R3 w - - 0 1';
  requireTest(!engine.legalMoves(illegalKingCapture).some(move=>move.uci==='e1e8'),
    'pseudo-legal generation never emits a move that captures the enemy king');
  const half50='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 100 51';
  const half75='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 150 76';
  const mate75='7k/6Q1/6K1/8/8/8/8/8 b - - 150 1';
  const stalemate='7k/5Q2/6K1/8/8/8/8/8 b - - 150 1';
  const bareKings='7k/8/8/8/8/8/8/7K w - - 0 1';
  const twoKnights='7k/8/8/8/8/8/2N1N3/K7 w - - 0 1';
  const pinnedEp='4r1k1/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
  const pinnedEpWithoutTarget=pinnedEp.replace('d6','-');
  const cases=[
    ['ordinary position',engine.gameStatus(start).status==='ongoing'],
    ['threefold repetition is claimable, not automatic',engine.gameStatus(start,[start,start]).claimableDraws.includes('threefold-repetition')&&!engine.gameStatus(start,[start,start]).terminal],
    ['fivefold repetition is automatic',engine.gameStatus(start,[start,start,start,start]).reason==='fivefold-repetition'],
    ['50-move rule is claimable',engine.gameStatus(half50).claimableDraws.includes('fifty-move-rule')&&!engine.gameStatus(half50).terminal],
    ['75-move rule is automatic',engine.gameStatus(half75).reason==='seventy-five-move-rule'],
    ['checkmate takes precedence over 75-move rule',engine.gameStatus(mate75).status==='checkmate'],
    ['stalemate takes precedence over 75-move rule',engine.gameStatus(stalemate).status==='stalemate'],
    ['bare kings are insufficient material',engine.gameStatus(bareKings).reason==='insufficient-material'],
    ['two knights versus a bare king is a dead position',engine.gameStatus(twoKnights).reason==='insufficient-material'],
    ['pinned en-passant pawn does not prevent threefold identity',engine.gameStatus(pinnedEp,[pinnedEpWithoutTarget,pinnedEpWithoutTarget]).claimableDraws.includes('threefold-repetition')],
    ['root search stops at automatic 75-move draw',engine.bestMove(half75,{depth:2,timeMs:1000,maxNodes:20000,useBook:false}).move===null],
    ['root search can still choose mate instead of claiming 50 moves',engine.bestMove('7k/5Q2/6K1/8/8/8/8/8 w - - 100 1',{depth:2,timeMs:1500,maxNodes:30000,useBook:false}).score>29000]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name)};
}


export function runMaterialStrategyTests(engine = WGE) {
  const ahead='7k/p7/8/8/8/8/7K/R7 w - - 0 1';
  const behind='q6k/p7/8/8/8/8/7K/R7 w - - 0 1';
  const equal='7k/8/8/8/8/8/7K/r5R1 w - - 0 1';
  const aheadResult=engine.analyzeExchangeStrategy(ahead,'a1a7');
  const behindResult=engine.analyzeExchangeStrategy(behind,'a1a7');
  const equalResult=engine.analyzeExchangeStrategy(equal,'g1a1');
  const cases=[
    ['material lead activates simplification preference',!!aheadResult&&aheadResult.mode==='simplify'&&aheadResult.materialBalance>=300&&aheadResult.orderBonus>0],
    ['material deficit activates complication preference',!!behindResult&&behindResult.mode==='complicate'&&behindResult.materialBalance<=-300&&behindResult.orderBonus<0],
    ['equal material keeps neutral exchange policy',!!equalResult&&equalResult.mode==='neutral'&&equalResult.orderBonus===0],
    ['exchange diagnostics do not mutate static evaluation',(()=>{
      const before=engine.evaluate(engine.position(ahead));
      engine.analyzeExchangeStrategy(ahead,'a1a7');
      const after=engine.evaluate(engine.position(ahead));
      return before===after;
    })()]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{ahead:aheadResult,behind:behindResult,equal:equalResult}};
}

export function runPositionalExchangeTests(engine = WGE) {
  const central='7k/8/8/8/q7/8/8/R6K w - - 0 1';
  const corner='q6k/8/8/8/8/8/8/R6K w - - 0 1';
  const centralIntel=engine.analyzeExchangeStrategy(central,'a1a4');
  const cornerIntel=engine.analyzeExchangeStrategy(corner,'a1a8');
  const cases=[
    ['PEI exposes activity, structure and phase diagnostics',
      !!centralIntel&&Number.isFinite(centralIntel.positionalDelta)&&
      Number.isFinite(centralIntel.pawnStructureDelta)&&Number.isFinite(centralIntel.phaseChange)],
    ['a centrally placed queen receives a stronger exchange priority than an edge queen',
      !!centralIntel&&!!cornerIntel&&centralIntel.victimActivity>cornerIntel.victimActivity&&
      centralIntel.positionalDelta>cornerIntel.positionalDelta],
    ['PEI ordering adjustment stays within its documented bound',
      !!centralIntel&&Math.abs(centralIntel.positionalDelta)<=1800]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{central:centralIntel,corner:cornerIntel}};
}

export function runDefensiveTacticalTests(engine = WGE) {
  const counterThreat='q6k/8/8/8/8/1n6/8/R6K w - - 0 1';
  const noPressure='7k/8/8/8/8/8/8/R6K w - - 0 1';
  const extensionFen='r6k/8/8/8/4B3/8/8/Q6K w - - 0 1';
  const extensionSearch=engine.bestMove(extensionFen,{depth:2,timeMs:1500,maxNodes:50000,useBook:false,searchMoves:['e4c6']});
  const report=engine.analyzeDefenseThreats(counterThreat);
  const quiet=engine.analyzeDefenseThreats(noPressure);
  const hasRookQueenThreat=report.threats.some(item=>
    item.defender==='a1'&&item.piece==='r'&&item.pressureSource==='b3'&&
    item.target==='a8'&&item.targetPiece==='q');
  const cases=[
    ['detects a pressured rook counterattacking an enemy queen',hasRookQueenThreat],
    ['marks concrete counter-threat positions as extension-eligible',report.extensionEligible===true],
    ['does not invent a counter-threat when the rook is not attacked',quiet.extensionEligible===false&&quiet.threats.length===0],
    ['search actually uses the bounded extension after a counter-threat is created',extensionSearch.defenseExtensions>0&&extensionSearch.depth>=2],
    ['diagnostic reports do not mutate the source position',engine.toFEN(engine.position(counterThreat))===counterThreat]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:report};
}


export function runSafeMinorMobilityTests(engine = WGE) {
  const safeFen='r6k/8/8/8/3N4/8/8/7K w - - 0 1';
  const unsafeFen='4r2k/8/8/8/3N4/8/8/7K w - - 0 1';
  const defendedFen='4r2k/8/8/8/3N4/8/8/4R2K w - - 0 1';
  const findKnight=fen=>engine.analyzeMinorActivity(fen).pieces.find(piece=>piece.square==='d4');
  const safe=findKnight(safeFen),unsafe=findKnight(unsafeFen),defended=findKnight(defendedFen);
  const attackParity=[
    safeFen,unsafeFen,defendedFen,
    engine.startFEN,
    'r1bqk2r/pp1n1ppp/2p1pn2/2bp4/2BPP3/2N2N2/PPP2PPP/R1BQ1RK1 w kq - 0 8',
    '8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1'
  ].map(fen=>engine.analyzeMinorActivityAttackParity(fen));
  const before=engine.toFEN(engine.position(defendedFen));
  engine.analyzeMinorActivity(defendedFen);
  const after=engine.toFEN(engine.position(defendedFen));
  const cases=[
    ['safe destinations score higher than exposed destinations',safe.raw===8&&safe.unsafe===0&&safe.weighted>unsafe.weighted],
    ['undefended enemy attacks are identified as unsafe squares',unsafe.unsafe>=2&&unsafe.weighted<unsafe.raw],
    ['friendly-defended attacked squares retain partial mobility value',defended.defended>=2&&defended.weighted>unsafe.weighted],
    ['combined attack scan exactly matches legacy attack checks across all board squares',
      attackParity.every(item=>item.passed&&item.mismatches===0)],
    ['minor-activity diagnostics do not mutate the source position',before===after]
  ];
  for(const [name,passed] of cases)if(!passed)throw new Error('WGE test failed: '+name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{safe,unsafe,defended,attackParity}};
}

export function runPawnStructureTests(engine = WGE) {
  const doubledFen='7k/8/8/8/8/3P4/3P4/7K w - - 0 1';
  const isolatedFen='7k/8/8/8/8/8/P6P/7K w - - 0 1';
  const connectedFen='7k/8/8/8/3PP3/8/8/7K w - - 0 1';
  const doubled=engine.analyzePawnStructure(doubledFen).white;
  const isolated=engine.analyzePawnStructure(isolatedFen).white;
  const connected=engine.analyzePawnStructure(connectedFen).white;
  const before=engine.toFEN(engine.position(connectedFen));
  engine.analyzePawnStructure(connectedFen);
  const after=engine.toFEN(engine.position(connectedFen));
  const cases=[
    ['detects doubled pawns on the same file',doubled.doubled===1&&doubled.score===-38],
    ['detects isolated pawns without adjacent-file support',isolated.isolated===2&&isolated.islands===2&&isolated.score===-28],
    ['counts separated pawn groups as distinct islands',isolated.islands===2&&doubled.islands===1],
    ['rewards a connected pawn chain',connected.connected===2&&connected.score===14],
    ['evaluation prefers the connected structure to doubled and isolated pawns',
      engine.evaluate(engine.position(connectedFen))>engine.evaluate(engine.position(doubledFen))&&
      engine.evaluate(engine.position(connectedFen))>engine.evaluate(engine.position(isolatedFen))],
    ['pawn-structure diagnostics do not mutate the source position',before===after],
    ['returns independent white and black structure profiles',
      engine.analyzePawnStructure(connectedFen).white.color==='w'&&
      engine.analyzePawnStructure(connectedFen).black.color==='b']
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{doubled,isolated,connected}};
}

export function runEndgameIntelligenceTests(engine = WGE) {
  const passerFen='7k/8/8/8/3PP3/8/8/4K3 w - - 0 1';
  const oppositionFen='8/8/4k3/8/4K3/8/8/8 w - - 0 1';
  const centralKingFen='7k/8/8/8/4K3/8/8/8 w - - 0 1';
  const cornerKingFen='7k/8/8/8/8/8/8/K7 w - - 0 1';
  const keyAccessFen='7k/8/8/4P3/4K3/8/8/8 w - - 0 1';
  const deniedKeyAccessFen='4k3/8/8/4P3/4K3/8/8/8 b - - 0 1';
  const passers=engine.analyzeEndgamePlan(passerFen);
  const opposition=engine.analyzeEndgamePlan(oppositionFen);
  const central=engine.analyzeEndgamePlan(centralKingFen).white;
  const corner=engine.analyzeEndgamePlan(cornerKingFen).white;
  const keyAccess=engine.analyzeEndgamePlan(keyAccessFen).white;
  const deniedKeyAccess=engine.analyzeEndgamePlan(deniedKeyAccessFen).white;
  const before=engine.toFEN(engine.position(passerFen));
  engine.analyzeEndgamePlan(passerFen);
  const after=engine.toFEN(engine.position(passerFen));
  const cases=[
    ['detects two passed pawns in a connected pair',passers.white.passedPawns.length===2&&passers.white.connectedPassers>0],
    ['recognizes the side not to move as holding direct opposition',opposition.black.opposition>0&&opposition.white.opposition<0],
    ['rewards a centralized king over a corner king',central.kingActivity>corner.kingActivity],
    ['identifies king access to a passed-pawn key square',keyAccess.keySquareAccess>0&&keyAccess.keySquareDetails[0].keySquares.length===3],
    ['does not award key-square access when the enemy king wins the race',deniedKeyAccess.keySquareAccess===0],
    ['reports pawn-ending phase correctly',passers.pawnEnding&&passers.phase.phase===0],
    ['returns finite bounded endgame scores',Number.isFinite(passers.white.score)&&Math.abs(passers.white.score)<500],
    ['does not mutate source position',before===after]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{passers:passers.white,opposition:opposition.black}};
}

export function runLegalTacticalStatusTests(engine = WGE) {
  const hangingFen='k7/8/5n2/3Q4/8/8/8/7K w - - 0 1';
  const defendedFen='k7/8/5n2/3Q4/8/8/8/3R3K w - - 0 1';
  const pinnedFen='4k3/4b3/3Q4/8/8/8/8/4R2K w - - 0 1';
  const findQueen=fen=>engine.analyzeTacticalStatus(fen).pressured.find(x=>x.square==='d5'||x.square==='d6');
  const hanging=findQueen(hangingFen);
  const defended=findQueen(defendedFen);
  const pinned=findQueen(pinnedFen);
  const before=engine.toFEN(engine.position(defendedFen));
  engine.analyzeTacticalStatus(defendedFen);
  const after=engine.toFEN(engine.position(defendedFen));
  const cases=[
    ['detects a legal knight capture against a queen',!!hanging&&hanging.attackers.some(x=>x.square==='f6')],
    ['reports an undefended queen with the correct status',!!hanging&&hanging.defenderCount===0&&hanging.balance>0&&hanging.status==='undefended'],
    ['recognizes a legal rook defender',!!defended&&defended.defenders.some(x=>x.square==='d1')],
    ['does not count a pinned bishop as a legal attacker',!pinned||!pinned.attackers.some(x=>x.square==='e7')],
    ['tactical diagnostics do not mutate the source position',before===after],
    ['reports piece identity and pressure counts',!!defended&&defended.piece==='q'&&defended.attackerCount===1&&defended.defenderCount>=1]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{hanging,defended,pinned}};
}

export function runMiddlegameSafetyTests(engine = WGE) {
  const hangingQueen='7k/8/8/5n2/3Q4/8/8/7K w - - 0 1';
  const safeQueen='7k/8/8/5n2/8/3Q4/8/7K w - - 0 1';
  const centralKing='r2qk2r/8/8/8/8/8/5PPP/R2QK2R w KQkq - 0 1';
  const castledKing='r2qk2r/8/8/8/8/8/5PPP/R2Q1RK1 w - - 0 1';
  const hanging=engine.evaluate(engine.position(hangingQueen));
  const safe=engine.evaluate(engine.position(safeQueen));
  const central=engine.evaluate(engine.position(centralKing));
  const castled=engine.evaluate(engine.position(castledKing));
  const cases=[
    ['penalizes an undefended queen under a legal knight attack',safe>hanging],
    ['prefers a sheltered castled king to an exposed central king in the middlegame',castled>central],
    ['keeps castling legal in the opening',engine.legalMoves('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').some(m=>m.uci==='e1g1')],
    ['does not mutate positions during safety evaluation',engine.toFEN(engine.position(hangingQueen))===hangingQueen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{hanging,safe,central,castled}};
}

export function runDynamicPieceSafetyTests(engine = WGE) {
  const hanging='7k/8/8/5n2/3Q4/8/8/7K w - - 0 1';
  const supported='7k/8/8/5n2/3Q4/8/8/3R3K w - - 0 1';
  const report=engine.analyzeTacticalStatus(hanging);
  const queen=report.pressured.find(x=>x.square==='d4');
  const before=engine.evaluate(engine.position(hanging));
  const after=engine.evaluate(engine.position(supported));
  const overloadedFen='r3k3/8/8/7b/N2Q4/8/8/3R3K w - - 0 1';
  const dependency=engine.analyzeOwnPieceSafety(overloadedFen,'w').w;
  const queenDependency=dependency.defensiveStructure.overloadedDefenders.find(x=>x.square==='d4');
  const dependencyTargets=queenDependency?.criticalTargets.map(x=>x.square)||[];
  const overloadCreatedFen='r3k3/8/1p6/P6b/N2Q4/8/8/3R3K w - - 0 1';
  const overloadSearch=engine.bestMove(overloadCreatedFen,{
    depth:1,maxDepth:1,maxNodes:120000,timeMs:3500,useBook:false,
    searchMoves:['a5b6']
  });
  const overloadExtension=overloadSearch.rootSafetyExtensions.find(x=>x.move==='a5b6');
  const cases=[
    ['recognizes an undefended queen under knight attack',!!queen&&queen.status==='undefended'],
    ['supported queen is evaluated better than hanging queen',after>before],
    ['diagnostic retains attacker identities',!!queen&&queen.attackers.some(x=>x.square==='f5'&&x.piece==='n')],
    ['detects one queen as the sole defender of two separately attacked pieces',
      !!queenDependency&&dependencyTargets.includes('d1')&&dependencyTargets.includes('a4')],
    ['exchange-aware audit identifies the rook capture as materially profitable',
      dependency.profile.items.some(x=>x.square==='d1'&&x.captureGain>0)],
    ['search extends a move that creates a newly overloaded queen defender',
      overloadSearch.depth>=1&&!!overloadExtension&&
      overloadExtension.newlyOverloadedDefenders.some(x=>x.square==='d4')],
    ['evaluation does not mutate position',engine.toFEN(engine.position(hanging))===hanging]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{hanging:before,supported:after,queen,dependency:queenDependency,overloadExtension}};
}

export function runQueenExposureExtensionTests(engine = WGE) {
  const exposedQueenFen='4k3/8/5n2/8/6Q1/8/8/4K3 w - - 0 1';
  const hanging=engine.bestMove(exposedQueenFen,{
    depth:1,timeMs:1400,maxNodes:40000,useBook:false,searchMoves:['g4h5']
  });
  const exposedRookFen='4k3/8/5n2/6R1/8/8/8/4K3 w - - 0 1';
  const hangingRook=engine.bestMove(exposedRookFen,{
    depth:1,timeMs:1400,maxNodes:40000,useBook:false,searchMoves:['g5h5']
  });
  const exposedMinorFen='4k3/6n1/8/8/8/4N3/8/4K3 w - - 0 1';
  const hangingMinor=engine.bestMove(exposedMinorFen,{
    depth:1,timeMs:1400,maxNodes:40000,useBook:false,searchMoves:['e3f5']
  });
  const safe=engine.bestMove(exposedQueenFen,{
    depth:1,timeMs:1400,maxNodes:40000,useBook:false,searchMoves:['g4f5']
  });
  const cases=[
    ['extends search when a queen move allows a profitable legal capture',
      hanging.majorPieceExposureExtensions.some(x=>x.move==='g4h5'&&x.piece==='q'&&x.extraPlies===2)],
    ['extends a rook exposed to a profitable minor-piece capture',
      hangingRook.majorPieceExposureExtensions.some(x=>x.move==='g5h5'&&x.piece==='r'&&x.extraPlies===1)],
    ['extends a knight move that walks into a legal profitable capture',
      hangingMinor.majorPieceExposureExtensions.some(x=>x.move==='e3f5'&&x.piece==='n'&&x.extraPlies===2)],
    ['reports the queen sacrifice in post-search diagnostics',
      !!hanging.sacrifice&&hanging.sacrifice.sacrificeCp>=500],
    ['does not extend a queen move that is not profitably capturable',
      !safe.majorPieceExposureExtensions.some(x=>x.move==='g4f5')],
    ['completes both bounded searches',hanging.depth>=1&&safe.depth>=1],
    ['does not mutate the source position',
      engine.toFEN(engine.position(exposedQueenFen))===exposedQueenFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{hanging,hangingRook,hangingMinor,safe}};
}

export function runCheckingQueenTempoTests(engine = WGE) {
  const chasedFen='4k3/6p1/8/8/7Q/8/8/K7 w - - 0 1';
  const chased=engine.analyzeCheckingMove(chasedFen,'h4h5');
  const cases=[
    ['detects a checking queen chased by a pawn that blocks the check',
      !!chased&&chased.penalty>=10000&&chased.pawnChases.some(x=>x.reply==='g7g6')],
    ['reports the checking queen square and legal pawn response',
      !!chased&&chased.checkingQueen==='h5'&&chased.pawnChases[0].queenSquare==='h5'],
    ['does not penalize a non-checking move',engine.analyzeCheckingMove(chasedFen,'h4h3')?.penalty===0],
    ['rejects illegal checking-move diagnostics',engine.analyzeCheckingMove(chasedFen,'h4h9')===null],
    ['does not mutate the source position',engine.toFEN(engine.position(chasedFen))===chasedFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),chased};
}

export function runSearchTreeTacticalExtensionTests(engine = WGE) {
  const fen='4k3/6n1/8/8/8/4N3/8/4K3 w - - 0 1';
  const result=engine.bestMove(fen,{
    depth:3,maxDepth:3,timeMs:2200,maxNodes:70000,useBook:false,
    searchMoves:['e1f1']
  });
  const samples=result.tacticalExposureSamples||[];
  const cases=[
    ['search reaches at least depth two in the restricted legal line',result.depth>=2],
    ['extends a non-root move that leaves a knight legally capturable',
      samples.some(x=>x.move==='g7f5'&&x.piece==='n'&&x.extraPlies===1)],
    ['reports tactical extensions separately from root-only exposure extensions',
      result.tacticalExposureExtensions>=1&&Array.isArray(samples)],
    ['keeps the restricted root move legal',result.move==='e1f1']
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:result};
}

export function runCaptureRecaptureExtensionTests(engine = WGE) {
  const fen='4k3/8/1p6/2p5/1P1P4/8/8/4K3 w - - 0 1';
  const result=engine.bestMove(fen,{
    depth:3,maxDepth:3,timeMs:2400,maxNodes:65000,useBook:false,
    searchMoves:['d4c5']
  });
  const samples=result.recaptureExtensionSamples||[];
  const cases=[
    ['search reaches the forced root capture',result.depth>=2&&result.move==='d4c5'],
    ['detects Black\'s legal pawn recapture on c5',
      samples.some(x=>x.move==='b6c5'&&x.reply==='b4c5'&&x.square==='c5')],
    ['extends the capture branch by one ply to include the recapture',
      samples.some(x=>x.move==='b6c5'&&x.reply==='b4c5'&&x.extraPlies===1)],
    ['reports recapture extensions independently of hanging-piece extensions',
      result.recaptureExtensions>=1&&Array.isArray(samples)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:result};
}

export function runExchangeAwareQuiescenceTests(engine = WGE) {
  const losingCaptureFen='r3k3/p7/8/8/8/8/8/R3K3 w - - 0 1';
  const base=engine.evaluate(engine.position(losingCaptureFen));
  const losing=engine.analyzeQuiescence(losingCaptureFen,base+300,Infinity);
  const checkFen='k3r3/8/8/8/8/8/4Q3/4K3 w - - 0 1';
  const checked=engine.analyzeQuiescence(checkFen,5000,Infinity);
  const cases=[
    ['recognizes a clearly losing rook capture after legal recapture analysis',
      losing.quiescenceSeePruned>0&&losing.quiescenceSeeSamples.some(x=>x.move==='a1a7'&&x.see< -150)],
    ['does not prune captures while the side to move is in check',
      checked.quiescenceSeePruned===0],
    ['reports finite quiescence scores and preserves source FEN',
      Number.isFinite(losing.score)&&losing.fen===losingCaptureFen&&checked.fen===checkFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),losingCapture:losing,checkEvasion:checked};
}

export function runZwischenzugQuiescenceTests(engine = WGE) {
  // The white rook on a1 is attacked by the black b2-pawn. Moving Nc3-e4
  // uncovers Bd4's diagonal attack on that pawn: a quiet intermezzo before
  // White decides whether/how to address the rook threat.
  const fen='r7/8/7k/8/3B4/2N5/1p6/R3K3 w - - 0 1';
  const move=engine.analyzeZwischenzugTargets(fen,'c3e4');
  const q=engine.analyzeQuiescence(fen,-Infinity,Infinity);
  const cases=[
    ['recognizes a quiet move attacking the pawn threatening a rook',
      !!move&&move.targets.some(x=>x.attackerSquare==='b2'&&x.attacker==='p'&&
        x.threatenedPieceSquare==='a1'&&x.threatenedPiece==='r')],
    ['includes the quiet intermezzo in quiescence candidates',
      q.quiescenceIntermezzoMoves>0&&q.quiescenceIntermezzoSamples.some(x=>x.targets.some(y=>y.attackerSquare==='b2'&&y.threatenedPieceSquare==='a1'))],
    ['keeps the quiescence score finite without mutating the position',
      Number.isFinite(q.score)&&q.fen===fen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),move,q};
}

export function runQuietDefensiveEvasionQuiescenceTests(engine = WGE) {
  // Black's queen on f4 is attacked by the white g3-pawn. A quiet queen
  // retreat must be searched by quiescence rather than hidden by stand-pat.
  const fen='4k3/8/8/8/5q2/6P1/8/4K3 b - - 0 1';
  const report=engine.analyzeQuiescence(fen);
  const quietOpening=engine.analyzeQuiescence(engine.startFEN);
  const queenThreat=engine.analyzeDefensiveIntegrity(fen,'b').black.vulnerable
    .find(piece=>piece.square==='f4'&&piece.piece==='q');
  const cases=[
    ['fixture confirms the queen is legally attacked and hanging',!!queenThreat&&queenThreat.risk==='hanging'],
    ['positions without attacked valuable pieces skip the expensive audit',quietOpening.quiescenceDefenseAudits===0],
    ['quiescence runs the selective audit when a valuable piece is attacked',report.quiescenceDefenseAudits>0],
    ['quiescence searches at least one quiet defensive evasion',report.quiescenceDefenseMoves>0],
    ['diagnostic records a queen retreat from the pawn attack',
      report.quiescenceDefenseSamples.some(sample=>sample.move.startsWith('f4')&&
        sample.threats.some(threat=>threat.square==='f4'&&threat.piece==='q'))],
    ['defensive candidate inspection is hard-bounded to sixteen moves',
      report.quiescenceDefenseMaxInspectionsPerNode<=16],
    ['no more than three best defensive evasions enter quiescence',
      report.quiescenceDefenseMaxMovesPerNode<=3],
    ['every selected defensive evasion improves the existing threat',
      report.quiescenceDefenseSamples.every(sample=>sample.improvement>0)],
    ['quiescence returns a finite score without mutating the position',
      Number.isFinite(report.score)&&report.fen===fen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),report,queenThreat};
}

export function runQuietCheckQuiescenceTests(engine = WGE) {
  const fen='6k1/8/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const result=engine.bestMove(fen,{depth:2,timeMs:1800,maxNodes:50000,useBook:false});
  // After the forced king move, Black can play ...Nc6 and newly attack
  // White's queen on d4. This is quiet, but tactically forcing.
  const threatFen='1n2k3/8/8/8/3Q4/8/8/4K3 w - - 0 1';
  const afterKingMove=engine.play(threatFen,'e1f1');
  const threat=engine.analyzeQuiescence(engine.toFEN(afterKingMove));
  const rootThreat=engine.bestMove(threatFen,{
    depth:1,maxDepth:1,timeMs:1200,maxNodes:30000,useBook:false,
    searchMoves:['e1f1']
  });
  const cases=[
    ['search completes with shallow quiet-check quiescence enabled',result.depth>=1],
    ['quiescence search reports a finite score',Number.isFinite(result.score)],
    ['quiescence independently examines a quiet knight move that newly attacks the queen',
      threat.quiescenceThreatMoves>0],
    ['root search completes with the quiet-threat fixture without a full pre-search audit',
      rootThreat.depth>=1&&rootThreat.move==='e1f1']
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:result,quietThreat:threat};
}

export function runMiddlegamePlanTests(engine = WGE) {
  const pairFen='7k/8/8/8/8/8/8/2B1KB1R w - - 0 1';
  const oneFen='7k/8/8/8/8/8/8/2B1K2R w - - 0 1';
  const outpostFen='7k/8/8/3N4/2P5/8/8/7K w - - 0 1';
  const exposedFen='7k/8/8/3N4/8/8/8/7K w - - 0 1';
  const openFen='7k/8/8/8/8/8/8/R6K w - - 0 1';
  const closedFen='7k/8/8/8/8/8/P7/R6K w - - 0 1';
  const pair=engine.analyzeMiddlegamePlan(pairFen).white,one=engine.analyzeMiddlegamePlan(oneFen).white;
  const post=engine.analyzeMiddlegamePlan(outpostFen).white,bare=engine.analyzeMiddlegamePlan(exposedFen).white;
  const open=engine.analyzeMiddlegamePlan(openFen).white,closed=engine.analyzeMiddlegamePlan(closedFen).white;
  const cases=[
    ['recognizes the bishop pair',pair.bishopPair>0&&pair.bishops===2&&one.bishopPair===0],
    ['recognizes a pawn-supported stable knight outpost',post.outposts>bare.outposts],
    ['recognizes an open rook file',open.openRookFiles>closed.openRookFiles],
    ['returns finite bounded strategic scores',Number.isFinite(pair.score)&&Math.abs(pair.score)<500],
    ['does not mutate source position',engine.toFEN(engine.position(outpostFen))===outpostFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{pair,post,open}};
}

export function runOpeningTheoryTests(engine = WGE) {
  const afterD4=engine.play(engine.startFEN,'d2d4');
  const afterD5=engine.play(engine.toFEN(afterD4),'d7d5');
  const queenGambitFen=engine.toFEN(afterD5);
  const theory=engine.openingTheoryMove(queenGambitFen,'c2c4');
  const offBook=engine.openingTheoryMove(queenGambitFen,'g2g3');
  const alienPrefix=['e2e4','c7c6','d2d4','d7d5','b1d2','d5e4','d2e4','g8f6','e4g5','h7h6'];
  let alienFen=engine.startFEN;
  for(const move of alienPrefix) {
    const next=engine.play(alienFen,move);
    if(!next)throw new Error('Invalid Alien Gambit test prefix: '+move);
    alienFen=engine.toFEN(next);
  }
  const alienSacrifice=engine.openingTheoryMove(alienFen,'g5f7');
  const afterSacrifice=engine.play(alienFen,'g5f7');
  const blackRecapture=engine.openingTheoryMove(engine.toFEN(afterSacrifice),'e8f7');
  const afterRecapture=engine.play(engine.toFEN(afterSacrifice),'e8f7');
  const whiteDevelopment=engine.openingTheoryMove(engine.toFEN(afterRecapture),'g1f3');
  const afterNf3=engine.play(engine.toFEN(afterRecapture),'g1f3');
  const blackC5=engine.openingTheoryMove(engine.toFEN(afterNf3),'c6c5');
  const blackBf5=engine.openingTheoryMove(engine.toFEN(afterNf3),'c8f5');
  const openingSearch=engine.bestMove(engine.startFEN,{
    depth:1,timeMs:1200,maxNodes:30000,useBook:true,openingRoll:0
  });
  const cases=[
    ["recognizes a Queen's Gambit move from the opening book",!!theory&&theory.move==='c2c4'&&theory.name.includes('Queen')],
    ['does not label a legal non-book move as theory',offBook===null],
    ['opening book supplies a deterministic preference for tests',openingSearch.openingBookMove==='d2d4'],
    ['opening book does not restrict the root to its selected move',openingSearch.rootMoveCount===20],
    ['recognizes the Alien Gambit knight sacrifice',!!alienSacrifice&&alienSacrifice.name.includes('Alien Gambit')],
    ['keeps the forced king recapture in the Alien Gambit book',!!blackRecapture],
    ['recognizes White\'s developing follow-up after the sacrifice',!!whiteDevelopment],
    ['includes the ...c5 solid defensive resource for Black',!!blackC5&&blackC5.name.includes('c5 solid defense')],
    ['includes the ...Bf5 counterattack for Black',!!blackBf5&&blackBf5.name.includes('Bf5 attack')],
    ['does not mutate the source position',engine.toFEN(engine.position(queenGambitFen))===queenGambitFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{theory,offBook,alienSacrifice,blackC5,blackBf5}};
}


export function runAlbinCountergambitTheoryTests(engine = WGE) {
  const follow=(moves,nextMove)=>{
    let fen=engine.startFEN;
    for(const move of moves) {
      const next=engine.play(fen,move);
      if(!next)throw new Error('Illegal Albin test move: '+move);
      fen=engine.toFEN(next);
    }
    return engine.openingTheoryMove(fen,nextMove);
  };
  const main=follow(['d2d4','d7d5','c2c4','e7e5','d4e5','d5d4','g1f3','b8c6','g2g3'],'g8e7');
  const recovery=follow(['d2d4','d7d5','c2c4','e7e5','d4e5','d5d4','g1f3','b8c6','g2g3','g8e7','f1g2','e7g6','e1g1'],'g6e5');
  const lasker=follow(['d2d4','d7d5','c2c4','e7e5','d4e5','d5d4','e2e3'],'f8b4');
  const spassky=follow(['d2d4','d7d5','c2c4','e7e5','d4e5','d5d4','e2e4'],'b8c6');
  const knightDecline=follow(['d2d4','d7d5','c2c4','e7e5','b1c3'],'e5d4');
  const nf3Decline=follow(['d2d4','d7d5','c2c4','e7e5','g1f3'],'e5e4');
  const a3=follow(['d2d4','d7d5','c2c4','e7e5','d4e5','d5d4','g1f3','b8c6','a2a3'],'g8e7');
  const cases=[
    ['recognizes the main ...Nge7 development plan',!!main&&main.name.includes('Albin')],
    ['memorizes the ...Ng6 and ...Ngxe5 pawn-recovery route',!!recovery&&recovery.name.includes('recovery')],
    ['recognizes the Lasker Trap bishop check',!!lasker&&lasker.name.includes('Lasker Trap')],
    ['recognizes the Spassky Variation',!!spassky&&spassky.name.includes('Spassky')],
    ['covers 3.Nc3 exd4 as a declined gambit branch',!!knightDecline&&knightDecline.name.includes('Declined')],
    ['covers 3.Nf3 e4 as a declined gambit branch',!!nf3Decline&&nf3Decline.name.includes('Declined')],
    ['covers the a3 setup and ...Nge7 response',!!a3&&a3.name.includes('a3 setup')]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{main,recovery,lasker,spassky,knightDecline,nf3Decline,a3}};
}

export function runOpeningIntelligenceTests(engine = WGE) {
  const start=engine.startFEN;
  const developed='rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
  const startPlan=engine.analyzeOpeningPlan(start);
  const developedPlan=engine.analyzeOpeningPlan(developed);
  const cycle=[start];
  for(const move of ['g1f3','g8f6','f3g1','f6g8']) {
    const next=engine.play(cycle[cycle.length-1],move);
    if(!next)throw new Error('Invalid opening-cycle test move: '+move);
    cycle.push(engine.toFEN(next));
  }
  const repeated=engine.bestMove(cycle[4],{
    depth:1,maxDepth:1,timeMs:900,maxNodes:30000,useBook:false,
    history:cycle.slice(0,4),searchMoves:['g1f3','b1c3','d2d4','e2e4']
  });
  const clean=engine.bestMove(start,{
    depth:1,maxDepth:1,timeMs:900,maxNodes:30000,useBook:false
  });
  const cases=[
    ['exposes separate opening profiles for both sides',!!startPlan.white&&!!startPlan.black],
    ['recognizes the initial position as an opening',startPlan.active===true],
    ['recognizes a developed minor piece in the opening',developedPlan.white.developedMinors>startPlan.white.developedMinors],
    ['keeps the opening plan bounded and finite',Number.isFinite(developedPlan.white.score)&&Math.abs(developedPlan.white.score)<200],
    ['infers recent legal moves from FEN history',repeated.openingPlan.recentMoves.some(x=>x.move==='g1f3')],
    ['reports repeated minor-piece moves for diagnostics',repeated.openingRepeatDiagnostics.some(x=>x.move==='g1f3'&&x.repeatCount>0)],
    ['detects a minor piece reversing its own previous development move',(()=>{const backtrack=engine.bestMove(cycle[2],{depth:1,maxDepth:1,timeMs:900,maxNodes:30000,useBook:false,history:cycle.slice(0,2),searchMoves:['f3g1','b1c3','d2d4']});return backtrack.openingRepeatDiagnostics.some(x=>x.move==='f3g1'&&x.reason==='same-piece-backtrack');})()],
    ['does not apply opening repetition penalties outside the opening',clean.openingPlan.active===true&&clean.openingRepeatDiagnostics.length===0]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{start:startPlan,developed:developedPlan,repeated:repeated.openingRepeatDiagnostics}};
}

export function runMandatoryMoveSafetyTests(engine = WGE) {
  // Moving the a4-knight opens the a-file and exposes the rook on a1 to
  // the black rook on a8. The knight's destination itself is not en prise.
  const exposedRookFen='r3k3/8/8/8/N7/8/8/R3K3 w - - 0 1';
  const audit=engine.analyzeMoveSafety(exposedRookFen,'a4b6');
  const exposed=audit?.newlyExposedAfterMove?.find(item=>
    item.square==='a1'&&item.piece==='r');
  const legal=engine.legalMoves(exposedRookFen).some(move=>move.uci==='a4b6');
  const searched=engine.bestMove(exposedRookFen,{
    depth:2,maxDepth:2,timeMs:2200,maxNodes:65000,
    useBook:false,searchMoves:['a4b6']
  });
  const extension=searched.rootSafetyExtensions?.find(item=>item.move==='a4b6');
  const selected=searched.selectedMoveSafety;
  const cases=[
    ['detects a rook exposed by moving a different piece',!!exposed&&exposed.value>=500],
    ['does not require the moved knight itself to be attacked',legal&&audit.move==='a4b6'],
    ['identifies the newly exposed rook square and legal attacker',
      !!exposed&&exposed.attackers.some(attacker=>attacker.square==='a8')],
    ['extends root search when a move exposes valuable material',
      !!extension&&extension.extraPlies===1],
    ['publishes a final safety audit for the selected move',
      !!selected&&selected.move==='a4b6'&&Number.isFinite(selected.penalty)],
    ['safety extension remains an extension, not an illegal-move filter',
      searched.move==='a4b6'&&engine.legalMoves(exposedRookFen).some(move=>move.uci===searched.move)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{audit,extension,selected}};
}

export function runDefensiveStructureMoveAuditTests(engine = WGE) {
  const fen='r3k2r/ppp2ppp/2n1bn2/3qp3/3P4/2N1PN2/PPP2PPP/R2QKB1R w KQkq - 0 1';
  const audit=engine.analyzeDefensiveStructureMove(fen,'d1d2');
  const illegal=engine.analyzeDefensiveStructureMove(fen,'a1a8');
  const start=engine.analyzeDefensiveStructureMove(engine.startFEN,'e2e4');
  const cases=[
    ['returns a structural audit for a legal candidate',!!audit&&audit.move==='d1d2'],
    ['reports bounded non-negative structural ordering penalty',
      !!audit&&Number.isFinite(audit.penalty)&&audit.penalty>=0&&audit.penalty<=18000],
    ['rejects an illegal candidate instead of inventing an audit',illegal===null],
    ['handles a quiet opening move with finite structural metrics',
      !!start&&Number.isFinite(start.penalty)&&Number.isFinite(start.riskDelta)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{audit,start}};
}

export function runBranchingLegalExchangeTests(engine=WGE) {
  const fen='4k3/8/2p1p3/3p4/3R4/2B1B3/8/4K3 w - - 0 1';
  const before=engine.toFEN(engine.position(fen));
  const result=engine.analyzeStaticExchange(fen,'d4d5');
  requireTest(!!result&&Number.isFinite(result.score),
    'returns a finite minimax exchange score when several recaptures are possible');
  requireTest(engine.toFEN(engine.position(fen))===before,
    'exchange analysis does not mutate the source position');
  const simple='4k3/8/8/8/3pR3/8/8/4K3 w - - 0 1';
  const winning=engine.analyzeStaticExchange(simple,'e4d4');
  requireTest(!!winning&&winning.score===100,
    'recognizes a clean rook capture of a pawn with no legal recapture');
  return {passed:true,branching:result,simple:winning};
}

export function runLegalTacticalSafetyTests(engine=WGE) {
  const fen='3rr1k1/8/8/8/8/8/3QR3/4K3 w - - 0 1';
  const report=engine.analyzeTacticalSafety(fen,'w');
  const queen=report.w.vulnerable.find(item=>item.square==='d2');
  requireTest(!!queen,'finds the attacked white queen on d2');
  requireTest(queen.defenders.length===0,
    'does not count the e2 rook as a legal defender while it is pinned to the king');
  const start=engine.analyzeTacticalSafety(engine.startFEN);
  requireTest(Number.isFinite(start.w.risk)&&Number.isFinite(start.b.risk),
    'returns finite safety totals for both sides in the starting position');
  return {passed:true,queen,whiteRisk:report.w.risk,blackRisk:start.b.risk};
}

export function runDefensiveIntegrityTests(engine = WGE) {
  const hangingQueen='7k/8/8/5n2/3Q4/8/8/7K w - - 0 1';
  const defendedQueen='7k/8/8/5n2/3Q4/8/8/3R3K w - - 0 1';
  const pinnedAttacker='4k3/4b3/8/8/3Q4/8/8/4K2R w - - 0 1';
  const before=engine.toFEN(engine.position(hangingQueen));
  const hanging=engine.analyzeDefensiveIntegrity(hangingQueen).white;
  const defended=engine.analyzeDefensiveIntegrity(defendedQueen).white;
  const pinned=engine.analyzeDefensiveIntegrity(pinnedAttacker).white;
  // White queen attacks the black rook, but the black rook still attacks
  // White's rook on a1. A counterattack must not count as a defence.
  const unresolvedCounterFen='r6k/8/8/8/8/1Q6/8/R6K w - - 0 1';
  const unresolvedCounter=engine.analyzeCCT(unresolvedCounterFen);
  const queenCounter=unresolvedCounter.counterattacks.find(x=>x.move==='b3b7');
  const cases=[
    ['detects a legally attacked, undefended queen',hanging.vulnerable.some(x=>x.square==='d4'&&x.risk==='hanging')],
    ['reports a friendly defender on the queen',defended.vulnerable.some(x=>x.square==='d4'&&x.defenders.length>0)],
    ['does not mutate the source position',engine.toFEN(engine.position(hangingQueen))===before],
    ['reports king-zone pressure as a finite count',Number.isFinite(hanging.kingZoneAttacks)&&hanging.kingZoneAttacks>=0],
    ['does not reward a counterattack while the original rook threat remains',!!queenCounter&&queenCounter.attackersHit===0&&queenCounter.unresolved>0],
    ['does not classify the unresolved counterattack as a safe reply',!unresolvedCounter.safeReplies.includes('b3b7')],
    ['returns separate reports for both sides',!!engine.analyzeDefensiveIntegrity(hangingQueen).black]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{hanging,defended,pinned}};
}

export function runTwoPlySafetyAuditTests(engine = WGE) {
  const fen='r6k/8/8/8/8/1Qn5/8/R6K w - - 0 1';
  const before=engine.toFEN(engine.position(fen));
  const child=engine.play(fen,'b3b2');
  const audit=engine.analyzeMoveSafety(fen,'b3b2');
  const replies=engine.legalMoves(child);
  const rookCapture=audit&&audit.responseBranches.find(x=>x.reply==='a8a1');
  const overloaded=engine.analyzeDefensiveStructure('r2q3k/8/8/8/3P4/2B5/8/R6K w - - 0 1','w').w;
  const mutual=engine.analyzeDefensiveStructure('7k/8/8/8/3N4/5N2/8/7K w - - 0 1','w').w;
  const latent=engine.analyzeDefensiveStructure('r6k/8/8/8/R7/8/8/Q6K w - - 0 1','w').w;
  const cases=[
    ['audits the position immediately after our move',!!audit&&audit.afterMove&&Number.isFinite(audit.afterMove.risk)],
    ['counts every legal opponent reply',!!audit&&audit.replyCount===replies.length&&audit.replyCount>0],
    ['examines forcing opponent replies and our tactical responses',!!audit&&audit.examinedReplies>0&&audit.examinedResponses>0],
    ['finds the queen recapture after the rook counter-capture',!!rookCapture&&rookCapture.bestResponse==='b2a1'],
    ['recognizes the equal rook exchange instead of calling it a hanging rook',!!rookCapture&&rookCapture.materialLost===0],
    ['records the follow-up audit layer after our response',!!rookCapture&&Array.isArray(rookCapture.followupBranches)&&Number.isFinite(audit.examinedFollowups)],
    ['records any selected fourth half-move as a legal reply',!!rookCapture&&(!rookCapture.worstFollowup||engine.legalMoves(engine.play(engine.play(child,rookCapture.reply),rookCapture.bestResponse)).includes(rookCapture.worstFollowup))],
    ['reports bounded branch truncation',typeof audit.truncated==='boolean'],
    ['detects one bishop overloaded as sole defender of two attacked pieces',overloaded.overloadedDefenders.some(x=>x.square==='c3'&&x.criticalTargets.length>=2)],
    ['detects mutual support between connected minor pieces',mutual.mutualSupportPairs.some(x=>x.a==='d4'&&x.b==='f3')],
    ['detects a latent rook line behind a single friendly blocker',latent.latentLineThreats.some(x=>x.attacker==='a8'&&x.blocker.square==='a4'&&x.target==='a1')],
    ['does not mutate the source position',engine.toFEN(engine.position(fen))===before],
    ['rejects illegal candidate moves',engine.analyzeMoveSafety(fen,'a1a9')===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),audit};
}

export function runProphylacticThreatForecastTests(engine = WGE) {
  const fen='8/7k/8/2n5/8/8/PQ6/7K w - - 0 1';
  const before=engine.toFEN(engine.position(fen));
  const allowThreat=engine.analyzeProphylaxis(fen,'a2a3');
  const preventThreat=engine.analyzeProphylaxis(fen,'b2b1');
  const baseline=engine.analyzeProphylaxis(fen);
  const targetThreat=allowThreat&&allowThreat.threats.find(x=>
    x.reply==='c5d3'&&x.newlyAttacked.some(y=>y.square==='b2'&&y.piece==='q'));
  const cases=[
    ['scans legal opponent replies after our candidate move',!!allowThreat&&allowThreat.replyCount>0&&allowThreat.examinedReplies>0],
    ['finds a quiet knight move that newly attacks our queen',!!targetThreat],
    ['validates the attacking knight with legal attack detection',!!targetThreat&&targetThreat.newlyAttacked.find(x=>x.square==='b2').attackers.some(x=>x.square==='d3')],
    ['recognizes prophylaxis when the queen leaves the threatened square',!!preventThreat&&preventThreat.risk<allowThreat.risk],
    ['provides a hypothetical-pass forecast for the side to move',!!baseline&&Number.isFinite(baseline.risk)],
    ['reports whether detailed threat candidates were truncated',typeof allowThreat.truncated==='boolean'],
    ['does not mutate the source position',engine.toFEN(engine.position(fen))===before],
    ['rejects an illegal candidate move',engine.analyzeProphylaxis(fen,'a2a5')===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),allowThreat,preventThreat};
}

export function runEvaluationParameterTests(engine = WGE) {
  const tacticalFen='7k/8/8/5n2/3Q4/8/8/7K w - - 0 1';
  const original=engine.getEvaluationParameters();
  const highSafety=engine.evaluate(engine.position(tacticalFen));
  engine.setEvaluationParameters({...original,tacticalSafety:1.35});
  const strongerSafetyPenalty=engine.evaluate(engine.position(tacticalFen));
  engine.setEvaluationParameters({...original,tacticalSafety:0.65});
  const weakerSafetyPenalty=engine.evaluate(engine.position(tacticalFen));
  const changed=engine.setEvaluationParameters({
    middlegamePlan:1.2,pawnStructure:0.8,minorActivity:1.1,tacticalSafety:1.25,kingShelter:0.9
  });
  const tuned=engine.evaluate(engine.position(tacticalFen));
  const bounded=engine.setEvaluationParameters({middlegamePlan:99,pawnStructure:-5,minorActivity:1,tacticalSafety:1,kingShelter:1});
  const restored=engine.setEvaluationParameters(original);
  const cases=[
    ['exposes exactly five bounded tuning parameters',Object.keys(changed).length===5&&Object.values(changed).every(v=>v>=0.65&&v<=1.35)],
    ['tactical-safety weight changes evaluation on an exposed queen position',strongerSafetyPenalty<weakerSafetyPenalty&&strongerSafetyPenalty!==highSafety],
    ['parameterized evaluation remains finite',Number.isFinite(tuned)&&Number.isFinite(highSafety)],
    ['clamps unsafe parameter values',bounded.middlegamePlan===1.35&&bounded.pawnStructure===0.65],
    ['restores the original Champion parameter set',JSON.stringify(restored)===JSON.stringify(original)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),original,highSafety,strongerSafetyPenalty,weakerSafetyPenalty,tuned};
}

export function runAutonomousTrainingScheduleTests() {
  const first=trainingGameSetup(1,8,'candidate-alpha'),second=trainingGameSetup(2,8,'candidate-alpha');
  const third=trainingGameSetup(3,8,'candidate-alpha'),fourth=trainingGameSetup(4,8,'candidate-alpha');
  const pairs=Array.from({length:8},(_,index)=>trainingGameSetup(index*2+1,8,'candidate-alpha'));
  const wrap=trainingGameSetup(17,8,'candidate-alpha');
  const repeat=trainingGameSetup(3,8,'candidate-alpha');
  const otherSeed=trainingGameSetup(1,8,'candidate-beta');
  const cases=[
    ['paired games use the same opening',first.openingIndex===second.openingIndex&&third.openingIndex===fourth.openingIndex],
    ['paired games swap candidate colors',first.candidateColor!==second.candidateColor&&third.candidateColor!==fourth.candidateColor],
    ['seeded rotation covers every opening before repeating',new Set(pairs.map(item=>item.openingIndex)).size===8&&wrap.openingIndex===first.openingIndex],
    ['opening selection is reproducible for the same candidate',repeat.openingIndex===third.openingIndex],
    ['different candidate seeds can change opening order',otherSeed.openingIndex!==first.openingIndex],
    ['allows at least 200 plies before tournament adjudication',TRAINING_MAX_PLIES>=200],
    ['rejects invalid game numbers',(()=>{try{trainingGameSetup(0,8);return false;}catch{return true;}})()]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),openingOrder:pairs.map(item=>item.openingIndex)};
}


export function runTrainingCandidateMutationTests() {
  const base={middlegamePlan:1,pawnStructure:1,minorActivity:1,tacticalSafety:1,kingShelter:1};
  const values=[0.41,0.8,0.5];
  const candidate=createTrainingCandidate(base,()=>values.shift());
  const changed=TRAINABLE_PARAMETER_KEYS.filter(key=>candidate.parameters[key]!==base[key]);
  const edgeBase={...base,kingShelter:1.34};
  const edgeValues=[0.99,0.9,0.99];
  const edge=createTrainingCandidate(edgeBase,()=>edgeValues.shift());
  const floorBase={...base,tacticalSafety:0.65};
  const floorValues=[0.79,0.1,0.9];
  const floor=createTrainingCandidate(floorBase,()=>floorValues.shift());
  const focusedValues=[0.1,0.9,0.5];
  const focused=createTrainingCandidate(base,()=>focusedValues.shift(),['kingShelter']);
  const focus=focusParametersForPatterns([
    {motif:'fork',count:5},{motif:'king-zone-pressure',count:3},{motif:'hanging-valuable-piece',count:2}
  ]);
  const cases=[
    ['changes exactly one evaluation parameter',changed.length===1],
    ['records which parameter changed and by how much',candidate.mutation.parameter===changed[0]&&candidate.mutation.delta!==0],
    ['keeps every untouched parameter identical',TRAINABLE_PARAMETER_KEYS.filter(key=>key!==changed[0]).every(key=>candidate.parameters[key]===base[key])],
    ['clamps a candidate at the supported upper bound',edge.parameters.kingShelter===1.35],
    ['avoids a no-op mutation at the lower bound',floor.parameters.tacticalSafety>0.65&&floor.mutation.delta>0],
    ['does not mutate the Champion parameter object',Object.values(base).every(value=>value===1)],
    ['restricts mutation to a weakness-focused parameter',focused.mutation.parameter==='kingShelter'&&TRAINABLE_PARAMETER_KEYS.filter(key=>key!=='kingShelter').every(key=>focused.parameters[key]===base[key])],
    ['maps recurring tactical weaknesses to focused evaluation parameters',focus.includes('tacticalSafety')&&focus.includes('kingShelter')]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),candidate:candidate.mutation,edge:edge.mutation,focused:focused.mutation,focus};
}

export function runTrainingMemoryTests() {
  const positions=[
    {id:'g1-p0',fen:WGE.startFEN,move:'e2e4',side:'w',actor:'candidate',candidateId:'candidate-test',gameNo:1,ply:0,history:[WGE.startFEN]},
    {id:'g1-p1',fen:WGE.startFEN,move:'d2d4',side:'w',actor:'champion',candidateId:'candidate-test',gameNo:1,ply:1}
  ];
  let memory=addLearningPositions(null,positions);
  memory=addLearningPositions(memory,[positions[0]]);
  const batch=getLearningBatch(memory,1);
  const applied=applyLearningReviews(memory,[
    {id:'g1-p0',bestMove:'d2d4',bestLine:['d2d4','d7d5'],playedLine:['e2e4'],bestLineMotifs:['fork'],playedLineMotifs:['pin'],lossCp:275,reviewDepth:3,category:'blunder',motifs:['hanging-valuable-piece','king-zone-pressure'],positionPhase:'middlegame'},
    {id:'g1-p1',bestMove:'d2d4',lossCp:0,reviewDepth:3,category:'sound',motifs:['fork','forcing-check'],positionPhase:'opening'},
    {id:'unknown',category:'mistake'}
  ]);
  const summary=summarizeLearningMemory(applied.memory);
  const capped=addLearningPositions(null,Array.from({length:520},(_,i)=>({
    id:'cap-'+i,fen:WGE.startFEN,move:'e2e4',side:'w',gameNo:1,ply:i
  })));
  const teacherBase=addLearningPositions(createLearningMemory(),[{
    id:'stockfish-teacher-drill',fen:'4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1',
    move:'f5g3',side:'w',actor:'candidate',gameNo:2,ply:10
  }]);
  const teacherApplied=applyLearningReviews(teacherBase,[{
    id:'stockfish-teacher-drill',category:'sound',lossCp:0,bestMove:'f5g3',
    teacher:{source:'Stockfish 19',bestMove:'f5d6',bestScoreCp:220,playedScoreCp:0,
      lossCp:220,depth:13,bestPv:['f5d6','e8d7'],playedPv:['f5g3'],
      category:'mistake',bestLineMotifs:['quiet-development'],playedLineMotifs:['fork','king-safety']}
  }]);
  const teacherSummary=summarizeLearningMemory(teacherApplied.memory);
  const persistedTeacherFocus=buildLearningFocus(teacherApplied.memory.reviewed,1);
  const legacy=createLearningMemory({
    pending:[{id:'undefined-g3-p91',fen:WGE.startFEN,move:'e2e4',side:'w',gameNo:3,ply:91,candidateId:null}],
    reviewed:[]
  });
  const corrupted=createLearningMemory({
    pending:[null,'invalid',[],{id:'safe-entry',fen:WGE.startFEN,move:'e2e4',side:'w'}],
    reviewed:[null,'invalid',[]]
  });
  const recovered=addLearningPositions(corrupted,[]);
  const cases=[
    ['records valid positions, repetition history and deduplicates stable IDs',memory.pending.length===2&&memory.totals.recorded===2&&memory.pending[0].history.length===1],
    ['returns a bounded FIFO review batch',batch.length===1&&batch[0].id==='g1-p0'],
    ['moves only reviewed positions out of the pending queue',applied.applied===2&&applied.memory.pending.length===0],
    ['persists reviewed move loss and category counters',summary.blunders===1&&summary.totalReviewed===2&&summary.reviewed===2],
    ['aggregates error patterns and successful tactical motifs separately',summary.topErrorPatterns.some(x=>x.motif==='hanging-valuable-piece'&&x.count===1)&&summary.topErrorPatterns.some(x=>x.motif==='pin'&&x.count===1)&&summary.topErrorPatternsByPhase.middlegame.some(x=>x.motif==='hanging-valuable-piece'&&x.count===1)&&summary.topSuccessfulPatterns.some(x=>x.motif==='fork'&&x.count===1)&&summary.successfulPositions===1&&summary.tacticalDrills.some(x=>x.id==='g1-p0'&&x.solution==='d2d4'&&x.motifs.includes('fork')&&x.history.length===1)],
    ['caps pending memory to prevent unbounded state growth',capped.pending.length===500],
    ['repairs legacy undefined IDs without losing positions',legacy.pending.length===1&&!legacy.pending[0].id.startsWith('undefined-')&&legacy.pending[0].candidateId==='legacy-unknown'],
    ['ignores corrupt non-object entries when restoring training memory',recovered.pending.length===1&&recovered.pending[0].id==='safe-entry'&&recovered.reviewed.length===0],
    ['Stockfish teacher findings override self-review when building drills',
      teacherSummary.teacherReviewed===1&&teacherSummary.teacherCategories.mistake===1&&
      teacherSummary.teacherAverageLossCp===220&&teacherSummary.teacherByActor.candidate.averageLossCp===220&&
      teacherSummary.teacherByActor.candidate.mistakes===1&&
      teacherSummary.tacticalDrills.some(x=>x.id==='stockfish-teacher-drill'&&
        x.solution==='f5d6'&&x.sourceEngine==='Stockfish 19'&&x.motifs.includes('quiet-development'))&&
      teacherSummary.teacherErrorPatterns.some(x=>x.motif==='fork'&&x.count===1)&&
       teacherSummary.teacherErrorPatterns.some(x=>x.motif==='king-safety'&&x.count===1)&&
       !teacherSummary.teacherErrorPatterns.some(x=>x.motif==='quiet-development')&&
       persistedTeacherFocus.some(x=>x.motif==='fork')&&teacherSummary.teacherDrillCount===1]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),summary,legacyId:legacy.pending[0].id};
}

export function runTacticalMotifRecognitionTests(engine = WGE) {
  const forkFen='4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1';
  const fork=engine.analyzeTactics(forkFen,'f5d6');
  const illegal=engine.analyzeTactics(forkFen,'a1a8');
  const cases=[
    ['recognizes a legal knight fork against king and queen',
      !!fork&&fork.motifs.givesCheck&&fork.motifs.fork.some(x=>x.kind==='king-and-piece')&&
      fork.motifs.legalForkTargets.includes('f7')],
    ['reports only legal attackers for fork targets',
      !!fork&&fork.motifs.fork.length>0&&fork.motifs.motifConfidence==='confirmed-by-legal-attack'],
    ['rejects illegal motif candidates before analysis',illegal===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:fork};
}

export function runTacticalMotifSearchIntegrationTests(engine = WGE) {
  const forkFen='4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1';
  const fork=engine.analyzeTactics(forkFen,'f5d6');
  const quietFen='4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
  const quiet=engine.analyzeTactics(quietFen,'a1a2');
  const pinFen='4k3/4r3/8/8/4B3/8/8/K3R3 w - - 0 1';
  const pin=engine.analyzeTactics(pinFen,'e4f5');
  const search=engine.bestMove(forkFen,{
    depth:2,maxDepth:2,maxNodes:60000,timeMs:2500,useBook:false
  });
  const cases=[
    ['legal fork is represented in the expanded tactical audit',
      !!fork&&fork.tacticalAudit.forks.some(x=>x.kind==='king-and-piece')],
    ['fork audit contributes a bounded positive ordering bonus',
      !!fork&&fork.tacticalAudit.bonus>0&&fork.tacticalAudit.bonus<=12000],
    ['quiet move with no tactical motif receives no motif bonus',
      !!quiet&&quiet.tacticalAudit.bonus===0],
    ['newly created legal pin is recognized even though pin diagnostics are numeric',
      !!pin&&Number(pin.tacticalAudit.pins)>0&&pin.tacticalAudit.bonus>0&&
      pin.tacticalAudit.confidence==='legal-motif-confirmed'],
    ['root search exposes motif audits without changing legal move validity',
      !!search&&!!search.move&&engine.legalMoves(forkFen).some(x=>x.uci===search.move)&&
      Array.isArray(search.rootTacticalMotifAudits)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),fork:fork&&fork.tacticalAudit,search:{move:search.move,depth:search.depth,audits:search.rootTacticalMotifAudits}};
}

export function runTacticalTrainingTests(engine = WGE) {
  const forkFen='4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1';
  const line=analyzeTacticalLine(engine,forkFen,['f5d6']);
  const drills=buildTacticalDrills([{
    id:'fork-drill',fen:forkFen,bestMove:'f5d6',bestLine:['f5d6','e8d7'],
    bestLineMotifs:['fork'],lossCp:180,category:'mistake',positionPhase:'middlegame',actor:'candidate'
  }]);
  const cases=[
    ['traces tactical motifs along a legal principal variation',line.length===1&&line[0].move==='f5d6'&&line[0].motifs.includes('fork')],
    ['stops a tactical line when a move is illegal',analyzeTacticalLine(engine,forkFen,['a1a8','e8d7']).length===0],
    ['extracts a drill with FEN, solution and motif metadata',drills.length===1&&drills[0].solution==='f5d6'&&drills[0].motifs.includes('fork')],
    ['does not turn sound positions into tactical drills',buildTacticalDrills([{...drills[0],category:'sound'}]).length===0],
    ['honors a zero-sized drill limit',buildTacticalDrills([drills[0]],0).length===0]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:line};
}


export function runTacticalCurriculumExamCompletionTests(engine = WGE) {
  const params = engine.getEvaluationParameters();
  const drill = {
    id: 'exam-budget-regression',
    fen: 'r3k3/pp3rpp/2p1bn2/2Ppp3/4P3/4K3/PPQ1B1PP/RN5R w q - 6 15',
    solution: 'e3d2', solutionLine: ['e3d2'],
    motifs: ['positional-refutation'], phase: 'middlegame', lossCp: 190
  };
  const result = runTacticalCurriculumExam(engine, params, params, [drill], {
    // Depth two is the minimum accepted comparison depth. Requesting three
    // caused this test to depend on machine load while comparing identical
    // parameters, making a timing fluctuation look like a curriculum failure.
    depth: 2, maxDepth: 2, maxNodes: 100000, timeMs: 5000,
    useBook: false, fastMode: true, maxPositions: 1
  });
  requireTest(result.completed === 1,
    'tactical curriculum exam completes a same-parameter comparison at a fully searched depth; result=' + JSON.stringify(result.results[0]));
  requireTest(result.results[0].depth >= 2,
    'tactical curriculum exam rejects one-ply comparisons and uses at least two completed plies');
  return { passed: true, checks: [
    'tactical curriculum exam completes a same-parameter reference comparison',
    'tactical curriculum exam rejects one-ply comparisons and uses at least two completed plies'
  ], sample: result.results[0] };
}

export function runAdaptiveCurriculumTests(engine = WGE) {
  const drills=[
    {id:'fork-a',fen:'4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1',solution:'f5d6',motifs:['fork'],phase:'middlegame',lossCp:250},
    {id:'fork-b',fen:'4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1',solution:'f5d6',motifs:['fork'],phase:'middlegame',lossCp:180},
    {id:'pin-c',fen:'4k3/8/8/8/8/8/4R3/4K2r w - - 0 1',solution:'e2e8',motifs:['pin'],phase:'endgame',lossCp:120},
    {id:'fork-a',fen:'4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1',solution:'f5d6',motifs:['fork'],phase:'middlegame',lossCp:250}
  ];
  const curriculum=selectAdaptiveCurriculum(drills,3);
  const params=engine.getEvaluationParameters();
  const exam=runTacticalCurriculumExam(engine,params,params,[{
    id:'exam-fork',fen:'4k3/5q2/8/5N2/8/8/8/K7 w - - 0 1',
    solution:'f5d6',motifs:['fork'],phase:'middlegame'
  }],{depth:2,maxDepth:2,maxNodes:30000,timeMs:2500,useBook:false,fastMode:true});
  const restored=JSON.stringify(engine.getEvaluationParameters())===JSON.stringify(params);
  const cases=[
    ['selects a bounded curriculum with unique drill IDs',curriculum.length===3&&new Set(curriculum.map(x=>x.id)).size===3],
    ['prioritizes severe mistakes in the adaptive curriculum',curriculum[0].id==='fork-a'&&curriculum[0].curriculumPriority>0],
    ['runs a candidate tactical exam at matched Champion depth',exam.completed===1&&exam.positions===1&&exam.solved===1],
    ['restores Champion parameters after the tactical exam',restored]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),curriculum:curriculum.map(x=>x.id),exam};
}


export function runStrategicPlanDiversityTests(engine = WGE) {
  const fen='r2q1rk1/pp2bppp/2npbn2/2p1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 9';
  const central=engine.analyzeStrategicPlanMove(fen,'d3d4');
  const rook=engine.analyzeStrategicPlanMove(fen,'a1b1');
  const illegal=engine.analyzeStrategicPlanMove(fen,'a1a8');
  const cases=[
    ['reports a strategic plan for a legal central pawn break',!!central&&
      ['central-pawn-break','central-control','space-expansion','piece-reposition'].includes(central.plan)],
    ['reports a strategic plan for a quiet rook maneuver',!!rook&&
      ['rook-activity','rook-maneuver','piece-reposition'].includes(rook.plan)],
    ['rejects illegal strategic plan candidates',illegal===null],
    ['reports bounded repeat costs and recent plan history',
      !!central&&central.repeatCostCp>=0&&central.repeatCostCp<=30&&Array.isArray(central.recentPlans)]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{central,rook}};
}

export function runOpeningDiversityTests(engine = WGE) {
  const first=engine.bestMove(engine.startFEN,{
    depth:1,maxDepth:1,maxNodes:50000,timeMs:2500,openingRoll:0
  });
  const second=engine.bestMove(engine.startFEN,{
    depth:1,maxDepth:1,maxNodes:50000,timeMs:2500,openingRoll:0.5
  });
  const cases=[
    ['opening lottery exposes distinct repertoire candidates for deterministic rolls',
      first.openingBookMove==='d2d4'&&second.openingBookMove==='e2e4'],
    ['selected repertoire candidate is evaluated rather than blindly forced',
      !!first.openingVariety&&Number.isFinite(first.openingVariety.bestScore)&&
      (first.openingVariety.accepted
        ? first.move===first.openingBookMove&&first.openingVariety.effectiveLossCp<=first.openingVariety.marginCp
        : first.move!==first.openingBookMove&&
          (first.openingVariety.reason==='search-budget-exhausted'||
           first.openingVariety.lossCp>first.openingVariety.marginCp))],
    ['accepted opening variation never exceeds its centipawn safety margin',
      !first.openingVariety?.accepted||first.openingVariety.effectiveLossCp<=55],
    ['principal variation starts with the actual selected root move',
      first.pv[0]===first.move&&second.pv[0]===second.move]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),
    first:{move:first.move,openingBookMove:first.openingBookMove,openingVariety:first.openingVariety},
    second:{move:second.move,openingBookMove:second.openingBookMove,openingVariety:second.openingVariety}};
}

export function runRepetitionAwareSearchTests(engine = WGE) {
  const root=engine.startFEN;
  const repeatedChild=engine.toFEN(engine.play(root,'e2e4'));
  const history=[repeatedChild,repeatedChild];
  const before=engine.bestMove(root,{
    depth:1,maxDepth:1,maxNodes:10000,timeMs:1000,useBook:false,
    searchMoves:['e2e4']
  });
  const after=engine.bestMove(root,{
    depth:1,maxDepth:1,maxNodes:10000,timeMs:1000,useBook:false,
    searchMoves:['e2e4'],history
  });
  const malformed=engine.bestMove(root,{
    depth:1,maxDepth:1,maxNodes:10000,timeMs:1000,useBook:false,
    searchMoves:['e2e4'],history:['not a fen']
  });
  const cases=[
    ['search accepts actual prior-position history without changing legal root moves',before.move==='e2e4'&&after.move==='e2e4'],
    ['search recognizes a third occurrence from real game history',after.repetitionHits>before.repetitionHits],
    ['malformed optional history entries do not crash search',malformed.move==='e2e4']
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),repetitionHits:{withoutHistory:before.repetitionHits,withHistory:after.repetitionHits}};
}

export function runTeacherLibraryTests(engine = WGE) {
  const mittensPgn='[Event "Mittens training sample"]\n[White "Mittens"]\n[Black "Human"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 *';
  const torchPgn='[Event "Torch training sample"]\n[White "Human"]\n[Black "Torch"]\n[Result "*"]\n\n1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 *';
  const mittens=parseTeacherPgn(engine,mittensPgn);
  const torch=parseTeacherPgn(engine,torchPgn);
  const singleLine=parseTeacherPgn(engine,'[Event "Mittens one-line"] [White "Mittens"] [Black "Human"] [Result "*"] 1. e4 e5 2. Nf3 Nc6 *');
  const customStart='rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
  const customFen=parseTeacherPgn(engine,'[Event "Mittens FEN"]\n[White "Mittens"]\n[Black "Human"]\n[SetUp "1"]\n[FEN "'+customStart+'"]\n[Result "*"]\n\n2. Nf3 Nc6 3. Bb5 *');
  const invalid=parseTeacherPgn(engine,'[Event "Unknown"]\n[White "Human"]\n[Black "Opponent"]\n\n1. e4 e5 *');
  const library=addTeacherGames(addTeacherGames(null,mittens.games),torch.games);
  const duplicate=addTeacherGames(library,mittens.games);
  const summary=summarizeTeacherLibrary(duplicate);
  const corrupted=createTeacherLibrary({games:[
    null,{id:'corrupt-game',source:'Mittens',positions:[null,'invalid',{}]}
  ]});
  const recovered=addTeacherGames(null,[
    {id:'corrupt-add',source:'Torch',positions:[null,'invalid',{}]}
  ]);
  const cases=[
    ['imports Mittens PGN and resolves SAN to legal UCI moves',mittens.games.length===1&&mittens.games[0].source==='Mittens'&&mittens.positions.length===5&&mittens.positions[0].move==='e2e4'],
    ['imports Torch as Black without confusing the opponent side',torch.games.length===1&&torch.games[0].source==='Torch'&&torch.positions.length===3&&torch.positions[0].move==='g8f6'],
    ['imports a single-line PGN paste and retains pre-move history',singleLine.games.length===1&&singleLine.positions.length===2&&singleLine.positions[1].history[0]===engine.startFEN],
    ['honors PGN SetUp/FEN headers for non-standard starting positions',customFen.games.length===1&&customFen.positions.length===2&&customFen.positions[0].fen===customStart&&customFen.positions[0].move==='g1f3'],
    ['rejects games with no identifiable teacher rather than guessing',invalid.games.length===0&&invalid.errors.length===1],
    ['deduplicates teacher games and keeps source-separated style summaries',duplicate.games.length===2&&summary.sources.Mittens.games===1&&summary.sources.Torch.games===1&&summary.positions===8],
    ['records phase metadata for every imported teacher move',mittens.positions.every(item=>['opening','middlegame','endgame'].includes(item.phase))&&summary.sources.Mittens.phases.opening===5],
    ['sanitizes corrupt teacher-library entries before aggregation',corrupted.games.length===1&&corrupted.games[0].positions.length===1&&summarizeTeacherLibrary(corrupted).positions===1&&recovered.games[0].positions.length===1]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),summary};
}
export function runStockfishTeacherTests() {
  const info=parseStockfishInfo('info depth 13 seldepth 18 score cp -42 nodes 123456 pv e2e4 e7e5 g1f3');
  const mate=parseStockfishInfo('info depth 10 score mate -3 nodes 100 pv e1e2');
  const cases=[
    ['parses Stockfish depth, centipawn score and PV',!!info&&info.depth===13&&info.scoreCp===-42&&info.pv[0]==='e2e4'],
    ['converts mate scores into ordered decisive centipawn bands',scoreToCentipawns('mate',3)===29997&&scoreToCentipawns('mate',-3)===-29997],
    ['does not mistake mate-distance changes for ordinary centipawn loss',
      calculateTeacherLoss({scoreType:'mate',scoreCp:-29995},{scoreType:'mate',scoreCp:-29997})===2&&
      calculateTeacherLoss({scoreType:'mate',scoreCp:-29995},{scoreType:'mate',scoreCp:-29993})===0&&
      calculateTeacherLoss({scoreType:'mate',scoreCp:29997},{scoreType:'mate',scoreCp:29995})===2],
    ['parses forced-mate info lines',!!mate&&mate.scoreType==='mate'&&mate.scoreCp===-29997],
    ['classifies external move loss using bounded thresholds',
      classifyTeacherLoss(20)==='sound'&&classifyTeacherLoss(75)==='inaccuracy'&&
      classifyTeacherLoss(140)==='mistake'&&classifyTeacherLoss(300)==='blunder'&&
      classifyTeacherLoss(null)==='inconclusive'],
    ['identifies bound-only and incomplete Stockfish info lines',
      parseStockfishInfo('info depth 12 score cp 20 lowerbound nodes 100 pv e2e4')?.bound===true&&
      parseStockfishInfo('info nodes 100')===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name)};
}

export function runSprtTests(){const neutral=calculateSprt({wins:10,draws:80,losses:10}),lowDraw=calculateSprt({wins:20,draws:20,losses:60}),good=calculateSprt({wins:100,draws:0,losses:0}),bad=calculateSprt({wins:0,draws:0,losses:100}),cases=[['balanced WDL stays inside bounds',neutral.decision==='continue'],['strong evidence increases LLR',good.llr>neutral.llr],['weak evidence decreases LLR',bad.llr<neutral.llr],['uses observed draw rate',neutral.games===100&&neutral.drawRate===.8&&lowDraw.drawRate===.2],['does not decide before minimum games',sprtCandidateDecision({wins:2,draws:18,losses:0}).verdict==='continue'],['promotes only after upper bound',sprtCandidateDecision({wins:100,draws:0,losses:0}).verdict==='promote'],['rejects after lower bound',sprtCandidateDecision({wins:0,draws:0,losses:100}).verdict==='reject'],['stops an inconclusive candidate at the maximum sample',(()=>{const x=sprtCandidateDecision({wins:70,draws:60,losses:70},{minimumGames:20,maximumGames:200});return x.verdict==='reject'&&x.stoppedInconclusive;})()]];for(const[n,p]of cases)requireTest(p,n);return{passed:true,checks:cases.map(x=>x[0]),samples:{neutral,good,bad}};}
export function runRootScoreIsolationTests(engine=WGE) {
  const opening='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const fallback=engine.analyzeEmergencyChoice(opening);
  const expected=fallback.candidates.reduce((best,item)=>
    !best||item.adjustedScore>best.adjustedScore?item:best,null);
  requireTest(!!fallback.move&&fallback.move===expected.move,
    'emergency root choice maximizes the parent-side score, not the opponent-side score');
  requireTest(Math.abs(fallback.score-expected.adjustedScore)<0.001,
    'emergency fallback score is reported from the root side perspective');

  const damiano='rnbqkbnr/pppp2pp/5p2/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3';
  const result=engine.bestMove(damiano,{
    depth:1,maxDepth:1,maxNodes:180000,timeMs:6000,useBook:false,
    searchMoves:['f3e5']
  });
  const diag=result.rootSearchDiagnostics;
  const mateWinStored=engine.normalizeMateScoreForTT(29993,4);
  const mateWinRestored=engine.restoreMateScoreFromTT(mateWinStored,7);
  const mateLossStored=engine.normalizeMateScoreForTT(-29993,4);
  const mateLossRestored=engine.restoreMateScoreFromTT(mateLossStored,7);
  requireTest(mateWinStored===29997&&mateWinRestored===29990&&
    mateLossStored===-29997&&mateLossRestored===-29990&&
    engine.normalizeMateScoreForTT(1200,4)===1200,
    'TT mate scores are normalized on store and restored for the current ply');
  const mateInOne='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2';
  requireTest(engine.analyzeImmediateMateReply(mateInOne)==='d8h4'&&
    engine.analyzeImmediateMateReply(mateInOne.replace('0 2','100 2'))===null&&
    engine.analyzeImmediateMateReply(mateInOne,[mateInOne,mateInOne])===null,
    'immediate mate audit respects 50-move and threefold draw claims; diagnostics='+JSON.stringify({normal:engine.analyzeImmediateMateReply(mateInOne),fifty:engine.analyzeImmediateMateReply(mateInOne.replace('0 1','100 1')),repetition:engine.analyzeImmediateMateReply(mateInOne,[mateInOne,mateInOne]),blackMoves:engine.legalMoves(mateInOne).map(x=>x.uci),after:engine.play(mateInOne,'d8h4')&&engine.legalMoves(engine.toFEN(engine.play(mateInOne,'d8h4'))).map(x=>x.uci)}));
  const claimableLoss='3qk3/8/8/8/8/8/8/4K3 w - - 100 1';
  const claimed=engine.bestMove(claimableLoss,{
    depth:1,maxDepth:1,maxNodes:30000,timeMs:900,useBook:false,
    allowClaimDraw:true,searchMoves:['e1f1']
  });
  const winningClaim=engine.bestMove(mateInOne.replace('0 1','100 1'),{
    depth:1,maxDepth:1,maxNodes:50000,timeMs:1200,useBook:false,
    allowClaimDraw:true,searchMoves:['d8h4']
  });
  const repetitionClaim=engine.bestMove(mateInOne,{
    depth:1,maxDepth:1,maxNodes:50000,timeMs:1200,useBook:false,
    allowClaimDraw:true,history:[mateInOne,mateInOne],searchMoves:['d8h4']
  });
  requireTest(claimed.claimDraw?.includes('fifty-move-rule')&&!claimed.move,
    'engine claims a draw when its restricted continuation is losing');
  requireTest(winningClaim.move==='d8h4'&&!winningClaim.claimDraw&&
    repetitionClaim.move==='d8h4'&&!repetitionClaim.claimDraw,
    'engine continues to a forced win instead of claiming an optional draw');
  requireTest(result.pv?.[0]===result.move,
    'principal variation begins with the move actually selected by root search');
  requireTest(result.move==='f3e5',
    'restricted root search preserves the selected Damiano refutation');
  requireTest(!!diag&&diag.selectedMove==='f3e5'&&
    Number.isFinite(diag.selectedSearchScore)&&Number.isFinite(diag.selectedAdjustedScore),
    'root diagnostics distinguish pure search score from adjusted selection score');
  requireTest(!!diag&&Number.isFinite(diag.rawBestScore),
    'root TT source score remains an unadjusted minimax result');
  return {passed:true,fallback:{move:fallback.move,score:fallback.score,expected:expected.move},
    mateScores:{mateWinStored,mateWinRestored,mateLossStored,mateLossRestored},
    damiano:{move:result.move,pv:result.pv,depth:result.depth,diagnostics:diag}};
}

export function runInterruptedSearchFallbackTests(engine = WGE) {
  const fen='r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const legal=new Set(engine.legalMoves(fen).map(move=>move.uci));
  const result=engine.bestMove(fen,{
    depth:10,maxDepth:10,maxNodes:10000,timeMs:250,useBook:false,fastMode:true
  });
  const restricted=engine.bestMove(fen,{
    depth:10,maxDepth:10,maxNodes:10000,timeMs:250,useBook:false,fastMode:true,
    searchMoves:['f3e5']
  });
  const cases=[
    ['interrupted iterative deepening still returns a legal root move',
      !!result.move&&legal.has(result.move)],
    ['bounded search either completes an iteration or reports a valid emergency fallback',
      (result.depth>=1&&!result.emergencyFallback)||
      (result.emergencyFallback&&result.depth===0&&
        ['partial-root-search','static-evaluation'].includes(result.fallbackSource))],
    ['partial root search is reported only when it supplies the emergency move',
      !result.partialRootSearch||result.emergencyFallback],
    ['restricted emergency search never escapes its requested legal root move',
      restricted.move==='f3e5']
  ];
  for(const [name,passed] of cases)requireTest(passed,name+'; result='+JSON.stringify({move:result.move,depth:result.depth,legalMoves:[...legal],emergencyFallback:result.emergencyFallback,fallbackSource:result.fallbackSource}));
  return {passed:true,checks:cases.map(([name])=>name),
    result:{move:result.move,depth:result.depth,emergencyFallback:result.emergencyFallback,
      fallbackSource:result.fallbackSource,partialRootSearch:result.partialRootSearch},
    restricted:{move:restricted.move,depth:restricted.depth,
      emergencyFallback:restricted.emergencyFallback,fallbackSource:restricted.fallbackSource}};
}


export function runLearningCoreTests() {
  const fen=(moveNo)=>'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 '+moveNo;
  const pending=[
    {id:'a',fen:fen(2),move:'e2e4',actor:'candidate',gameNo:1},
    {id:'b',fen:'8/8/8/8/8/8/4k3/4K3 w - - 0 60',move:'e1d1',actor:'champion',gameNo:2},
    {id:'c',fen:fen(3),move:'d2d4',actor:'candidate',gameNo:1},
    {id:'d',fen:'8/8/8/8/8/8/4k3/4K3 w - - 0 60',move:'e1f1',actor:'champion',gameNo:3}
  ];
  const batch=selectDiverseReviewBatch(pending,4);
  const focus=buildLearningFocus(Array.from({length:6},(_,i)=>({teacher:{
    source:'Stockfish 19',category:i<3?'blunder':'mistake',
    bestLineMotifs:['quiet-development'],playedLineMotifs:['fork','king-safety']
  }})),6);
  const identity={engineVersion:'0.60.0',engineFingerprint:'new-hash',createdAt:'2026-12-12T00:00:00.000Z'};
  const reconciled=reconcileTrainingCandidate({candidate:{id:'old',engineVersion:'0.48.0',
    engineFingerprint:'old-hash',result:{games:100}}},identity);
  const coverage=summarizeLearningCoverage(pending,[]);
  const midgamePhase='r3k2r/ppp2ppp/2n5/3pp3/3PP3/2N5/PPP2PPP/R3K2R w KQkq - 0 20';
  const phaseCoverage=summarizeLearningCoverage([{id:'open',fen:fen(2)},{id:'middle',fen:midgamePhase},{id:'end',fen:'8/8/8/8/8/8/4k3/4K3 w - - 0 60'}],[]);
  const cases=[
    ['learning core version is explicit',LEARNING_CORE_VERSION==='1.0.0'],
    ['review batch preserves all eligible positions',batch.length===4&&new Set(batch.map(x=>x.id)).size===4],
    ['review batch balances phases and actors',new Set(batch.map(x=>x.actor)).size===2],
    ['teacher focus uses repeated motifs from the played-move refutation',focus.length===2&&focus[0].count===6&&focus.some(x=>x.motif==='fork')&&!focus.some(x=>x.motif==='quiet-development')],
    ['engine version change archives rather than mixes candidate results',reconciled.archived&&reconciled.state.candidate===null&&reconciled.state.candidateArchive.length===1],
    ['phase classifier distinguishes opening, middlegame and low-material endings',phaseCoverage.phaseCoverage===3],
    ['coverage reports sampled positions and phase coverage',coverage.total===4&&coverage.phaseCoverage>=1]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(x=>x[0])};
}


export function runMinorPieceComparisonTests(engine = WGE) {
  const closedFen='7k/8/8/2pPp3/2PpP3/8/8/2N1KB1R w - - 0 1';
  const openFen='7k/8/8/8/8/8/8/2N1KB1R w - - 0 1';
  const colorFen='7k/8/8/8/8/8/8/2B1KB1R w - - 0 1';
  const closed=engine.analyzeMinorPieceComparison(closedFen);
  const open=engine.analyzeMinorPieceComparison(openFen);
  const colors=engine.analyzeMinorPieceComparison(colorFen).white;
  const start=engine.analyzeMinorPieceComparison(engine.startFEN);
  const deploymentFen='rnbqkbnr/pppp1ppp/8/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3';
  const deployment=engine.analyzeKnightDeployment(deploymentFen,'w');
  const cases=[
    ['returns separate knight, bishop and bishop-square-color scores',
      Number.isFinite(start.white.knightScore)&&Number.isFinite(start.white.bishopScore)&&
      Number.isFinite(start.white.lightSquareBishopScore)&&Number.isFinite(start.white.darkSquareBishopScore)],
    ['recognizes each bishop square color independently',
      colors.bishops.length===2&&new Set(colors.bishops.map(x=>x.squareColor)).size===2],
    ['reports structural differences between closed and open positions',
      closed.white.centerClosed===true&&open.white.centerClosed===false],
    ['returns bounded comparison values and a contextual verdict',
      Math.abs(start.white.total)<=120&&['knight','bishop','balanced'].includes(start.white.preference)],
    ['compares legal knight retreats and active deployments',
      deployment.knights.length===2&&deployment.knights.some(knight=>knight.square==='f3'&&
        knight.candidates.length>0&&!!knight.safestMove&&!!knight.mostActiveMove)],
    ['marks the analysis as heuristic rather than forced tactical proof',
      deployment.note.includes('heuristic')],
    ['does not mutate the source position',
      engine.toFEN(engine.position(deploymentFen))===deploymentFen]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(x=>x[0]),samples:{closed:closed.white,open:open.white,
    colors:{light:colors.lightSquareBishopScore,dark:colors.darkSquareBishopScore},deployment}};
}

export function runRandomizedPositionIntegrityTests(engine = WGE) {
  let seed = 0x51f15e;
  const nextRandom = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  let positions = 0, plies = 0;
  for (let game = 0; game < 4; game++) {
    let fen = engine.startFEN;
    for (let ply = 0; ply < 100; ply++) {
      const parsed = engine.position(fen);
      requireTest(engine.toFEN(parsed) === fen,
        'random walk FEN parse/serialize round-trips at game ' + game + ', ply ' + ply);
      const legal = engine.legalMoves(parsed);
      const unique = new Set(legal.map(move => move.uci));
      requireTest(unique.size === legal.length,
        'random walk legal move generator emits no duplicate UCI moves');
      positions++;
      if (!legal.length) break;
      const selected = legal[nextRandom() % legal.length];
      const next = engine.play(fen, selected.uci);
      requireTest(!!next,
        'random walk accepts generated legal move ' + selected.uci);
      const nextFen = engine.toFEN(next);
      requireTest(engine.toFEN(engine.position(nextFen)) === nextFen,
        'random walk next position round-trips after ' + selected.uci);
      fen = nextFen;
      plies++;
    }
  }
  return { passed: true, games: 4, positions, plies, seed };
}

export function runLegalMoveUndoTests(engine=WGE) {
  const fixtures=[
    ['start',engine.startFEN],
    ['castling','r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'],
    ['en-passant','7k/8/8/3pP3/8/8/8/4K3 w - d6 0 1'],
    ['promotion','7k/P7/8/8/8/8/8/7K w - - 0 1'],
    ['king-in-check','4k3/8/8/8/8/5r2/8/4K2R w K - 0 1']
  ];
  const results=[];
  for(const [name,fen] of fixtures) {
    const position=engine.position(fen);
    const before=engine.toFEN(position);
    const moves=engine.legalMoves(position);
    const after=engine.toFEN(position);
    requireTest(before===after,'legal move generation restores the board exactly: '+name);
    results.push({name,legalMoves:moves.length,unchanged:before===after});
  }
  return {passed:true,fixtures:results};
}

export function runSearchAttackMapTests(engine=WGE) {
  const fen='4k3/4r3/8/8/4N3/3P4/8/4K3 w - - 0 1';
  const black=engine.analyzeAttackersTo(fen,'e4','b');
  const white=engine.analyzeAttackersTo(fen,'e4','w');
  requireTest(black.some(item=>item.square==='e7'&&item.piece==='r'),
    'reverse attack lookup finds a rook on an open file');
  requireTest(white.some(item=>item.square==='d3'&&item.piece==='p'),
    'reverse attack lookup finds a pawn attacking diagonally');
  requireTest(black.length===1&&white.length===1,
    'reverse attack lookup does not invent extra attackers');
  return {passed:true,black,white};
}

export function runOpeningMinorPiecePlacementTests(engine=WGE) {
  const history=[engine.startFEN];
  for(const move of ['e2e4','g8f6','e4e5']){
    const next=engine.play(history[history.length-1],move);
    requireTest(!!next,'Alekhine fixture move is legal: '+move);
    history.push(engine.toFEN(next));
  }
  const alekhine=engine.analyzeOpeningPiecePlacement(history[history.length-1],history,'b');
  const f6=alekhine.sides.b.knights.find(knight=>knight.square==='f6');
  const sicilianHistory=[engine.startFEN];
  for(const move of ['e2e4','c7c5']){
    const next=engine.play(sicilianHistory[sicilianHistory.length-1],move);
    requireTest(!!next,'Sicilian fixture move is legal: '+move);
    sicilianHistory.push(engine.toFEN(next));
  }
  const sicilian=engine.analyzeOpeningPiecePlacement(sicilianHistory[2],sicilianHistory,'b');
  const g8=sicilian.sides.b.knights.find(knight=>knight.square==='g8');
  const b8=sicilian.sides.b.knights.find(knight=>knight.square==='b8');
  const noHistory=engine.analyzeOpeningPiecePlacement(sicilianHistory[2],[],'b');
  const sicilianSearch=engine.bestMove(sicilianHistory[2],{
    depth:1,maxDepth:1,maxNodes:90000,timeMs:3000,useBook:false
  });
  const cases=[
    ['recognizes Alekhine only from legal move history',alekhine.openingFamily==='Alekhine Defense'],
    ['identifies legal e5-pawn pressure on the f6 knight',!!f6&&f6.pawnAttackers>0&&f6.recommendation==='retreat-or-counterattack'],
    ['compares Alekhine knight retreats using legal candidate moves',!!f6&&f6.candidates.length>0&&!!f6.safestMove],
    ['recognizes the Sicilian from legal move history',sicilian.openingFamily==='Sicilian Defense'],
    ['does not invent pawn pressure on the undeveloped Sicilian g8 knight',!!g8&&g8.pawnAttackers===0],
    ['compares active and safer Sicilian development for both knights',!!g8&&!!b8&&!!g8.mostActiveMove&&!!b8.mostActiveMove],
    ['does not guess a named opening without move history',noHistory.openingFamily==='unknown'],
    ['Alekhine guidance lists legal knight destinations, not an impossible ...Nb6 retreat from f6',alekhine.guidance.includes('...Nd5')&&alekhine.guidance.includes('...Nd7')&&!alekhine.guidance.includes('...b6')],
    ['Sicilian guidance distinguishes b8-knight ...Nc6/...Nd7 from g8-knight ...Nf6',sicilian.guidance.includes('...Nc6')&&sicilian.guidance.includes('...Nd7')&&sicilian.guidance.includes('...Nf6')],
    ['reports bishop square colour and development choices',sicilian.sides.b.bishops.every(bishop=>['light','dark'].includes(bishop.squareColor)&&Array.isArray(bishop.candidates))],
    ['opening search scores safe knight and bishop development candidates',Array.isArray(sicilianSearch.rootMinorDeploymentDiagnostics)&&sicilianSearch.rootMinorDeploymentDiagnostics.some(item=>['n','b'].includes(item.piece)&&Number.isFinite(item.bonus))]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(x=>x[0]),samples:{alekhine:{openingFamily:alekhine.openingFamily,f6},sicilian:{openingFamily:sicilian.openingFamily,g8,b8}}};
}

export function runRootAuditBudgetTests(engine=WGE) {
  const fen='rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  const result=engine.bestMove(fen,{depth:1,maxNodes:50000,timeMs:5000,useBook:false});
  requireTest(result.rootFullSafetyAuditCount<=1,
    'full multi-branch safety audit is limited to the selected move after search');
  requireTest(result.rootQuickSafetyOrderingCount>=1,
    'quick immediate safety ordering runs across root candidates');
  requireTest(result.depth>=1,
    'bounded root audits leave time for at least one completed search depth');
  requireTest(!!result.move&&engine.legalMoves(fen).some(move=>move.uci===result.move),
    'bounded root audit still returns a legal move');
  return {passed:true,rootFullSafetyAuditCount:result.rootFullSafetyAuditCount,rootQuickSafetyOrderingCount:result.rootQuickSafetyOrderingCount,
    depth:result.depth,nodes:result.nodes,move:result.move};
}

export function runPreliminaryBlunderProofTests(engine=WGE) {
  const afterBf4='rnbqkbnr/pp1p1ppp/2n5/4p3/4PB2/2NP4/PPP2PPP/RN1QKBNR b KQkq - 1 4';
  const proof=directlyPunishedHangingPiece(afterBf4,['c1f4','e5f4'],
    [{square:'f4',piece:'b',value:335,risk:'hanging'}]);
  const wrong=directlyPunishedHangingPiece(afterBf4,['c1f4','e5d4'],
    [{square:'f4',piece:'b',value:335,risk:'hanging'}]);
  requireTest(!!proof&&proof.reply==='e5f4'&&proof.square==='f4',
    'preliminary review recognizes a legal immediate capture of a hanging bishop');
  requireTest(wrong===null,
    'preliminary review does not claim a capture when the PV reply misses the hanging piece');
  return {passed:true,proof};
}

export function runQueenSafetyRegressionTests(engine=WGE) {
  const beforeQf6='r1b1kbnr/pp3ppp/3p4/q7/3QPp2/2NP4/PPP2PPP/R3KB1R w KQkq - 3 9';
  const afterQf6=engine.play(beforeQf6,'d4f6');
  requireTest(!!afterQf6,'queen-hanging regression position accepts the legal candidate move');
  const report=engine.analyzeDefensiveIntegrity(engine.toFEN(afterQf6),'w');
  requireTest(report.white.vulnerable.some(piece=>piece.square==='f6'&&piece.piece==='q'&&piece.risk==='hanging'),
    'queen moved to f6 is recognized as hanging to the g8-knight');
  const result=engine.bestMove(beforeQf6,{depth:1,maxDepth:1,maxNodes:300000,timeMs:10000,useBook:false});
  requireTest(result.depth>=1,
    'queen-hanging regression search completes at least one real search depth');
  requireTest(result.move!=='d4f6',
    'search rejects the queen-hanging Qf6 move in the recorded game position');
  const queenMoveSafety=result.rootQuickSafetyDiagnostics.find(item=>item.move==='d4f6');
  requireTest(!!queenMoveSafety&&queenMoveSafety.safetyPenaltyCp>=300,
    'root search applies a real centipawn penalty to a newly hanging queen, not just move ordering');
  requireTest(queenMoveSafety.newlyExposedAfterMove.some(item=>
    item.square==='f6'&&item.piece==='q'&&item.captureGain>=500),
    'safety audit confirms the queen can be legally captured and records the exchange gain');
  return {passed:true,move:result.move,depth:result.depth,nodes:result.nodes,
    queenMoveSafety,queenHanging:report.white.vulnerable.find(piece=>piece.square==='f6')};
}

export function runWGEArenaBlunderRegressionTests(engine=WGE) {
  const replay=sequence=>{
    let fen=engine.startFEN;
    for(const move of sequence) {
      const next=engine.play(fen,move);
      requireTest(!!next,'WGE Arena PGN replay move is legal: '+move);
      fen=engine.toFEN(next);
    }
    return fen;
  };
  const arenaLimits={
    depth:4,maxDepth:4,maxNodes:180000,timeMs:3500,
    useBook:false,allowClaimDraw:true
  };
  const beforeRxh2=replay([
    'd2d4','g8f6','c2c4','d7d6','g1f3','c8d7','b1c3','h7h6',
    'e2e4','f6e4','c3e4','f7f5','e4d6','e7d6','c1g5','h6g5',
    'f3g5','d8g5','d4d5','d7a4','d1a4','e8f7','f2f4','g5f4','g2g3'
  ]);
  const rookBlunder=engine.bestMove(beforeRxh2,arenaLimits);
  requireTest(rookBlunder.depth>=1,
    'recorded-game Rxh2 position completes a real search iteration');
  requireTest(rookBlunder.move!=='h8h2',
    'WGE Arena avoids Rxh2 while its queen on f4 is en prise to g3xf4');

  const beforeQxd6=replay([
    'd2d4','g8f6','c2c4','d7d6','g1f3','c8d7','b1c3','h7h6',
    'e2e4','f6e4','c3e4','f7f5','e4d6','e7d6','c1g5','h6g5',
    'f3g5','d8g5','d4d5','d7a4','d1a4','e8f7','f2f4','g5f4',
    'g2g3','h8h2','g3f4','h2h1','e1d2','h1h2','d2e3','h2b2',
    'a4a3','b2h2','a1e1','b8d7','e1e2','a8e8','e3d2','h2e2',
    'f1e2','a7a6'
  ]);
  const queenBlunder=engine.bestMove(beforeQxd6,arenaLimits);
  requireTest(queenBlunder.depth>=1,
    'recorded-game Qxd6 position completes a real search iteration');
  requireTest(queenBlunder.move!=='a3d6',
    'WGE Arena avoids Qxd6 when Bxd6 wins the queen');
  return {passed:true,rookBlunder:{move:rookBlunder.move,depth:rookBlunder.depth,
    nodes:rookBlunder.nodes,score:rookBlunder.score},
    queenBlunder:{move:queenBlunder.move,depth:queenBlunder.depth,
    nodes:queenBlunder.nodes,score:queenBlunder.score}};
}

export function runRecordedGameTacticalSafetyTests(engine=WGE) {
  const replay=sequence=>{
    let fen=engine.startFEN;
    for(const move of sequence) {
      const next=engine.play(fen,move);
      requireTest(!!next,'recorded-game fixture move is legal: '+move);
      fen=engine.toFEN(next);
    }
    return fen;
  };
  const beforeBf4=replay(['e2e4','c7c5','d2d3','e7e5','b1c3','b8c6']);
  const bishopChoice=engine.bestMove(beforeBf4,{
    depth:1,maxDepth:1,maxNodes:120000,timeMs:3500,useBook:false
  });
  requireTest(bishopChoice.move!=='c1f4',
    'engine refuses the recorded Bf4 bishop donation to exf4');

  const beforeRe6=replay([
    'e2e4','c7c5','d2d3','e7e5','b1c3','b8c6','c1f4','e5f4',
    'g1f3','d7d6','d3d4','c5d4','f3d4','c6d4','d1d4','d8a5',
    'd4f6','g8f6','e1c1','a5c3','b2c3','f6e4','d1e1','d6d5',
    'f2f3','f8a3','c1d1','e8g8','f3e4','f8d8','e4d5','d8d5',
    'f1d3','c8g4','d1d2','d5d3','c2d3','f4f3','h1g1','f3f2'
  ]);
  const promotionThreat=engine.bestMove(beforeRe6,{
    depth:2,maxDepth:2,maxNodes:220000,timeMs:5000,useBook:false
  });
  requireTest(promotionThreat.move!=='e1e6',
    'engine does not ignore the immediate ...fxg1=Q promotion threat');

  const beforePromotion=engine.play(beforeRe6,'e1e6');
  requireTest(!!beforePromotion,'recorded Re6 fixture move is legal for the follow-up test');
  const afterPromotion=engine.play(engine.toFEN(beforePromotion),'f2g1q');
  requireTest(!!afterPromotion,'recorded promotion capture is legal');
  const re8Position=engine.toFEN(afterPromotion);
  const re8Choice=engine.bestMove(re8Position,{
    depth:2,maxDepth:2,maxNodes:220000,timeMs:5000,useBook:false
  });
  requireTest(re8Choice.move!=='e6e8',
    'engine avoids the recorded rook move into the a8-rook capture line');

  const afterRxe8=engine.play(re8Position,'e6e8');
  requireTest(!!afterRxe8,'recorded Re8 fixture move is legal for the mate test');
  const afterBlackRook=engine.play(engine.toFEN(afterRxe8),'a8e8');
  requireTest(!!afterBlackRook,'recorded ...Rxe8 fixture move is legal');
  const mateThreatPosition=engine.toFEN(afterBlackRook);
  const afterH3=engine.play(mateThreatPosition,'h2h3');
  requireTest(!!afterH3,'recorded h3 blunder is legal');
  const afterH3Mate=engine.play(engine.toFEN(afterH3),'g1g2');
  requireTest(!!afterH3Mate&&engine.legalMoves(afterH3Mate).length===0,
    'recorded ...Qxg2 is verified as immediate checkmate after h3');
  const afterC4=engine.play(mateThreatPosition,'c3c4');
  requireTest(!!afterC4,'c3-c4 is a legal escape-square preparation');
  const afterC4Check=engine.play(engine.toFEN(afterC4),'g1g2');
  requireTest(!!afterC4Check&&engine.legalMoves(afterC4Check).some(move=>move.uci==='d2c3'),
    'c3-c4 leaves the king a legal escape from ...Qxg2+');
  const mateThreat=engine.bestMove(mateThreatPosition,{
    depth:3,maxDepth:3,maxNodes:300000,timeMs:8500,useBook:false
  });
  const mateThreatAudit=mateThreat.rootImmediateMateThreats||[];
  const h3Threat=mateThreatAudit.find(item=>item.move==='h2h3');
  const legalChoices=engine.legalMoves(mateThreatPosition);
  requireTest(!!h3Threat&&['g1g2','e8e2'].includes(h3Threat.matingReply),
    'root safety audit confirms h3 allows a legal immediate mating reply');
  requireTest(mateThreatAudit.length===legalChoices.length,
    'audit confirms every legal move in this already-lost position allows mate in one');
  return {passed:true,bishopChoice:bishopChoice.move,
    promotionThreat:promotionThreat.move,re8Choice:re8Choice.move,
    mateThreat:{move:mateThreat.move,depth:mateThreat.depth,nodes:mateThreat.nodes,
      score:mateThreat.score,pv:mateThreat.pv,rootImmediateMateThreats:mateThreatAudit,
      emergencyFallback:mateThreat.emergencyFallback,fallbackSource:mateThreat.fallbackSource}};
}

export function runStockfishMatchMetricTests() {
  const a=stockfishMatchSetup(1,2),b=stockfishMatchSetup(2,2);
  const c=stockfishMatchSetup(3,2),d=stockfishMatchSetup(4,2);
  const summary=summarizeStockfishMatches([
    {completed:true,outcome:'win',plies:100,wgeColor:'w'},
    {completed:true,outcome:'loss',plies:80,wgeColor:'b'},
    {completed:true,outcome:'draw',plies:120,wgeColor:'w'},
    {completed:true,outcome:'loss',plies:40,wgeColor:'b'},
    {completed:false,outcome:'loss',plies:10,wgeColor:'w'}
  ]);
  const cases=[
    ['four matches are scheduled per training batch',STOCKFISH_MATCH_GAMES===4],
    ['Stockfish match depth is fixed at 10',STOCKFISH_MATCH_DEPTH===10],
    ['each game is capped at 200 plies',STOCKFISH_MATCH_MAX_PLIES===200],
    ['paired matches use the same opening with opposite WGE colors',
      a.openingIndex===b.openingIndex&&a.wgeColor==='w'&&b.wgeColor==='b'&&
      c.openingIndex===d.openingIndex&&c.openingIndex!==a.openingIndex&&c.wgeColor==='w'&&d.wgeColor==='b'],
    ['match score includes wins and half points for draws',summary.scorePercent===37.5],
    ['mean plies is calculated over completed games only',summary.games===4&&summary.meanPlies===85],
    ['mean loss plies isolates games lost by WGE',summary.meanLossPlies===60],
    ['results are split by WGE color',summary.white.games===2&&summary.black.losses===2],
    ['empty match history has no invented average',summarizeStockfishMatches([]).meanPlies===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),summary};
}


export function runTacticalChainAuditTests(engine=WGE) {
  const queenTrap='4k3/8/5n2/8/6Q1/8/8/4K3 w - - 0 1';
  const before=engine.toFEN(engine.position(queenTrap));
  const audit=engine.analyzeTacticalChain(queenTrap,'g4h5',{
    depth:4,branchLimit:3,maxNodes:140
  });
  const searched=engine.bestMove(queenTrap,{
    depth:1,maxDepth:1,timeMs:2200,maxNodes:60000,
    useBook:false,searchMoves:['g4h5']
  });
  const chainSearch=searched.rootTacticalChainAudits?.find(item=>item.move==='g4h5');
  const lineIsLegal=!!audit&&audit.line.every((move,index)=>{
    let fen=engine.toFEN(engine.play(queenTrap,'g4h5'));
    for(let i=0;i<=index;i++) {
      const next=engine.play(fen,audit.line[i]);
      if(!next)return false;
      fen=engine.toFEN(next);
    }
    return true;
  });
  const cases=[
    ['rejects illegal tactical-chain candidate moves',engine.analyzeTacticalChain(queenTrap,'g4h9')===null],
    ['finds the immediate legal knight capture in a queen-trap line',
      !!audit&&audit.line[0]==='f6h5'],
    ['quantifies the forced material loss instead of relying on attack counts',
      !!audit&&audit.netLossCp>=500&&(audit.probableMaterialLoss||audit.forcedMaterialLoss)&&audit.branchPruned&&!audit.forcedMaterialLoss],
    ['returns a bounded legal continuation',!!audit&&audit.nodes<=180&&lineIsLegal],
    ['distinguishes selective pruning from a genuinely exhausted node budget',!!audit&&audit.branchPruned&&((audit.truncated&&audit.verdict==='incomplete-major-material-loss')||(!audit.truncated&&audit.verdict==='selective-major-material-loss'))],
    ['records concrete tactical features along the selected line',!!audit&&audit.lineDetails?.[0]?.features?.some(item=>item.type==='capture'&&item.value===900)],
    ['integrates the tactical-chain penalty into risky root candidates',
      !!chainSearch&&chainSearch.chainPenaltyCp>0],
    ['does not mutate the source position',engine.toFEN(engine.position(queenTrap))===before]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),audit,search:chainSearch};
}

export function runDamianoDefenseTrapTests(engine=WGE) {
  const fen='rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
  const audit=engine.analyzeOpeningTrap(fen,'f7f6');
  let current=engine.toFEN(engine.play(fen,'f7f6')),lineLegal=!!audit&&!!current,failedMove=null;
  for(const move of (audit?.line||[])) {
    const next=engine.play(current,move);
    if(!next){lineLegal=false;failedMove={move,fen:current};break;}
    current=engine.toFEN(next);
  }
  const searched=engine.bestMove(fen,{
    depth:1,maxDepth:1,timeMs:2200,maxNodes:60000,
    useBook:false,searchMoves:['f7f6']
  });
  const integrated=searched.rootOpeningTrapDiagnostics?.find(item=>item.move==='f7f6');
  const choice=engine.bestMove(fen,{
    depth:1,maxDepth:1,timeMs:2600,maxNodes:60000,
    useBook:false,searchMoves:['f7f6','g8f6']
  });
  const afterF6=engine.play(fen,'f7f6');
  const whiteRefutation=afterF6?engine.bestMove(engine.toFEN(afterF6),{
    depth:3,maxDepth:3,timeMs:1800,maxNodes:90000,useBook:false
  }):null;
  const afterNxe5=afterF6&&engine.play(engine.toFEN(afterF6),'f3e5');
  const blackAcceptance=afterNxe5&&engine.play(engine.toFEN(afterNxe5),'f6e5');
  const whiteResponseAudit=whiteRefutation?.rootDamianoResponseDiagnostics?.find(item=>item.move==='f3e5');
  const cases=[
    ['recognizes the Damiano Defense refutation after ...f6',!!audit&&audit.name==='Damiano Defense tactical refutation'],
    ['verifies the complete legal Nxe5-fxe5-Qh5+ line',lineLegal&&audit?.line?.length===7],
    ['confirms the final queen captures the h8 rook',lineLegal&&current.split(' ')[0].split('/')[0].endsWith('Q')&&audit.line.at(-1)==='e5h8'],
    ['assigns a serious tactical penalty to ...f6',!!audit&&audit.penaltyCp>=600&&audit.verdict==='major-tactical-refutation'],
    ['integrates the opening-trap penalty into root search',!!integrated&&integrated.penaltyCp>=600],
    ['chooses normal knight development over ...f6 when both are available',choice.move==='g8f6'],
    ['plays Nxe5 against ...f6 in an unrestricted White search; result='+JSON.stringify({move:whiteRefutation?.move,score:whiteRefutation?.score,depth:whiteRefutation?.depth,audit:whiteResponseAudit,diagnostics:whiteRefutation?.rootDamianoResponseDiagnostics}),whiteRefutation?.move==='f3e5'],
    ['integrates the verified Damiano refutation bonus into White root search',!!whiteResponseAudit&&whiteResponseAudit.bonusCp>=650],
    ['PV starts with the actual Damiano refutation selected by WGE',!!whiteRefutation?.move&&whiteRefutation.pv?.[0]===whiteRefutation.move],
    ['does not mislabel unrelated moves as the Damiano trap',engine.analyzeOpeningTrap(fen,'g8f6')===null]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),audit,search:integrated,
    whiteRefutation:whiteRefutation?{move:whiteRefutation.move,score:whiteRefutation.score,depth:whiteRefutation.depth}:null,
    whiteResponse:whiteRefutation?{move:whiteRefutation.move,score:whiteRefutation.score,depth:whiteRefutation.depth,
      audit:whiteResponseAudit||null}:null};
}

export function runTacticalOrderingSafetyTests(engine=WGE) {
  // A protected queen attacked by a knight is not a winning fork by itself.
  const protectedTarget='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const move='e2e3';
  const diagnostic=engine.analyzeTacticalOrder(protectedTarget,move);
  requireTest(!!diagnostic,'tactical ordering diagnostic accepts a legal move');
  // The chosen fixture is deliberately non-tactical; no invented fork bonus.
  requireTest(diagnostic.orderingBonus===0,
    'ordinary quiet move receives no speculative fork/pin bonus');
  return {passed:true,diagnostic};
}

export function runSearchNodeBudgetTests(engine = WGE) {
  const result = engine.bestMove(engine.startFEN, {
    depth: 10, maxDepth: 10, maxNodes: 10000, timeMs: 10000,
    useBook: false, fastMode: true
  });
  const legal = engine.legalMoves(engine.startFEN).some(move => move.uci === result.move);
  const cases = [
    ['hard node budget is never exceeded, including the rejected tick', result.nodes <= 10000],
    ['interrupted search still returns a legal fallback move', legal]
  ];
  for (const [name, passed] of cases) requireTest(passed, name);
  return { passed: true, checks: cases.map(([name]) => name), sample: {
    nodes: result.nodes, depth: result.depth, move: result.move
  }};
}

export function runPruningDiagnosticsTests(engine = WGE) {
  const fen='r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9';
  const result=engine.bestMove(fen,{
    depth:5,maxDepth:5,timeMs:3500,maxNodes:140000,
    useBook:false,fastMode:true
  });
  const endgame='8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1';
  const endgameInfo=engine.endgameInfo(endgame);
  const cases=[
    ['LMR is exercised in a middlegame search',result.lmrReductions>0],
    ['LMR performs full-depth re-searches when reduced moves beat alpha',result.lmrResearches<=result.lmrReductions],
    ['Null Move Pruning is attempted when material makes it safe',result.nullMoveAttempts>0],
    ['zugzwang-sensitive rook ending disables null-move pruning',endgameInfo.zugzwangSensitive===true]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:{
    depth:result.depth,nodes:result.nodes,nullMoveAttempts:result.nullMoveAttempts,
    nullCutoffs:result.nullCutoffs,lmrReductions:result.lmrReductions,
    lmrResearches:result.lmrResearches,endgameInfo
  }};
}

export function runBoundedCheckExtensionTests(engine = WGE) {
  // 1.Rd8+ forces the search into a checked node. The extension must still
  // activate, but it now consumes the same one-per-line budget as other
  // selective extensions instead of chaining indefinitely.
  const fen='4k3/8/8/8/8/8/8/K2R4 w - - 0 1';
  const result=engine.bestMove(fen,{
    depth:2,maxDepth:2,timeMs:1200,maxNodes:40000,
    useBook:false,searchMoves:['d1d8']
  });
  const cases=[
    ['forced checking move is searched',result.move==='d1d8'],
    ['check extension remains active but bounded',result.checkExtensions>0&&result.checkExtensions<=result.nodes]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),sample:{
    move:result.move,depth:result.depth,nodes:result.nodes,
    checkExtensions:result.checkExtensions
  }};
}

export function runTrainingPositionSamplingTests(engine = WGE) {
  const endgame='8/5pk1/6p1/3R4/8/5PK1/8/8 w - - 0 1';
  const middlegame='r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 15';
  const firstEndgame=shouldSampleTrainingPosition(72,endgame,engine,false);
  const alreadySampled=shouldSampleTrainingPosition(80,endgame,engine,true);
  const ordinary=shouldSampleTrainingPosition(72,middlegame,engine,false);
  const checkpoint=shouldSampleTrainingPosition(24,engine.startFEN,engine,false);
  const cases=[
    ['first late endgame position is sampled',firstEndgame.sample&&firstEndgame.phase==='endgame'&&firstEndgame.endgameSampled],
    ['later endgame positions are not repeatedly sampled',!alreadySampled.sample&&alreadySampled.endgameSampled],
    ['ordinary middlegame is not misclassified as a late endgame sample',!ordinary.sample&&ordinary.phase==='middlegame'],
    ['existing spread-out checkpoints remain sampled',checkpoint.sample]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{firstEndgame,alreadySampled,ordinary,checkpoint}};
}

export function runTrainingTerminalStatusTests(engine = WGE) {
  const start = engine.startFEN;
  const half50 = start.replace(' 0 1', ' 100 51');
  const half75 = start.replace(' 0 1', ' 150 76');
  const bareKings = '7k/8/8/8/8/8/8/7K w - - 0 1';
  const mate75 = '7k/6Q1/6K1/8/8/8/8/8 b - - 150 1';
  const cases = [
    ['ordinary training position continues', trainingGameTerminalStatus(engine, start, []) === null],
    ['training auto-claims threefold repetition', trainingGameTerminalStatus(engine, start, [start, start]) === 'claimed-threefold-repetition'],
    ['training auto-claims the fifty-move draw', trainingGameTerminalStatus(engine, half50, []) === 'claimed-fifty-move-rule'],
    ['training stops on automatic fivefold repetition', trainingGameTerminalStatus(engine, start, [start, start, start, start]) === 'fivefold-repetition'],
    ['training stops on the automatic seventy-five-move draw', trainingGameTerminalStatus(engine, half75, []) === 'seventy-five-move-rule'],
    ['training recognizes dead positions', trainingGameTerminalStatus(engine, bareKings, []) === 'insufficient-material'],
    ['checkmate takes precedence over the seventy-five-move rule', trainingGameTerminalStatus(engine, mate75, []) === 'checkmate']
  ];
  for (const [name, passed] of cases) requireTest(passed, name);
  return { passed: true, checks: cases.map(([name]) => name) };
}

export function runQuiescenceEarlyCutoffTests(engine=WGE) {
  const checkmate='7k/6Q1/6K1/8/8/8/8/8 b - - 0 1';
  const stalemate='7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
  const mateInOne='7k/5Q2/5K2/8/8/8/8/8 w - - 0 1';
  const mate=engine.analyzeQuiescence(checkmate);
  const stale=engine.analyzeQuiescence(stalemate);
  const cutoff=engine.analyzeQuiescence(mateInOne,-Infinity,-10000);
  const cases=[
    ['quiescence recognizes checkmate before draw/stand-pat handling',mate.score===-30000],
    ['quiescence recognizes stalemate without a full candidate list',stale.score===0],
    ['stand-pat cutoff still detects a legal immediate mate',cutoff.score>29000]
  ];
  for(const [name,passed] of cases)requireTest(passed,name);
  return {passed:true,checks:cases.map(([name])=>name),samples:{mate,stalemate:stale,mateInOne:cutoff}};
}

export function runEvaluationSharedScanTests(engine=WGE) {
  const fens=[
    engine.startFEN,
    'r1bqk2r/pp1n1ppp/2p1pn2/2bp4/2BPP3/2N2N2/PPP2PPP/R1BQ1RK1 w kq - 0 8',
    'r3k2r/ppp2ppp/2n1bn2/3qp3/3P4/2P1PN2/PP3PPP/RNBQ1RK1 w kq - 0 9',
    '8/8/4k3/3p4/3P4/4K3/8/8 w - - 0 1',
    'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'
  ];
  const results=fens.map(fen=>engine.analyzeEvaluationScanParity(fen));
  requireTest(results.every(item=>item.passed),
    'shared evaluation scan preserves phase, pawn structure and middlegame plan profiles');
  return {passed:true,positions:results.length};
}

export function runAllWGETests(engine = WGE) {
  return {
    damianoDefenseTrap: runDamianoDefenseTrapTests(engine),
    tacticalChainAudit: runTacticalChainAuditTests(engine),
    mandatoryMoveSafety: runMandatoryMoveSafetyTests(engine),
    perft: runPerftSuite(engine),
    specialMoves: runSpecialMoveTests(engine),
    gameStatus: runGameStatusTests(engine),
    materialStrategy: runMaterialStrategyTests(engine),
    positionalExchange: runPositionalExchangeTests(engine),
    defensiveTactics: runDefensiveTacticalTests(engine),
    safeMinorMobility: runSafeMinorMobilityTests(engine),
    pawnStructure: runPawnStructureTests(engine),
    endgameIntelligence: runEndgameIntelligenceTests(engine),
    legalTacticalStatus: runLegalTacticalStatusTests(engine),
    openingTheory: runOpeningTheoryTests(engine),
    albinCountergambitTheory: runAlbinCountergambitTheoryTests(engine),
    openingIntelligence: runOpeningIntelligenceTests(engine),
    middlegameSafety: runMiddlegameSafetyTests(engine),
    dynamicPieceSafety: runDynamicPieceSafetyTests(engine),
    searchTreeTacticalExtensions: runSearchTreeTacticalExtensionTests(engine),
    captureRecaptureExtensions: runCaptureRecaptureExtensionTests(engine),
    exchangeAwareQuiescence: runExchangeAwareQuiescenceTests(engine),
    zwischenzugQuiescence: runZwischenzugQuiescenceTests(engine),
    quietCheckQuiescence: runQuietCheckQuiescenceTests(engine),
    quietDefensiveEvasionQuiescence: runQuietDefensiveEvasionQuiescenceTests(engine),
    quiescenceEarlyCutoffs: runQuiescenceEarlyCutoffTests(engine),
    evaluationSharedScan: runEvaluationSharedScanTests(engine),
    checkingQueenTempo: runCheckingQueenTempoTests(engine),
    queenExposureExtension: runQueenExposureExtensionTests(engine),
    middlegamePlans: runMiddlegamePlanTests(engine),
    minorPieceComparison: runMinorPieceComparisonTests(engine),
    openingMinorPiecePlacement: runOpeningMinorPiecePlacementTests(engine),
    searchAttackMap: runSearchAttackMapTests(engine),
    randomizedPositionIntegrity: runRandomizedPositionIntegrityTests(engine),
    legalMoveUndo: runLegalMoveUndoTests(engine),
    rootAuditBudget: runRootAuditBudgetTests(engine),
    preliminaryBlunderProof: runPreliminaryBlunderProofTests(engine),
    queenSafetyRegression: runQueenSafetyRegressionTests(engine),
    recordedGameTacticalSafety: runRecordedGameTacticalSafetyTests(engine),
    wgeArenaBlunderRegression: runWGEArenaBlunderRegressionTests(engine),
    defensiveStructureMoveAudit: runDefensiveStructureMoveAuditTests(engine),
    branchingLegalExchange: runBranchingLegalExchangeTests(engine),
    legalTacticalSafety: runLegalTacticalSafetyTests(engine),
    defensiveIntegrity: runDefensiveIntegrityTests(engine),
    twoPlySafetyAudit: runTwoPlySafetyAuditTests(engine),
    prophylacticThreatForecast: runProphylacticThreatForecastTests(engine),
    evaluationParameters: runEvaluationParameterTests(engine),
    trainingTerminalStatus: runTrainingTerminalStatusTests(engine),
    trainingPositionSampling: runTrainingPositionSamplingTests(engine),
    autonomousTrainingSchedule: runAutonomousTrainingScheduleTests(),
    trainingCandidateMutation: runTrainingCandidateMutationTests(),
    trainingMemory: runTrainingMemoryTests(),
    learningCore: runLearningCoreTests(),
    tacticalOrderingSafety: runTacticalOrderingSafetyTests(engine),
    tacticalMotifRecognition: runTacticalMotifRecognitionTests(engine),
    tacticalMotifSearchIntegration: runTacticalMotifSearchIntegrationTests(engine),
     tacticalTraining: runTacticalTrainingTests(engine),
    tacticalCurriculumExamCompletion: runTacticalCurriculumExamCompletionTests(engine),
    adaptiveCurriculum: runAdaptiveCurriculumTests(engine),
    stockfishTeacher: runStockfishTeacherTests(),
    stockfishMatchMetrics: runStockfishMatchMetricTests(),
    teacherLibrary: runTeacherLibraryTests(engine),
    sprt: runSprtTests(),
    openingDiversity: runOpeningDiversityTests(engine),
    strategicPlanDiversity: runStrategicPlanDiversityTests(engine),
    repetitionAwareSearch: runRepetitionAwareSearchTests(engine),
    rootScoreIsolation: runRootScoreIsolationTests(engine),
    interruptedSearchFallback: runInterruptedSearchFallbackTests(engine),
    boundedCheckExtensions: runBoundedCheckExtensionTests(engine),
    searchNodeBudget: runSearchNodeBudgetTests(engine),
    pruningDiagnostics: runPruningDiagnosticsTests(engine)
  };
}
