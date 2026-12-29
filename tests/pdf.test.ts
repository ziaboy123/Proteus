import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import * as mupdf from 'mupdf';
import { plain } from '../src/lib/doc.ts';
import { cleanJpeg, jpegExif } from '../src/lib/jpeg.ts';
import { hasText, readPages, toDoc } from '../src/pdf/content.ts';
import * as edit from '../src/pdf/edit.ts';
import * as render from '../src/pdf/render.ts';
import { toDocx } from '../src/write/docx.ts';
import { toEpub } from '../src/write/epub.ts';
import { toPptx } from '../src/write/pptx.ts';
import { toHtml, toMarkdown, toText } from '../src/write/text.ts';
import { toXlsx } from '../src/write/xlsx.ts';
import * as samples from './samples.ts';

const quiet = () => {}, out = process.env.OUT ?? 'test-output';
fs.mkdirSync(out, { recursive: true });
const keep = (name: string, data: Uint8Array | string) => { fs.writeFileSync(`${out}/${name}`, data); return data; };
const open = (b: Uint8Array) => mupdf.Document.openDocument(b, 'a.pdf').asPDF()!;
const words = (b: Uint8Array, page?: number) => { const d = open(b); return Array.from({ length: d.countPages() }, (_, i) => (page === undefined || page === i ? d.loadPage(i).toStructuredText('').asText() : '')).join('\n').replace(/\s+/g, ' '); };
/** Every piece of text and every stream in a file, whether or not it ever shows. */
const everything = (b: Uint8Array) => {
  const d = open(b), out: string[] = [], walk = (o: mupdf.PDFObject) => { if (o.isString()) out.push(o.asString()); else if (o.isArray() || o.isDictionary()) o.forEach((v) => { if (!v.isIndirect()) walk(v); }); };
  for (let i = 1; i < d.countObjects(); i++) { const o = d.newIndirect(i); walk(o.resolve()); if (o.isStream()) out.push(Buffer.from(o.readStream().asUint8Array()).toString('latin1')); }
  return out;
};
const report = samples.report();
keep('report.pdf', report);

test('web page to PDF keeps links and pages', () => {
  const d = open(report);
  assert.equal(d.countPages(), 3);
  assert.equal(d.loadPage(0).getLinks()[0]?.getURI(), 'https://example.com/report');
});

test('PDF reads back as headings, lists, a table and joined lines', () => {
  const doc = toDoc(readPages(open(report), quiet), 'Harbour survey'), kinds = doc.blocks.map((b) => b.kind);
  const head = doc.blocks[0];
  assert.ok(head.kind === 'heading' && head.level === 1 && plain(head.runs) === 'Harbour survey', JSON.stringify(head));
  const para = doc.blocks[1];
  assert.ok(para.kind === 'para' && plain(para.runs).includes('long enough to wrap on to a second line, which shows'), JSON.stringify(para));
  assert.ok(para.kind === 'para' && para.runs.some((r) => r.bold && r.text === 'north wall') && para.runs.some((r) => r.italic && r.text === '12 March') && para.runs.some((r) => r.href === 'https://example.com/report'));
  assert.deepEqual(doc.blocks.filter((b) => b.kind === 'item').map((b) => [b.ordered, plain(b.runs)]), [[false, 'Two loose stones near the steps'], [false, 'Rope worn on mooring four'], [true, 'Order new rope'], [true, 'Book the diver']], kinds.join());
  const table = doc.blocks.find((b) => b.kind === 'table');
  assert.deepEqual(table?.rows.map((r) => r.map(plain)), [['Mooring', 'Depth', 'State'], ['One', '4.2', 'Good'], ['Two', '1,250', 'Good'], ['Four', '3.9', 'Replace rope']]);
});

test('writes Word, ebook, web page, Markdown, text, Excel and PowerPoint', async () => {
  const doc = toDoc(readPages(open(report), quiet), 'Harbour survey');
  keep('report.docx', await toDocx(doc));
  keep('report.epub', toEpub(doc));
  keep('report.html', toHtml(doc));
  const md = toMarkdown(doc).text;
  keep('report.md', md);
  assert.match(md, /^# Harbour survey\n\nThe \*\*north wall\*\* was/);
  assert.match(md, /- Rope worn on mooring four/);
  assert.match(md, /1\. Order new rope\n2\. Book the diver/);
  assert.match(md, /\| Four \| 3\.9 \| Replace rope \|/);
  keep('report.txt', toText(doc));
  const sheets = render.sheets(readPages(open(report), quiet, false));
  assert.equal(sheets.length, 1);
  keep('report.xlsx', toXlsx(sheets));
  keep('report.pptx', toPptx(render.deck(report, quiet)));
});

test('join keeps links, comments and page order', () => {
  const a = open(report), note = a.loadPage(0).createAnnotation('FreeText');
  note.setRect([50, 700, 250, 740]); note.setContents('a comment'); note.update();
  const both = edit.join([{ bytes: new Uint8Array(a.saveToBuffer('').asUint8Array()), title: 'Survey' }, { bytes: samples.form(), title: 'Form' }], quiet);
  keep('joined.pdf', both);
  const d = open(both);
  assert.equal(d.countPages(), 4);
  assert.equal(d.loadPage(0).getLinks().length, 1);
  assert.equal(d.loadPage(0).getAnnotations().length, 1);
  assert.match(words(both, 3), /Member/);
  assert.deepEqual(d.loadOutline()?.map((o) => [o.title, o.page]), [['Survey', 0], ['Form', 3]]);
  assert.ok(both.length < report.length + samples.form().length + 60000, 'joined file is not bloated');
});

test('split, move, delete and rotate', () => {
  const parts = edit.split(report, [[0], [1, 2]], quiet);
  assert.deepEqual(parts.map((p) => open(p).countPages()), [1, 2]);
  assert.match(words(parts[1], 0), /Second page/);
  assert.doesNotMatch(words(parts[0]), /Kingfisher/);
  assert.ok(!Buffer.from(parts[0]).includes('Kingfisher'));
  const moved = edit.arrange(report, [{ page: 2, turn: 90 }, { page: 0, turn: 0 }], quiet), d = open(moved), [, , w, h] = d.loadPage(0).getBounds();
  assert.equal(d.countPages(), 2);
  assert.match(words(moved, 0), /Third page/);
  assert.ok(w > h);
});

test('crop works on a turned page too', () => {
  for (const turn of [0, 90]) {
    const src = edit.arrange(report, [{ page: 0, turn }], quiet), [a0, b0, a1, b1] = open(src).loadPage(0).getBounds();
    const [x0, y0, x1, y1] = open(edit.crop(src, { x: 0.25, y: 0.1, w: 0.5, h: 0.4 }, null, quiet)).loadPage(0).getBounds();
    assert.ok(Math.abs((x1 - x0) / (a1 - a0) - 0.5) < 0.01 && Math.abs((y1 - y0) / (b1 - b0) - 0.4) < 0.01, `turn ${turn}`);
  }
});

test('signature lands where it was put, on straight and turned pages', () => {
  const red = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 40, 20], false), px = red.getPixels();
  for (let i = 0; i < px.length; i += 3) { px[i] = 255; px[i + 1] = 0; px[i + 2] = 0; }
  const png = new Uint8Array(red.asPNG());
  for (const turn of [0, 90, 180, 270]) {
    const src = edit.arrange(report, [{ page: 0, turn }], quiet), signed = edit.stamp(src, [{ page: 0, x: 0.6, y: 0.8, w: 0.2, h: 0.05, png }], quiet);
    if (turn === 90) keep('signed-turned.pdf', signed);
    const p = render.pixels(open(signed).loadPage(0), 1), at = (x: number, y: number) => [...p.rgba.slice((Math.floor(y * p.height) * p.width + Math.floor(x * p.width)) * 4, (Math.floor(y * p.height) * p.width + Math.floor(x * p.width)) * 4 + 3)];
    assert.deepEqual(at(0.7, 0.825), [255, 0, 0], `inside, turn ${turn}`);
    assert.notDeepEqual(at(0.58, 0.825), [255, 0, 0], `outside, turn ${turn}`);
  }
});

test('watermark and page numbers', () => {
  const marked = edit.watermark(report, { text: 'DRAFT', strength: 'medium', slope: true }, quiet);
  keep('watermark.pdf', marked);
  assert.equal(words(marked).match(/DRAFT/g)?.length, 3);
  assert.match(words(edit.watermark(report, { text: 'Черновик 草稿', strength: 'light', slope: false }, quiet)), /Черновик 草稿/);
  assert.throws(() => edit.watermark(report, { text: 'مسودة', strength: 'light', slope: false }, quiet), /can’t be written/);
  const n = edit.numbers(report, { spot: 'center', top: false, start: 5, style: 'of' }, quiet);
  keep('numbered.pdf', n);
  assert.match(words(n, 1), /6 of 7/);
});

test('form boxes can be read and filled in', () => {
  const f = edit.fields(samples.form(), quiet);
  assert.deepEqual(f.map((x) => [x.type, x.label]), [['text', 'name'], ['tick', 'member'], ['choice', 'boat']]);
  assert.deepEqual(f[2].options, ['Dinghy', 'Trawler']);
  const answers = [{ page: 0, index: 0, value: 'Ada, Lovelace' }, { page: 0, index: 1, value: 'yes' }, { page: 0, index: 2, value: 'Trawler' }];
  const done = edit.fill(samples.form(), answers, false, quiet);
  keep('form.pdf', samples.form()); keep('form-filled.pdf', done);
  assert.deepEqual(edit.fields(done, quiet).map((x) => x.value), ['Ada, Lovelace', 'yes', 'Trawler']);
  const fixed = edit.fill(samples.form(), answers, true, quiet);
  assert.equal(edit.fields(fixed, quiet).length, 0);
  assert.match(words(fixed), /Ada, Lovelace/);
});

test('blacked out words are really gone', () => {
  const { spots } = edit.find(report, 'Kingfisher', false, quiet);
  assert.equal(spots.length, 1);
  const out = edit.blackOut(report, spots, quiet);
  keep('blacked-out.pdf', out);
  assert.doesNotMatch(words(out), /Kingfisher/);
  assert.match(words(out), /The secret word is/);
  assert.ok(!Buffer.from(open(out).saveToBuffer('decompress').asUint8Array()).includes('Kingfisher'));
  const scan = samples.scan(), area = { page: 0, x: 0.05, y: 0.05, w: 0.6, h: 0.1 }, p = render.pixels(open(edit.blackOut(scan, [area], quiet)).loadPage(0), 1);
  const i = (Math.floor(0.1 * p.height) * p.width + Math.floor(0.3 * p.width)) * 4;
  assert.deepEqual([...p.rgba.slice(i, i + 3)], [0, 0, 0]);
});

test('words are found however they were typed', () => {
  const file = samples.named(), places = (w: string, exact = false) => edit.find(file, w, exact, quiet).spots.length;
  assert.deepEqual([places('kingfisher'), places('Kingfisher', true), places('KINGFISHER', true)], [9, 7, 1]);
  assert.deepEqual(["O'Brien", 'O’BRIEN', 'renee', 'smith-jones', 'Nothing  to hide', 'K.ngfisher', 'fish(er'].map((w) => places(w)), [1, 1, 1, 1, 1, 0, 0]);
  assert.deepEqual(edit.find(edit.join([{ bytes: report, title: 'a' }, { bytes: samples.scan(), title: 'b' }], quiet), 'Kingfisher', false, quiet).pictures, [open(report).countPages()]);
});

test('no copy of a blacked out word is left anywhere in the file', () => {
  const file = samples.named(), out = edit.blackOut(file, edit.find(file, 'kingfisher', false, quiet).spots, quiet);
  keep('blacked-out-name.pdf', out);
  assert.match(everything(file).join('\n'), /kingfisher/i);
  assert.deepEqual(everything(out).filter((s) => /k.?i.?n.?g.?f.?i.?s.?h.?e.?r/i.test(s)), []);
  assert.match(words(out), /4 Elm Road[^]*O’Brien[^]*Nothing to hide here/);
  assert.doesNotMatch(words(out), /first draft/);
  assert.deepEqual(everything(edit.strip(file, quiet)).filter((s) => /All about/.test(s)), []);
});

test('a black box only takes the letters it covers', () => {
  const [spot] = edit.find(report, 'Harbour survey', true, quiet).spots, above = { ...spot, y: spot.y - 0.03, h: 0.03 + spot.h * 0.15 }, half = { ...spot, w: spot.w / 2 };
  assert.match(words(edit.blackOut(report, [above], quiet)), /Harbour survey/);
  const cut = words(edit.blackOut(report, [half], quiet));
  assert.doesNotMatch(cut, /Harbour/);
  assert.match(cut, /vey/);
});

test('passwords, including awkward ones', () => {
  for (const pw of ['plain', 'with,comma', 'quote"q', 'ünï£ 1']) {
    const locked = edit.lock(report, pw, quiet);
    assert.equal(edit.lockState(locked, quiet), 'locked');
    assert.throws(() => edit.details(locked, quiet), /LOCKED/);
    assert.equal(edit.unlock(locked, pw + 'x', quiet), null);
    const free = edit.unlock(locked, pw, quiet)!;
    assert.equal(edit.lockState(free, quiet), 'open');
    assert.match(words(free), /Harbour survey/);
  }
  keep('locked.pdf', edit.lock(report, 'with,comma', quiet));
  const limited = new Uint8Array(open(report).saveToBuffer({ encrypt: 'aes-256', 'owner-password': 'boss', permissions: '-3904' }).asUint8Array());
  assert.equal(edit.lockState(limited, quiet), 'limited');
  assert.equal(edit.unlock(limited, 'wrong', quiet), null);
  assert.equal(edit.unlock(limited, '', quiet), null);
  assert.equal(edit.lockState(edit.unlock(limited, 'boss', quiet)!, quiet), 'open');
});

test('hidden details are found and removed', () => {
  const d = open(render.photosToPdf([samples.photo()], quiet));
  d.setMetaData('info:Author', 'Jane Example'); d.setMetaData('info:Creator', 'Some Editor');
  const note = d.loadPage(0).createAnnotation('Text'); note.setRect([10, 10, 30, 30]); note.setAuthor('Sam Example'); note.update();
  const src = new Uint8Array(d.saveToBuffer('').asUint8Array()), found = Object.fromEntries(edit.details(src, quiet).map((x) => [x.label, x.value]));
  assert.equal(found.Author, 'Jane Example'); assert.equal(found['Names on comments'], 'Sam Example'); assert.equal(found['Photo details'], 'In 1 photo');
  const clean = edit.strip(src, quiet);
  assert.deepEqual(edit.details(clean, quiet), []);
  for (const s of ['Jane Example', 'Sam Example', 'TestCam']) assert.ok(!Buffer.from(open(clean).saveToBuffer('decompress').asUint8Array()).includes(s), s);
});

test('photo details are cut out without touching the picture', () => {
  const p = samples.photo(), clean = cleanJpeg(p);
  keep('photo.jpg', p); keep('photo-clean.jpg', clean);
  assert.deepEqual(jpegExif(p), { turn: 6, gps: true, camera: 'TestCam 900' });
  assert.deepEqual(jpegExif(clean), { turn: 6, gps: false });
  assert.ok(!Buffer.from(clean).includes('TestCam'));
});

test('smaller really is smaller, and still opens', () => {
  const big = render.photosToPdf([samples.photo()], quiet), sizes = (['little', 'lot', 'most'] as const).map((l) => edit.smaller(big, l, quiet).length);
  assert.ok(sizes[0] <= big.length && sizes[1] < sizes[0] && sizes[2] < sizes[1], `${big.length} -> ${sizes}`);
  keep('smaller.pdf', edit.smaller(big, 'lot', quiet));
  assert.match(words(edit.smaller(report, 'most', quiet)), /Kingfisher/);
});

test('words read off a scan are laid over it', () => {
  const scan = samples.scan();
  keep('scan.pdf', scan);
  assert.equal(hasText(open(scan)), false);
  const read = edit.addWords(scan, [{ page: 0, words: [{ text: 'Harbour', x: 0.1, y: 0.07, w: 0.17, h: 0.03 }, { text: 'survey', x: 0.28, y: 0.07, w: 0.14, h: 0.03 }] }], quiet);
  assert.match(words(read), /Harbour survey/);
  const [spot] = edit.find(read, 'survey', false, quiet).spots;
  assert.ok(Math.abs(spot.x - 0.28) < 0.02 && Math.abs(spot.w - 0.14) < 0.03, JSON.stringify(spot));
});
