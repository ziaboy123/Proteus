// Checks that nothing on the page works until someone chooses a file. Then runs every conversion Proteus offers
// in a real browser, and checks each result with something other than Proteus.
// OUT is where the results go, BROWSER is chrome or webkit, and ONLY picks the ones with that in their name.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import * as mupdf from 'mupdf';
import { chromium, webkit } from 'playwright-core';
import { kinds } from '../src/formats.ts';
import { serve } from './serve.mjs';

const { SAMPLES = 'tests/files', OUT = 'test-output/files', BROWSER = 'chrome', ONLY = '', SITE = 'test-output/site' } = process.env;
fs.mkdirSync(OUT, { recursive: true });
const { server, missing, asked, base } = await serve(SITE, SAMPLES);

const words = { rich: 'Harbour', sheet: 'Cleat', report: 'Harbour', book: 'tide came in', notes: 'north wall', page: 'Hello', scan: 'Harbour', form: 'Member' };
const pdfText = (b) => { const d = mupdf.Document.openDocument(b, 'a.pdf'); return Array.from({ length: d.countPages() }, (_, i) => d.loadPage(i).toStructuredText('').asText()).join(' '); };
const inZip = (b, name) => { const z = unzipSync(b); return Object.entries(z).filter(([n]) => name.test(n)).map(([, d]) => strFromU8(d).replace(/<[^>]+>/g, '')).join(' '); };

/** Gives back what's wrong with a result, or nothing when it's fine. */
function check(name, data, want) {
  const ext = name.split('.').pop(), has = (s) => (!want || s.replace(/\s+/g, ' ').includes(want) ? '' : `"${want}" is missing from: ${s.replace(/\s+/g, ' ').slice(0, 120)}`);
  if (ext === 'zip') { const files = Object.entries(unzipSync(data)); return files.map(([n, d]) => check(n, d, /\.(md|csv|txt|html)$/.test(n) ? want : '')).find(Boolean) ?? (files.length > 1 ? '' : 'ZIP with only one file'); }
  if (want === 'LOCKED') return mupdf.Document.openDocument(data, 'a.pdf').needsPassword() ? '' : "it isn't locked";
  if (ext === 'pdf') return has(pdfText(data));
  if (ext === 'docx') return has(inZip(data, /word\/document\.xml/));
  if (ext === 'pptx') return has(inZip(data, /slides\/slide\d+\.xml/));
  if (ext === 'xlsx') return has(inZip(data, /worksheets|sharedStrings/));
  if (/^od[tsp]$/.test(ext)) return has(inZip(data, /content\.xml/));
  if (ext === 'epub') return has(inZip(data, /chapter.*\.xhtml/));
  if (/^(txt|html|md|csv|rtf)$/.test(ext)) return has(strFromU8(data));
  const file = path.join(OUT, `check-${process.pid}.${ext}`);
  fs.writeFileSync(file, data);
  try {
    const seen = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'format', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), width = Number(seen.match(/pixelWidth: (\d+)/)?.[1]);
    return width > 0 ? '' : `macOS can't open it: ${seen.slice(0, 80)}`;
  } catch (e) { return `macOS can't open it: ${String(e.stderr).slice(0, 100)}`; } finally { fs.rmSync(file, { force: true }); }
}

const jobs = [];
const sample = (f) => ({ name: f, url: `/samples/${f}` });
for (const f of fs.readdirSync(SAMPLES).sort()) {
  const [stem, ext] = f.split('.'), kind = Object.values(kinds).find((k) => k.opens.includes(ext));
  if (!kind || stem === 'form' || stem === 'clear') continue;
  for (const to of kind.into) jobs.push([`${f} -> ${to}`, [f], { to }, words[stem] && !['jpg', 'png', 'webp', 'tiff'].includes(to) ? (stem === 'scan' && to === 'pptx' ? '' : stem === 'report' && to === 'xlsx' ? 'Mooring' : words[stem]) : '']);
}
const area = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
jobs.push(
  ['clear.png -> jpg', ['clear.png'], { to: 'jpg' }], ['clear.png -> gif', ['clear.png'], { to: 'gif' }], ['clear.png -> tiff', ['clear.png'], { to: 'tiff' }], ['clear.png -> pdf', ['clear.png'], { to: 'pdf' }],
  ['3 photos -> one pdf', ['photo.heic', 'photo.png', 'photo.jpg'], { to: 'pdf' }], ['2 pdfs -> docx zip', ['report.pdf', 'form.pdf'], { to: 'docx' }],
  ['join pdf + word + photo + book', ['report.pdf', 'rich.docx', 'photo.heic', 'book.mobi'], { tool: 'join' }, 'tide came in'],
  ...['little', 'lot', 'most'].flatMap((level) => ['photo.jpg', 'photo.png', 'photo.heic', 'clear.png', 'scan.pdf'].map((f) => [`${f} smaller: ${level}`, [f], { tool: 'smaller', level }])),
  ['photo.jpg resize', ['photo.jpg'], { tool: 'resize', width: 400 }], ['photo.heic resize half', ['photo.heic'], { tool: 'resize', percent: 50 }],
  ['photo.jpg crop', ['photo.jpg'], { tool: 'crop', area }], ['photo.png rotate', ['photo.png'], { tool: 'rotate', turn: 90, flip: true }],
  ['photo.jpg no location', ['photo.jpg'], { tool: 'place' }], ['photo.heic no location', ['photo.heic'], { tool: 'place' }], ['photo.png no location', ['photo.png'], { tool: 'place' }],
  ['scan.pdf searchable', ['scan.pdf'], { tool: 'scan', language: 'eng' }, 'Harbour'], ['report.pdf split', ['report.pdf'], { tool: 'split', groups: [[0], [1, 2]], names: ['page 1', 'pages 2-3'] }],
  ['report.pdf lock', ['report.pdf'], { tool: 'lock', password: 'a,b' }, 'LOCKED'], ['report.pdf strip', ['report.pdf'], { tool: 'strip' }, 'Harbour'],
);

const browser = BROWSER === 'webkit' ? await webkit.launch({ executablePath: process.env.WEBKIT }) : await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) console.log('  console:', m.text().slice(0, 220)); });
await page.goto(`${base}/proteus/tests/page.html`);
await page.waitForFunction(() => window.ready, null, { timeout: 30000 });
console.log(`${BROWSER} ${browser.version()}, isolated: ${await page.evaluate(() => crossOriginIsolated)}`);

let pass = 0;
const slow = [], notes = [], failed = [];

// ---- The page itself ----

const heading = (p) => p.locator('.title').innerText();
const walks = {
  'page: nothing works until someone chooses their own file': async (p) => {
    const front = await heading(p);
    const moved = async (after) => { await p.waitForTimeout(1000); return await heading(p) === front && !(await p.locator('.tiles, .actions, .bar').count()) ? '' : `${after} opened "${await heading(p)}"`; };
    for (const button of await p.locator('.sheet').getByRole('button').all()) {
      const name = await button.innerText();
      await button.click();
      const wrong = await moved(`pressing "${name}"`);
      if (wrong) return wrong;
    }
    const picker = p.locator('input[type=file]');
    await picker.dispatchEvent('change'); // closed without choosing anything
    const wrong = await moved('closing the file picker');
    if (wrong) return wrong;
    await picker.setInputFiles({ name: 'my notes.txt', mimeType: 'text/plain', buffer: Buffer.from('My own words.') });
    await p.locator('.tiles').waitFor();
    return (await p.locator('.picked').innerText()).includes('my notes.txt') ? '' : "it didn't open the file that was chosen";
  },
};
for (const [name, walk] of Object.entries(walks).filter(([t]) => t.includes(ONLY))) {
  const visit = await browser.newContext({ serviceWorkers: 'block' }), p = await visit.newPage();
  p.setDefaultTimeout(20000);
  let wrong;
  try { await p.goto(`${base}/proteus/`); await p.locator('.title').waitFor(); wrong = await walk(p); } catch (e) { wrong = e.message.split('\n')[0]; }
  if (wrong) { failed.push(name); console.log('FAIL', name, '|', wrong); } else pass++;
  await visit.close();
}

// ---- Every conversion ----

for (const [title, files, action, want] of jobs.filter(([t]) => t.includes(ONLY))) {
  let r;
  try { r = await Promise.race([page.evaluate(([f, a]) => window.go(f, a), [files.map(sample), action]), new Promise((_, no) => setTimeout(() => no(new Error('took over 45 seconds')), 45000))]); } catch (e) { r = { failed: '', why: e.message.slice(0, 200) }; }
  let wrong = r.data === undefined ? `${r.failed} [${r.why}]` : '';
  if (!wrong) {
    const data = new Uint8Array(Buffer.from(r.data, 'base64'));
    fs.writeFileSync(path.join(OUT, title.replace(/[^\w.+-]+/g, '_') + '.' + r.name.split('.').pop()), data);
    try { wrong = check(r.name, data, want); } catch (e) { wrong = `check failed: ${e.message.slice(0, 160)}`; }
    if (r.ms > 5000) slow.push(`${title} ${(r.ms / 1000).toFixed(1)}s`);
    if (r.notes.length) notes.push(`${title}: ${r.notes.join(' ')}`);
  }
  if (wrong) { failed.push(title); console.log('FAIL', title, '|', wrong); } else pass++;
}
for (const big of ['soffice.wasm.bin', 'soffice.data.bin']) if (asked.filter((url) => url.endsWith(big)).length > 1) { failed.push(big); console.log('FAIL', big, '| it was downloaded more than once'); }
console.log(`${pass} passed, ${failed.length} failed`);
if (slow.length) console.log('slow:', slow.join('; '));
if (missing.size) console.log('missing files asked for:', [...missing].join(' '));
if (process.env.NOTES) console.log(notes.join('\n'));
await browser.close();
server.close();
