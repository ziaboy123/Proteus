import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Writes the service worker with a list of everything the page needs, so it can work with no internet. */
export function offline(): Plugin {
  let out = '';
  return {
    name: 'offline', apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const all = (fs.readdirSync(out, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(out, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();
      // The Office and reading engines are big, so they're kept the first time they're used instead.
      const files = all.filter((f) => !/^(engines|samples|tests)\/|sw\.js$|share\.png$|\.map$|\.(gz|br)$|licences\.txt$|vietnamese/.test(f)), engines = all.filter((f) => f.startsWith('engines/'));
      const hash = (list: string[]) => { const h = createHash('sha256'); for (const f of list) h.update(f).update(fs.readFileSync(path.join(out, f))); return h.digest('hex').slice(0, 12); };
      const code = fs.readFileSync(path.resolve(import.meta.dirname, 'src/sw.js'), 'utf8');
      fs.writeFileSync(path.join(out, 'sw.js'), code.replace("'__FILES__'", JSON.stringify(files.map((f) => (f === 'index.html' ? './' : f)))).replace('__PAGE__', hash(files)).replace('__ENGINES__', hash(engines)));
    },
  };
}
