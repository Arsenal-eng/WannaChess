import { WGE } from './wge.js';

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

export function runAllWGETests(engine = WGE) {
  return {
    perft: runPerftSuite(engine),
    specialMoves: runSpecialMoveTests(engine)
  };
}
