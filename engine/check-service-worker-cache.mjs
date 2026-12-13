import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const cacheMatch = sw.match(/const APP_FILES = (\[[\s\S]*?\]);/);
if (!cacheMatch) throw new Error('Service worker APP_FILES list is missing.');
const appFiles = new Set(JSON.parse(cacheMatch[1]));
const workers = ['./engine/wge-worker.js', './engine/wge-training-worker.js'];

for (const workerPath of workers) {
  if (!appFiles.has(workerPath)) throw new Error('Service worker does not precache ' + workerPath);
  const source = await readFile(new URL('../' + workerPath.slice(2), import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from\s+['"]([^'"]+\.js)['"]/g)].map(match => match[1]);
  for (const specifier of imports) {
    if (!specifier.startsWith('.')) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(workerPath), specifier));
    const cachePath = './' + resolved.replace(/^\.\//, '');
    if (!appFiles.has(cachePath)) {
      throw new Error('Service worker does not precache ' + cachePath + ' imported by ' + workerPath);
    }
  }
}

console.log('Service worker precaches all local worker module dependencies.');
