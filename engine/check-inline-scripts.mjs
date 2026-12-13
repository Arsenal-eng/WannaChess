import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const files = ['index.html', 'wge.html'];
const temp = await mkdtemp(join(tmpdir(), 'wannachess-inline-'));
let checked = 0;
try {
  for (const file of files) {
    const html = await readFile(new URL(file, root), 'utf8');
    const scripts = [...html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script>/gi)];
    for (let i = 0; i < scripts.length; i++) {
      const attrs = scripts[i][1] || '';
      if (/\\bsrc\\s*=/.test(attrs)) continue;
      const type = (attrs.match(/\\btype\\s*=\\s*["']([^"']+)["']/i) || [])[1] || '';
      if (type && !/^(?:module|text\\/javascript|application\\/javascript)$/i.test(type)) continue;
      const extension = type.toLowerCase() === 'module' ? '.mjs' : '.cjs';
      const path = join(temp, file.replace(/[^a-z0-9]/gi, '_') + '-' + i + extension);
      await writeFile(path, scripts[i][2], 'utf8');
      const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
      if (result.status !== 0) {
        process.stderr.write('Inline script syntax error in ' + file + ' block ' + i + '\\n');
        process.stderr.write(result.stderr || result.stdout || '');
        process.exitCode = 1;
        break;
      }
      checked++;
    }
    if (process.exitCode) break;
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
if (!process.exitCode) console.log('Checked ' + checked + ' inline JavaScript blocks.');
