// Works out how to get from one kind of file to another, and runs the tools.
import { pdf, photo, writer } from './engines.ts';
import { type Format, formats, type Kind, kinds, recognise, type Shape, type Tool } from './formats.ts';
import type { Change, PhotoType } from './images/worker.ts';
import type { Doc } from './lib/doc.ts';
import type { Report } from './lib/rpc.ts';
import { type Language, readPictures } from './ocr/ocr.ts';
import { canRun, office, type OfficeTarget } from './office/office.ts';
import type { Area, Level, Numbers, OnPage, Stamp, Watermark } from './pdf/edit.ts';

type Bytes = Uint8Array<ArrayBuffer>;
export type Item = { id: number; name: string; stem: string; ext: string; kind: Kind; size: number; blob: Blob; lock?: 'limited' | 'removed'; mended?: boolean };
type Loaded = Item & { bytes: Bytes };
export type Made = { name: string; blob: Blob; notes: string[]; text?: string; before?: number; pieces: number };
type Piece = { name: string; data: Bytes | string };
type Job = { report: Report; notes: Set<string>; language: Language };

let ids = 0;

/** Only looks at the start of the file. The rest is read when it's needed, so dropping in 200 photos doesn't fill the memory. */
export async function toItem(name: string, blob: Blob): Promise<Item | null> {
  const found = blob.size ? recognise(name, new Uint8Array(await blob.slice(0, 4096).arrayBuffer())) : null;
  if (!found) return null;
  const dot = name.lastIndexOf('.');
  return { id: ++ids, name, stem: (dot > 0 ? name.slice(0, dot) : name).trim() || 'file', ext: found.ext, kind: found.kind, size: blob.size, blob };
}

export const read = async (item: Item): Promise<Bytes> => new Uint8Array(await item.blob.arrayBuffer());

async function load(item: Item): Promise<Loaded> {
  const bytes = await read(item);
  // A newer Office file is a ZIP. When it starts like this instead, it's been locked with a password.
  if (/^(docx|xlsx|pptx)$/.test(item.ext) && bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('LOCKED');
  return { ...item, bytes };
}

export const kindOf = (items: Item[]): Kind => (items.every((i) => i.kind === items[0].kind) ? items[0].kind : 'mixed');

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const bytesOf = (s: string) => new TextEncoder().encode(s) as Bytes;
const PRINT = '@page{margin:56pt 60pt}body{margin:0;max-width:none;padding:0;font-size:11pt;line-height:1.45}';
const BOOK = '@page{margin:36pt 34pt}';

// ---- Any file to a PDF ----

/** SVG drawings are drawn by the browser as a picture, which can't run scripts or fetch anything. */
async function drawSvg(bytes: Uint8Array, longest = 2000): Promise<Bytes> {
  const markup = new DOMParser().parseFromString(text(bytes), 'image/svg+xml').documentElement;
  const box = (markup.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), size = (k: string, i: number) => { const v = markup.getAttribute(k); return v && !v.includes('%') ? parseFloat(v) : box[i] || 0; };
  const w = size('width', 2) || 800, h = size('height', 3) || 600, scale = Math.max(1, longest / Math.max(w, h));
  markup.setAttribute('width', String(w * scale));
  markup.setAttribute('height', String(h * scale));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(markup)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    return new Uint8Array(await blob!.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The photo as the browser can use it: drawings become PNG first, and everything else goes straight through. */
export const usable = async (item: Loaded): Promise<{ bytes: Bytes; ext: string }> => (item.ext === 'svg' ? { bytes: await drawSvg(item.bytes), ext: 'png' } : { bytes: item.bytes, ext: item.ext });

async function photoPages(item: Loaded, job: Job): Promise<Bytes[]> {
  const from = await usable(item), look = await photo.call('look', [from.bytes, from.ext, 64]);
  look.picture.close();
  const upright = !look.details || look.details.turn === 1;
  if (upright && (from.ext === 'jpg' || (from.ext === 'png' && !look.clear))) return [from.bytes];
  return (await photo.call('change', [from.bytes, from.ext, look.clear ? 'png' : 'jpg', { quality: 0.92 }], job.report)).map((p) => p.data);
}

const LIGHT = 'This was made with the simple converter, because the full one is too heavy for phones. A computer gets it closer to the original.';

/** CSV is only text, so it's turned into a real spreadsheet here before anything else happens to it. */
async function real(given: Item): Promise<Loaded> {
  const item = await load(given);
  if (item.ext !== 'csv') return item;
  const [{ decode }, { fromCsv }] = await Promise.all([import('./read/text.ts'), import('./read/csv.ts')]);
  const bytes = await writer.call('xlsx', [[{ name: item.stem, rows: fromCsv(decode(item.bytes)) }]]);
  return { ...item, ext: 'xlsx', name: 'file.xlsx', bytes };
}

async function toPdf(given: Item | Loaded, job: Job): Promise<Bytes> {
  const item = 'bytes' in given ? given : await real(given);
  if (item.kind === 'pdf') return item.bytes;
  if (item.kind === 'photo') return pdf.call('photosToPdf', [await photoPages(item, job)], job.report) as Promise<Bytes>;
  if (item.kind === 'word' || item.kind === 'sheet' || item.kind === 'slides') {
    if (canRun()) return office(item.bytes, item.name, 'pdf', job.report);
    if (!['docx', 'xlsx', 'pptx'].includes(item.ext)) throw new Error('NEEDS_COMPUTER');
    job.notes.add(LIGHT);
    return laidOut(item.bytes, `file.${item.ext}`, 'page', '', job);
  }
  if (item.kind === 'book' && item.ext !== 'fb2') return laidOut(item.bytes, `file.${item.ext}`, 'book', item.ext === 'cbz' ? '' : BOOK, job);
  if (item.ext === 'html' || item.ext === 'htm') return laidOut(item.bytes, 'file.html', 'page', '@page{margin:48pt}', job);
  return laidOut(bytesOf(await writer.call('html', [await toDoc(item, job)])), 'file.html', item.kind === 'book' ? 'book' : 'page', item.kind === 'book' ? BOOK : PRINT, job);
}

async function laidOut(bytes: Bytes, name: string, paper: 'page' | 'book', css: string, job: Job) {
  const { pdf: out, missing } = await pdf.call('toPdf', [bytes, name, paper, css], job.report);
  if (missing) job.notes.add(`Some characters couldn’t be drawn, so they’re missing: ${missing}`);
  return out;
}

// ---- Any file to words ----

/** Reads the words off a scan and lays them over it, so it can be searched and copied. */
async function readScan(bytes: Bytes, job: Job): Promise<{ bytes: Bytes; text: string }> {
  const pages = await pdf.call('pictures', [bytes, 'file.pdf', 'png', 200], (t, d) => job.report(t, (d ?? 0) * 0.1));
  const readings = await readPictures(pages.map((p) => new Blob([p as Bytes], { type: 'image/png' })), job.language, (t, d) => job.report(t, 0.1 + (d ?? 0) * 0.88));
  const out = await pdf.call('addWords', [bytes, readings.map((r, page) => ({ page, words: r.words }))]);
  return { bytes: out, text: readings.map((r) => r.text).join('\n\n') };
}

const READ = 'This was a scan, so the words were read off the picture. Give them a quick check.';
const NOTHING_READ = 'No words could be read off it. If it’s faint or tilted, a clearer scan will help.';
const wordless = (text: string) => text.replace(/\s/g, '').length < 3;

/** A PDF with its words, which are read off the pictures first if it's a scan. */
async function withWords(bytes: Bytes, job: Job): Promise<Bytes> {
  if (await pdf.call('hasText', [bytes, 'file.pdf'])) return bytes;
  const scan = await readScan(bytes, job);
  job.notes.add(wordless(scan.text) ? NOTHING_READ : READ);
  return scan.bytes;
}

async function toDoc(item: Loaded, job: Job): Promise<Doc> {
  const { bytes, stem, ext } = item;
  if (item.kind === 'pdf') return pdf.call('content', [await withWords(bytes, job), 'file.pdf', stem], job.report);
  if (item.kind === 'word') {
    const { fromDocx } = await import('./read/docx.ts');
    return fromDocx(ext === 'docx' ? bytes : await viaOffice(item, 'docx', job), stem);
  }
  if (item.kind === 'book') {
    if (ext === 'mobi') return pdf.call('content', [bytes, 'file.mobi', stem], job.report);
    const books = await import('./read/books.ts');
    return ext === 'epub' ? books.fromEpub(bytes, stem) : ext === 'fb2' ? books.fromFb2(bytes, stem) : books.fromComic(bytes, stem);
  }
  const { decode, fromMarkdown, fromText } = await import('./read/text.ts'), words = decode(bytes);
  if (ext === 'txt') return fromText(words, stem);
  if (ext === 'md' || ext === 'markdown') return fromMarkdown(words, stem);
  const { fromHtml } = await import('./read/html.ts');
  return fromHtml(words, stem);
}

const viaOffice = (item: Loaded, to: OfficeTarget, job: Job, options?: string) => {
  if (!canRun()) throw new Error('NEEDS_COMPUTER');
  return office(item.bytes, item.name, to, job.report, options);
};

/** Word can't show WebP or SVG pictures, so those are swapped for PNG on the way in. */
async function forWord(doc: Doc): Promise<Doc> {
  const blocks = await Promise.all(doc.blocks.map(async (b) => {
    if (b.kind !== 'image' || (b.type !== 'webp' && b.type !== 'svg')) return b;
    const data = b.type === 'svg' ? await drawSvg(b.data, 1200) : (await photo.call('change', [b.data, 'webp', 'png', {}]))[0].data;
    return { ...b, data, type: 'png' as const };
  }));
  return { ...doc, blocks };
}

async function sheetNames(xlsx: Bytes): Promise<string[]> {
  const { strFromU8, unzipSync } = await import('fflate'), book = unzipSync(xlsx, { filter: (f) => f.name === 'xl/workbook.xml' })['xl/workbook.xml'];
  return [...new DOMParser().parseFromString(strFromU8(book), 'text/xml').getElementsByTagNameNS('*', 'sheet')].map((s) => s.getAttribute('name') ?? 'Sheet');
}

// ---- One file to one format ----

async function one(given: Item, to: Format, job: Job): Promise<Piece[]> {
  const item = await real(given);
  if (given.ext === 'csv' && to === 'xlsx') return [{ name: `${given.stem}.xlsx`, data: item.bytes }];
  const { stem, kind } = item, whole = (data: Bytes | string): Piece[] => [{ name: `${stem}.${to}`, data }];

  if (kind === 'photo') {
    if (to === 'pdf') return whole(await toPdf(item, job));
    const from = await usable(item), pages = await photo.call('change', [from.bytes, from.ext, to as PhotoType, {}], job.report);
    return pages.map((p, i) => ({ name: pages.length > 1 ? `${stem} ${i + 1}.${to}` : `${stem}.${to}`, data: p.data }));
  }
  if (to === 'pdf') return whole(await toPdf(item, job));

  if (kind === 'word' && ['docx', 'odt', 'rtf'].includes(to)) return whole(await viaOffice(item, to as OfficeTarget, job));
  if (kind === 'slides' && (to === 'pptx' || to === 'odp')) return whole(await viaOffice(item, to, job));
  if (kind === 'sheet') {
    if (to !== 'csv') return whole(await viaOffice(item, to as OfficeTarget, job));
    const book = { ...item, bytes: item.ext === 'xlsx' ? item.bytes : await viaOffice(item, 'xlsx', job), name: 'file.xlsx' }, names = await sheetNames(book.bytes), out: Piece[] = [];
    for (const [i, name] of names.entries()) out.push({ name: names.length > 1 ? `${stem} - ${name}.csv` : `${stem}.csv`, data: await viaOffice(book, 'csv', job, `44,34,76,1,,0,false,true,false,false,false,${i + 1}`) });
    return out;
  }

  if (formats[to].shape === 'photo') {
    if (item.ext === 'cbz') {
      const { comicPages } = await import('./read/books.ts'), pages = comicPages(item.bytes), out: Piece[] = [];
      for (const [i, p] of pages.entries()) out.push({ name: `${stem} page ${i + 1}.${to}`, data: /\.jpe?g$/i.test(p.name) ? (p.data as Bytes) : (await photo.call('change', [p.data, p.name.split('.').pop()!.toLowerCase(), to as PhotoType, {}]))[0].data });
      return out;
    }
    const from = kind === 'book' ? item.bytes : await toPdf(item, job), name = kind === 'book' ? `file.${item.ext}` : 'file.pdf', count = await pdf.call('pageCount', [from, name]);
    const page = (i: number) => (count > 1 ? `${stem} page ${i + 1}.${to}` : `${stem}.${to}`), dpi = count > 60 ? 130 : 200;
    if (to === 'jpg' || to === 'png') return (await pdf.call('pictures', [from, name, to, dpi], job.report)).map((data, i) => ({ name: page(i), data: data as Bytes }));
    const out: Piece[] = [], together = to === 'tiff' && count > 1 && count <= 25, all = [];
    for (let i = 0; i < count; i++) {
      job.report(`Drawing page ${i + 1} of ${count}`, i / count);
      const p = await pdf.call('pixels', [from, name, i, together ? 150 : dpi]);
      if (together) all.push(p);
      else out.push({ name: page(i), data: await photo.call('encode', [[p], to as PhotoType]) });
    }
    return together ? whole(await photo.call('encode', [all, 'tiff'])) : out;
  }

  if (kind === 'pdf' && (to === 'pptx' || to === 'xlsx')) {
    if (to === 'pptx') return whole(await writer.call('pptx', [await pdf.call('deck', [item.bytes], job.report)]));
    const sheets = await pdf.call('sheets', [await withWords(item.bytes, job)], job.report);
    if (!sheets.some((s) => s.name.startsWith('Table'))) job.notes.add("There were no clear tables in this one, so it’s the text of each page, set out in rows.");
    return whole(await writer.call('xlsx', [sheets]));
  }

  const doc = await toDoc(item, job);
  job.report('Writing it out');
  if (to === 'docx') return whole(await writer.call('docx', [await forWord(doc)]));
  if (to === 'epub') return whole(await writer.call('epub', [doc]));
  if (to === 'html') return whole(await writer.call('html', [doc]));
  if (to === 'txt') return whole(await writer.call('txt', [doc]));
  if (to === 'md') {
    const { text: words, pictures } = await writer.call('md', [doc]);
    return [{ name: `${stem}.md`, data: words }, ...Object.entries(pictures).map(([name, data]) => ({ name, data: data as Bytes }))];
  }
  throw new Error('NOT_POSSIBLE');
}

// ---- Putting the result together ----

async function pack(pieces: Piece[], zipName: string, job: Job, more: Partial<Made> = {}): Promise<Made> {
  if (!pieces.length) throw new Error('EMPTY');
  if (pieces.length === 1) {
    const [{ name, data }] = pieces, ext = name.split('.').pop() as Format;
    return { name, blob: new Blob([data], { type: formats[ext]?.mime ?? 'application/octet-stream' }), notes: [...job.notes], pieces: 1, ...more };
  }
  job.report('Putting them in a ZIP');
  const files: Record<string, string | Uint8Array> = {};
  for (const { name, data } of pieces) {
    let n = name.replace(/[<>:"\\|?*]/g, '-');
    for (let i = 2; n in files; i++) n = name.replace(/(\.\w+)$/, ` (${i})$1`);
    files[n] = data;
  }
  return { name: `${zipName}.zip`, blob: new Blob([await writer.call('zip', [files])], { type: 'application/zip' }), notes: [...job.notes], pieces: pieces.length, ...more };
}

const each = (report: Report, i: number, n: number): Report => (t, d) => report(n > 1 ? `File ${i + 1} of ${n}. ${t}` : t, d === undefined ? (n > 1 ? i / n : undefined) : (i + d) / n);

export async function convert(items: Item[], to: Format, language: Language, report: Report): Promise<Made> {
  const job: Job = { report, notes: new Set(), language };
  if (items.length > 1 && to === 'pdf' && kindOf(items) === 'photo') {
    const pages: Bytes[] = [];
    for (const [i, item] of items.entries()) pages.push(...(await photoPages(await load(item), { ...job, report: each(report, i, items.length) })));
    return pack([{ name: `${items[0].stem} and ${items.length - 1} more.pdf`, data: (await pdf.call('photosToPdf', [pages], report)) as Bytes }], '', job);
  }
  const pieces: Piece[] = [];
  for (const [i, item] of items.entries()) pieces.push(...(await one(item, to, { ...job, report: each(report, i, items.length) })));
  return pack(pieces, items.length > 1 ? `${items.length} files as ${formats[to].label}` : `${items[0].stem} (${formats[to].label})`, job);
}

// ---- Tools ----

export type Options =
  | { tool: 'smaller'; level: Level }
  | { tool: 'join' }
  | { tool: 'split'; groups: number[][]; names: string[] }
  | { tool: 'pages'; order: { page: number; turn: number }[] }
  | { tool: 'crop'; area: Area; only: number | null }
  | { tool: 'rotate'; turn: number; flip: boolean }
  | { tool: 'sign'; stamps: Stamp[] }
  | { tool: 'form'; answers: OnPage<{ index: number; value: string }>[]; fixed: boolean }
  | { tool: 'scan' | 'read'; language: Language }
  | { tool: 'blackout'; areas: OnPage<Area>[] }
  | { tool: 'lock' | 'unlock'; password: string }
  | ({ tool: 'watermark' } & Watermark)
  | ({ tool: 'numbers' } & Numbers)
  | { tool: 'strip' | 'place' }
  | { tool: 'resize'; width?: number; height?: number; percent?: number };

const endings: Record<Tool, string> = { smaller: 'smaller', join: 'joined', split: 'split', pages: 'edited', rotate: 'rotated', crop: 'cropped', sign: 'signed', form: 'filled in', scan: 'searchable', blackout: 'blacked out', lock: 'locked', unlock: 'unlocked', watermark: 'watermarked', numbers: 'numbered', strip: 'clean', resize: 'resized', read: 'text', place: 'no location' };

/** "Report (locked)" becomes "Report (unlocked)" and not "Report (locked) (unlocked)". */
const named = (stem: string, tool: Tool) => `${stem.replace(new RegExp(` \\((${Object.values(endings).join('|')})\\)$`), '')} (${endings[tool]})`;

/** Photos keep their format where they can. iPhone photos become JPG and drawings become PNG, because nothing here can write those. */
const keeps = (ext: string): PhotoType => (({ jpeg: 'jpg', heic: 'jpg', heif: 'jpg', svg: 'png', tif: 'tiff' }) as Record<string, PhotoType>)[ext] ?? (ext as PhotoType);

async function photoTool(item: Loaded, o: Options, job: Job): Promise<Piece> {
  const from = await usable(item), name = (ext: string) => `${named(item.stem, o.tool)}.${ext}`;
  const change = async (to: PhotoType, how: Change): Promise<Piece> => ({ name: name(to), data: (await photo.call('change', [from.bytes, from.ext, to, how], job.report))[0].data });
  const to = keeps(item.ext);
  if (o.tool === 'smaller') {
    const how = { little: { quality: 0.8 }, lot: { quality: 0.66, longest: 2600 }, most: { quality: 0.5, longest: 1500 } }[o.level];
    if (to === 'jpg' || to === 'webp' || to === 'avif') {
      const made = await change(to, how);
      if (made.data.length < item.size) return made;
      job.notes.add("It was already about as small as it goes, so it hasn’t been changed.");
      return { name: name(item.ext), data: item.bytes };
    }
    const look = await photo.call('look', [from.bytes, from.ext, 64]);
    look.picture.close();
    const small = await change('png', { ...how, few: true });
    if (look.clear) return small;
    const jpg = await change('jpg', how);
    if (jpg.data.length > small.data.length * 0.6) return small;
    job.notes.add("It’s a JPG now, because that’s much smaller for photos.");
    return jpg;
  }
  if (o.tool === 'place') {
    const cut = item.ext === 'svg' ? null : await photo.call('clean', [item.bytes]);
    if (cut) return { name: name(item.ext), data: cut as Bytes };
    if (/^hei/.test(item.ext)) job.notes.add("It’s a JPG now, with the camera details left behind.");
    return change(to, { quality: 0.92 });
  }
  if (o.tool === 'resize') {
    const look = await photo.call('look', [from.bytes, from.ext, 64]);
    look.picture.close();
    const scale = (o.percent ?? 100) / 100, width = o.width ?? (o.height ? (o.height * look.width) / look.height : look.width * scale), height = o.height ?? (width * look.height) / look.width;
    return change(to, { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), quality: 0.9 });
  }
  if (o.tool === 'crop') return change(to, { area: o.area, quality: 0.92 });
  if (o.tool === 'rotate') return change(to, { turn: o.turn, flip: o.flip, quality: 0.92 });
  throw new Error('NOT_POSSIBLE');
}

async function pdfTool(item: Loaded, o: Options, job: Job): Promise<Bytes> {
  const { bytes } = item, { report } = job;
  switch (o.tool) {
    case 'smaller': {
      const out = await pdf.call('smaller', [bytes, o.level], report);
      if (out.length > bytes.length * 0.97) job.notes.add('It was already packed about as small as it goes.');
      return out as Bytes;
    }
    case 'pages': return pdf.call('arrange', [bytes, o.order], report) as Promise<Bytes>;
    case 'crop': return pdf.call('crop', [bytes, o.area, o.only], report) as Promise<Bytes>;
    case 'sign': return pdf.call('stamp', [bytes, o.stamps], report) as Promise<Bytes>;
    case 'form': return pdf.call('fill', [bytes, o.answers, o.fixed], report) as Promise<Bytes>;
    case 'blackout': job.notes.add('The words are gone from the file, not just covered up. Its links, bookmarks and hidden details went too, because they can hold the same words.'); return pdf.call('blackOut', [bytes, o.areas], report) as Promise<Bytes>;
    case 'lock': return pdf.call('lock', [bytes, o.password], report) as Promise<Bytes>;
    case 'unlock': { if (item.lock === 'removed') return bytes; const out = await pdf.call('unlock', [bytes, o.password], report); if (!out) throw new Error('WRONG_PASSWORD'); return out as Bytes; }
    case 'watermark': return pdf.call('watermark', [bytes, o], report) as Promise<Bytes>;
    case 'numbers': return pdf.call('numbers', [bytes, o], report) as Promise<Bytes>;
    case 'strip': return pdf.call('strip', [bytes], report) as Promise<Bytes>;
    case 'scan': {
      const read = await readScan(bytes, job);
      if (wordless(read.text)) job.notes.add(NOTHING_READ);
      return read.bytes;
    }
    default: throw new Error('NOT_POSSIBLE');
  }
}

export async function run(items: Item[], o: Options, report: Report): Promise<Made> {
  const job: Job = { report, notes: new Set(), language: 'language' in o ? o.language : 'eng' }, [first] = items, before = items.reduce((n, i) => n + i.size, 0);
  if (o.tool === 'join') {
    const files: { bytes: Bytes; title: string }[] = [];
    for (const [i, item] of items.entries()) files.push({ bytes: await toPdf(item, { ...job, report: each(report, i, items.length) }), title: item.stem });
    return pack([{ name: `${named(first.stem, 'join')}.pdf`, data: (await pdf.call('join', [files], report)) as Bytes }], '', job);
  }
  if (o.tool === 'split') {
    const parts = await pdf.call('split', [await read(first), o.groups], report);
    return pack(parts.map((data, i) => ({ name: `${first.stem} (${o.names[i]}).pdf`, data: data as Bytes })), named(first.stem, 'split'), job);
  }
  if (o.tool === 'read') {
    const pictures: Blob[] = [];
    for (const item of items) { const from = await usable(await load(item)); pictures.push(new Blob([(await photo.call('change', [from.bytes, from.ext, 'png', { longest: 4000 }]))[0].data], { type: 'image/png' })); }
    const words = (await readPictures(pictures, o.language, report)).map((r) => r.text).join('\n\n').trim();
    if (!words) throw new Error('NO_WORDS');
    return pack([{ name: `${named(first.stem, 'read')}.txt`, data: words }], '', job, { text: words });
  }
  const pieces: Piece[] = [];
  for (const [i, given] of items.entries()) {
    const own = { ...job, report: each(report, i, items.length) }, item = await load(given);
    pieces.push(item.kind === 'photo' ? await photoTool(item, o, own) : { name: `${named(item.stem, o.tool)}.pdf`, data: await pdfTool(item, o, own) });
  }
  return pack(pieces, `${items.length} files (${endings[o.tool]})`, job, o.tool === 'smaller' ? { before } : {});
}

/** What the result will be called, and its shape, before it's been made. */
export function outcome(items: Item[], to: Format | Tool): { name: string; shape: Shape } {
  const [first] = items, many = items.length > 1;
  if (to in formats) {
    const f = to as Format, { shape, label } = formats[f];
    if (many) return { name: f === 'pdf' && kindOf(items) === 'photo' ? `${first.stem} and ${items.length - 1} more.pdf` : `${items.length} files as ${label}.zip`, shape };
    return { name: `${first.stem}.${f}`, shape };
  }
  const tool = to as Tool, ext = tool === 'split' ? 'zip' : tool === 'read' ? 'txt' : first.kind === 'photo' && tool !== 'join' ? keeps(first.ext) : 'pdf';
  return { name: many && tool !== 'join' && tool !== 'read' ? `${items.length} files (${endings[tool]}).zip` : `${named(first.stem, tool)}.${ext}`, shape: tool === 'read' || tool === 'join' ? 'page' : kinds[first.kind].shape };
}

/** Turns whatever went wrong into something worth reading. */
export function explain(err: unknown, items: Item[]): string {
  const m = err instanceof Error ? err.message : String(err), name = items.length === 1 ? items[0].name : 'one of these files';
  if (m === 'NEEDS_COMPUTER') return 'This kind of Office file needs a computer. Phones run out of memory on it. Newer ones, ending in .docx, .xlsx or .pptx, can be turned into a PDF here.';
  if (m === 'COPY_PROTECTED') return `${name} is copy-protected by the shop it came from, so it can’t be opened here.`;
  if (m === 'NO_WORDS') return 'No words could be read off that. A sharper, straighter picture usually helps.';
  if (m === 'WRONG_PASSWORD') return "That password didn’t open it.";
  if (m === 'OFFICE_DOWNLOAD' || m === 'NOT_LOADED' || /failed to fetch|NetworkError|network error|load failed|importScripts|dynamically imported module/i.test(m)) return 'A part it needs could not be downloaded. Check your internet and try again.';
  if (m === 'LOCKED' || /password/i.test(m)) return `${name} is locked with a password. Take the password off first, then try again.`;
  if (/memory|allocation|RangeError/i.test(m)) return `${name} is too big for this device’s memory. A computer, or a smaller file, should manage it.`;
  if (/can’t be written|could not be removed/.test(m)) return m;
  return `Something in ${name} stopped it. The file may be damaged, or use something Proteus can’t read yet.`;
}
