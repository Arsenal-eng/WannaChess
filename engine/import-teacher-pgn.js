import fs from 'node:fs/promises';
import { WGE } from './wge.js';
import { parseTeacherPgn, addTeacherGames, createTeacherLibrary, summarizeTeacherLibrary, normalizeTeacherSource } from './teacher-library.js';

const [, , sourceArg, pgnPath] = process.argv;
const source = normalizeTeacherSource(sourceArg);
if (!source || !pgnPath) {
  console.error('Usage: node engine/import-teacher-pgn.js "Mittens|Torch|Stockfish 19" path/to/games.pgn');
  process.exit(2);
}
const pgn = await fs.readFile(pgnPath, 'utf8');
if (pgn.length > 10 * 1024 * 1024) throw new Error('PGN import is limited to 10 MB per batch.');
const parsed = parseTeacherPgn(WGE, pgn, source, { maxGames: 100 });
if (!parsed.games.length) {
  console.error(JSON.stringify({ imported: 0, errors: parsed.errors }, null, 2));
  process.exit(1);
}
const libraryPath = new URL('./training/teacher-library.json', import.meta.url);
let current;
try {
  current = JSON.parse(await fs.readFile(libraryPath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  current = createTeacherLibrary();
}
const library = addTeacherGames(current, parsed.games);
await fs.mkdir(new URL('.', libraryPath), { recursive: true });
await fs.writeFile(libraryPath, JSON.stringify(library, null, 2) + '\\n');
console.log(JSON.stringify({
  importedGames: library.games.length - (current.games || []).length,
  parsedGames: parsed.games.length,
  parsedPositions: parsed.positions.length,
  errors: parsed.errors,
  summary: summarizeTeacherLibrary(library)
}, null, 2));
