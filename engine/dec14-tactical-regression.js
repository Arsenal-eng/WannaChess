import { WGE } from './wge.js';

const replay = sequence => {
  let fen = WGE.startFEN;
  for (const move of sequence) {
    const next = WGE.play(fen, move);
    if (!next) throw new Error('Illegal Dec 14 fixture move: ' + move);
    fen = WGE.toFEN(next);
  }
  return fen;
};

const common = [
  'e2e4','e7e5','b1c3','b8c6','g1f3','d8f6','c3d5','f6d8',
  'd2d4','f8d6','c2c4','e5d4','f3d4','c6e7','d4e7','d8e7',
  'f2f3','e7h4','e1e2','d6h2','d5c6','b7c6','c1e3','c8e6',
  'c6?'
];

// Keep the recorded line in UCI so each checkpoint is reconstructed by the
// engine's own legal move generator, rather than relying on hand-written FENs.
const checkpoints = [
  {
    name: 'bishop walks onto the d-file rook',
    sequence: [
      'e2e4','e7e5','b1c3','b8c6','g1f3','d8f6','c3d5','f6d8',
      'd2d4','f8d6','c2c4','e5d4','f3d4','c6e7','d4e7','d8e7',
      'f2f3','e7h4','e1e2','d6h2','d5c6','b7c6','c1e3','c8e6',
      'h2h?'
    ],
    forbiddenMove: 'e3d4'
  },
  {
    name: 'second bishop is captured on d3',
    sequence: [
      'e2e4','e7e5','b1c3','b8c6','g1f3','d8f6','c3d5','f6d8',
      'd2d4','f8d6','c2c4','e5d4','f3d4','c6e7','d4e7','d8e7',
      'f2f3','e7h4','e1e2','d6h2','d5c6','b7c6','c1e3','c8e6',
      'h2h?'
    ],
    forbiddenMove: 'e3d3'
  }
];

void common;
void checkpoints;
