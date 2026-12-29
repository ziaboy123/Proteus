// Everything that changes a PDF. Each function takes a file in and gives a new one back.
// Positions are fractions of the page as you see it: 0,0 is the top left and 1,1 the bottom right.
import * as mupdf from 'mupdf';
import { cleanJpeg } from '../lib/jpeg.ts';
import type { Report } from '../lib/rpc.ts';
import { copy, GRAY, openPdf, RGB, save } from './open.ts';

export type Area = { x: number; y: number; w: number; h: number };
export type OnPage<T> = T & { page: number };
type Pdf = mupdf.PDFDocument;

const place = (page: mupdf.Page, a: Area): mupdf.Rect => {
  const [x0, y0, x1, y1] = page.getBounds(), w = x1 - x0, h = y1 - y0;
  return [x0 + a.x * w, y0 + a.y * h, x0 + (a.x + a.w) * w, y0 + (a.y + a.h) * h];
};

// ---- Smaller ----

export type Level = 'little' | 'lot' | 'most';
const levels = { little: { dpi: 220, quality: 82 }, lot: { dpi: 130, quality: 68 }, most: { dpi: 84, quality: 48 } };

/** Packs one picture as a JPG, no more than `most` dots across. Leaves it alone when that wouldn't save anything. */
function pack(doc: Pdf, ref: mupdf.PDFObject, quality: number, most = Infinity) {
  if (ref.get('ImageMask').asBoolean() || ref.get('BitsPerComponent').asNumber() === 1) return;
  const w = ref.get('Width').asNumber(), h = ref.get('Height').asNumber(), scale = Math.min(1, most / Math.max(w, h)), before = ref.readRawStream().getLength();
  if (before < 12000) return;
  const image = doc.loadImage(ref), gray = image.getColorSpace()?.getType() === 'Gray', space = gray ? GRAY : RGB;
  let pix = image.toPixmap();
  if (pix.getColorSpace()?.getType() !== space.getType() || pix.getAlpha()) pix = pix.convertToColorSpace(space, false);
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
  if (scale < 1) {
    const small = new mupdf.Pixmap(space, [0, 0, W, H], false);
    small.clear(255);
    const pen = new mupdf.DrawDevice(mupdf.Matrix.identity, small);
    pen.fillImage(new mupdf.Image(pix), [W, 0, 0, H, 0, 0], 1);
    pen.close();
    pix.destroy();
    pix = small;
  }
  const jpeg = copy(pix.asJPEG(quality));
  pix.destroy();
  if (jpeg.length > before * 0.92) return;
  ref.writeRawStream(jpeg);
  ref.put('Filter', doc.newName('DCTDecode'));
  ref.put('ColorSpace', doc.newName(gray ? 'DeviceGray' : 'DeviceRGB'));
  ref.put('BitsPerComponent', 8);
  ref.put('Width', W);
  ref.put('Height', H);
  ref.delete('DecodeParms');
  ref.delete('Decode');
}

/** Runs through every picture in the file. One that can't be read is left as it is. */
function eachPicture(doc: Pdf, work: (ref: mupdf.PDFObject, i: number, n: number) => void) {
  for (let i = 1, n = doc.countObjects(); i < n; i++) {
    try {
      const ref = doc.newIndirect(i);
      if (ref.isStream() && ref.get('Subtype').asName() === 'Image') work(ref, i, n);
    } catch { /* leave it alone */ }
  }
}

export function smaller(bytes: Uint8Array, level: Level, report: Report) {
  const doc = openPdf(bytes), { dpi, quality } = levels[level];
  const [x0, y0, x1, y1] = doc.loadPage(0).getBounds();
  // A picture is never shown bigger than its page, so this many dots is as many as it can use.
  const most = (Math.max(x1 - x0, y1 - y0) / 72) * dpi;
  eachPicture(doc, (ref, i, n) => { report('Making the pictures smaller', i / n); pack(doc, ref, quality, most); });
  report('Packing it up', 1);
  try { doc.subsetFonts(); } catch { /* some fonts can't be trimmed, which is fine */ }
  const out = save(doc, { 'compress-fonts': 'yes', 'compress-images': 'yes', 'compression-effort': '90' });
  return out.length < bytes.length ? out : copy(bytes);
}

// ---- Join, split and move pages ----

export function join(files: { bytes: Uint8Array; title: string }[], report: Report) {
  const out = new mupdf.PDFDocument(), starts: number[] = [];
  files.forEach((file, f) => {
    report(`Adding ${file.title}`, f / files.length);
    const src = openPdf(file.bytes), pages: mupdf.PDFObject[] = [];
    src.bake(false, true); // two forms can share box names, so filled-in boxes become part of the page
    for (let i = 0, n = src.countPages(); i < n; i++) {
      const page = src.findPage(i);
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        const value = page.getInheritable(key);
        if (!value.isNull()) page.put(key, value);
      }
      pages.push(page);
    }
    for (const page of pages) page.delete('Parent');
    starts.push(out.countPages());
    const map = out.newGraftMap();
    for (const page of pages) out.insertPage(-1, map.graftObject(page));
  });
  const contents = out.outlineIterator();
  files.forEach((file, f) => contents.insert({ title: file.title, uri: `#page=${starts[f] + 1}`, open: false }));
  return save(out);
}

export function take(bytes: Uint8Array, pages: number[]) {
  const doc = openPdf(bytes);
  doc.rearrangePages(pages);
  return save(doc);
}

export function split(bytes: Uint8Array, groups: number[][], report: Report) {
  return groups.map((pages, i) => {
    report(`Making file ${i + 1} of ${groups.length}`, i / groups.length);
    return take(bytes, pages);
  });
}

export function arrange(bytes: Uint8Array, order: { page: number; turn: number }[], _report: Report) {
  const doc = openPdf(bytes);
  doc.rearrangePages(order.map((o) => o.page));
  order.forEach(({ turn }, i) => {
    if (!turn) return;
    const page = doc.findPage(i);
    page.put('Rotate', (((page.getInheritable('Rotate').asNumber() || 0) + turn) % 360 + 360) % 360);
  });
  return save(doc);
}

export function crop(bytes: Uint8Array, area: Area, only: number | null, _report: Report) {
  const doc = openPdf(bytes);
  for (let i = 0, n = doc.countPages(); i < n; i++) {
    if (only !== null && only !== i) continue;
    const page = doc.loadPage(i);
    page.setPageBox('CropBox', place(page, area));
  }
  return save(doc);
}

// ---- Drawing on pages ----

let named = 0;

/** Adds something on top of a page. `ops` are PDF drawing steps, measured from the page's top left corner. */
function draw(doc: Pdf, at: number, things: { kind: 'XObject' | 'Font' | 'ExtGState'; name: string; ref: mupdf.PDFObject }[], ops: string) {
  const page = doc.loadPage(at), obj = page.getObject();
  const inverse = mupdf.Matrix.invert(page.getTransform());
  let resources = obj.getInheritable('Resources');
  if (resources.isNull()) resources = obj.put('Resources', {});
  else if (!obj.get('Resources').isDictionary()) obj.put('Resources', resources);
  for (const { kind, name, ref } of things) {
    if (!resources.get(kind).isDictionary()) resources.put(kind, {});
    resources.get(kind).put(name, ref);
  }
  const old = obj.get('Contents'), list = doc.newArray();
  list.push(doc.addStream('q\n', {}));
  if (old.isArray()) old.forEach((part) => list.push(part));
  else if (!old.isNull()) list.push(old);
  list.push(doc.addStream(`\nQ\nq ${inverse.map((v) => v.toFixed(5)).join(' ')} cm\n${ops}\nQ\n`, {}));
  obj.put('Contents', list);
}

const extra: Record<string, number> = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
const latin = (c: string) => extra[c] ?? (/[\x20-\x7e\xa0-\xff]/.test(c) ? c.charCodeAt(0) : 0);
const hex = (n: number, size: number) => n.toString(16).padStart(size, '0');

/** Letters to write with. Plain Latin uses a font every PDF reader has, and anything else brings its own. */
function pen(doc: Pdf, text: string, face: string) {
  const simple = [...text].every(latin), font = new mupdf.Font(simple ? face : 'zh-Hans');
  const ref = simple ? doc.addSimpleFont(font, 'Latin') : doc.addFont(font);
  const glyph = (c: string) => font.encodeCharacter(c.codePointAt(0)!);
  return {
    ref,
    missing: [...text].filter((c) => c.trim() && !glyph(c)),
    width: (s: string) => [...s].reduce((sum, c) => sum + font.advanceGlyph(glyph(c)), 0),
    show: (s: string) => `<${[...s].map((c) => (simple ? hex(latin(c), 2) : hex(glyph(c), 4))).join('')}> Tj`,
    done: () => { if (!simple) doc.subsetFonts(); },
  };
}

const sure = (p: { missing: string[] }) => {
  if (p.missing.length) throw new Error(`These characters can’t be written on a PDF: ${[...new Set(p.missing)].join(' ')}`);
};

export type Stamp = OnPage<Area> & { png: Uint8Array };

export function stamp(bytes: Uint8Array, stamps: Stamp[], _report: Report) {
  const doc = openPdf(bytes), made = new Map<string, mupdf.PDFObject>();
  for (const s of stamps) {
    const key = `${s.png.length}:${s.png.slice(-64).join()}`;
    const ref = made.get(key) ?? doc.addImage(new mupdf.Image(s.png));
    made.set(key, ref);
    const [x0, y0, x1, y1] = place(doc.loadPage(s.page), s), name = `Mark${++named}`;
    draw(doc, s.page, [{ kind: 'XObject', name, ref }], `${(x1 - x0).toFixed(3)} 0 0 ${(y0 - y1).toFixed(3)} ${x0.toFixed(3)} ${y1.toFixed(3)} cm /${name} Do`);
  }
  return save(doc);
}

export type Watermark = { text: string; strength: 'light' | 'medium' | 'strong'; slope: boolean };

export function watermark(bytes: Uint8Array, { text, strength, slope }: Watermark, _report: Report) {
  const doc = openPdf(bytes), p = pen(doc, text, 'Helvetica-Bold');
  sure(p);
  const fade = doc.addObject({ Type: doc.newName('ExtGState'), ca: { light: 0.1, medium: 0.2, strong: 0.38 }[strength] });
  for (let i = 0, n = doc.countPages(); i < n; i++) {
    const [x0, y0, x1, y1] = doc.loadPage(i).getBounds(), w = x1 - x0, h = y1 - y0;
    const angle = slope ? -Math.atan2(h, w) : 0, room = slope ? Math.hypot(w, h) * 0.66 : w * 0.8;
    const size = Math.min(room / p.width(text), h * 0.16), half = (p.width(text) * size) / 2, cap = size * 0.35;
    const c = Math.cos(angle), s = Math.sin(angle), x = (x0 + x1) / 2 - c * half - s * cap, y = (y0 + y1) / 2 - s * half + c * cap;
    draw(doc, i, [{ kind: 'Font', name: 'MarkF', ref: p.ref }, { kind: 'ExtGState', name: 'MarkG', ref: fade }],
      `/Artifact BMC /MarkG gs 0.05 0.2 0.24 rg BT /MarkF ${size.toFixed(2)} Tf ${[c, s, s, -c, x, y].map((v) => v.toFixed(4)).join(' ')} Tm ${p.show(text)} ET EMC`);
  }
  p.done();
  return save(doc);
}

export type Numbers = { spot: 'left' | 'center' | 'right'; top: boolean; start: number; style: 'plain' | 'page' | 'of' };

export function numbers(bytes: Uint8Array, { spot, top, start, style }: Numbers, _report: Report) {
  const doc = openPdf(bytes), p = pen(doc, '0123456789 Page of', 'Helvetica'), n = doc.countPages();
  for (let i = 0; i < n; i++) {
    const [x0, y0, x1, y1] = doc.loadPage(i).getBounds(), at = start + i, size = 10;
    const text = style === 'plain' ? `${at}` : style === 'page' ? `Page ${at}` : `${at} of ${start + n - 1}`, w = p.width(text) * size;
    const x = spot === 'left' ? x0 + 40 : spot === 'right' ? x1 - 40 - w : (x0 + x1 - w) / 2, y = top ? y0 + 32 : y1 - 24;
    draw(doc, i, [{ kind: 'Font', name: 'NumF', ref: p.ref }], `/Artifact BMC 0.1 g BT /NumF ${size} Tf 1 0 0 -1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${p.show(text)} ET EMC`);
  }
  return save(doc);
}

export type Word = Area & { text: string };

/** Lays the words read off a scan over its picture, invisibly, so they can be searched and copied. */
export function addWords(bytes: Uint8Array, pages: OnPage<{ words: Word[] }>[], _report: Report) {
  const doc = openPdf(bytes), p = pen(doc, pages.flatMap((g) => g.words.map((w) => w.text)).join(''), 'Helvetica');
  for (const { page, words } of pages) {
    const [x0, y0, x1, y1] = doc.loadPage(page).getBounds(), W = x1 - x0, H = y1 - y0;
    const lines = words.filter((w) => w.text.trim() && p.width(w.text) > 0).map((w) => {
      const size = Math.max(1, w.h * H), stretch = ((w.w * W) / (p.width(w.text) * size)) * 100;
      return `/ReadF ${size.toFixed(2)} Tf ${stretch.toFixed(2)} Tz 1 0 0 -1 ${(x0 + w.x * W).toFixed(2)} ${(y0 + (w.y + w.h * 0.82) * H).toFixed(2)} Tm ${p.show(w.text)}`;
    });
    if (lines.length) draw(doc, page, [{ kind: 'Font', name: 'ReadF', ref: p.ref }], `BT 3 Tr\n${lines.join('\n')}\nET`);
  }
  p.done();
  return save(doc);
}

// ---- Forms ----

export type Field = OnPage<Area> & { index: number; type: 'text' | 'long' | 'tick' | 'radio' | 'choice'; value: string; options: string[]; max: number; label: string };

export function fields(bytes: Uint8Array, _report: Report): Field[] {
  const doc = openPdf(bytes), out: Field[] = [];
  for (let page = 0, n = doc.countPages(); page < n; page++) {
    const p = doc.loadPage(page), [x0, y0, x1, y1] = p.getBounds(), w = x1 - x0, h = y1 - y0;
    p.getWidgets().forEach((box, index) => {
      if (box.isReadOnly() || box.isPushButton() || box.getFieldType() === 'signature') return;
      const [a, b, c, d] = box.getBounds();
      out.push({
        page, index, x: (a - x0) / w, y: (b - y0) / h, w: (c - a) / w, h: (d - b) / h,
        type: box.isCheckbox() ? 'tick' : box.isRadioButton() ? 'radio' : box.isChoice() ? 'choice' : box.isMultiline() ? 'long' : 'text',
        value: box.isCheckbox() || box.isRadioButton() ? (on(box) ? 'yes' : '') : box.getValue(),
        options: box.isChoice() ? box.getOptions() : [], max: box.isText() ? box.getMaxLen() : 0, label: box.getLabel() || box.getName(),
      });
    });
  }
  return out;
}

const on = (box: mupdf.PDFWidget) => {
  const state = box.getObject().get('AS').asName();
  return !!state && state !== 'Off';
};

export function fill(bytes: Uint8Array, answers: OnPage<{ index: number; value: string }>[], fixed: boolean, _report: Report) {
  const doc = openPdf(bytes);
  for (const page of new Set(answers.map((a) => a.page))) {
    const p = doc.loadPage(page), boxes = p.getWidgets();
    for (const { index, value } of answers.filter((a) => a.page === page)) {
      const box = boxes[index];
      if (box.isCheckbox() || box.isRadioButton()) { if (on(box) !== (value === 'yes')) box.toggle(); }
      else if (box.isChoice()) box.setChoiceValue(value);
      else box.setTextValue(value);
      box.update();
    }
    p.update();
  }
  if (fixed) doc.bake(false, true);
  return save(doc);
}

// ---- Private things ----

/** Opens a PDF with everything in view: comments and form answers become part of the page, and layers that are switched off are switched on. */
function openAll(bytes: Uint8Array) {
  const doc = openPdf(bytes);
  doc.bake();
  for (let i = 0, n = doc.countLayers(); i < n; i++) doc.setLayerVisible(i, true);
  return doc;
}

/** Straight and curly quotes look the same to whoever is typing, and so do the different dashes and spaces. */
const pattern = (words: string) => words.trim().replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  .replace(/['‘’ʼ`´]/g, "['‘’ʼ`´]").replace(/["“”„]/g, '["“”„]').replace(/[-‐‑‒–—−]/g, '[-‐‑‒–—−]').replace(/\s+/g, '[\\s\u00a0]+');

/** How to read a page: what copying it out would give, or only what's really drawn. Words past a cropped edge are still in the file, so they count. */
const reading = (copied: boolean) => (copied ? 'clip=no' : 'clip=no,ignore-actualtext');
const near = (a: number, b: number) => Math.abs(a - b) < 0.002;

/** Everywhere some words appear. Capitals and accents only count when `exact`. Pages that are just a picture can't be searched, so they're listed too. */
export function find(bytes: Uint8Array, words: string, exact: boolean, _report: Report): { spots: OnPage<Area>[]; pictures: number[] } {
  const doc = openAll(bytes), spots: OnPage<Area>[] = [], pictures: number[] = [];
  for (let page = 0, n = doc.countPages(); page < n; page++) {
    const p = doc.loadPage(page), [x0, y0, x1, y1] = p.getBounds(), w = x1 - x0, h = y1 - y0;
    // A tag can make letters read as something else, so look at what's drawn as well as at what would be copied out.
    for (const copied of [true, false]) {
      const hits = p.toStructuredText(reading(copied)).search(pattern(words), exact ? 'regexp' : 'regexp,ignore-case,ignore-diacritics').flat();
      if (hits.length >= 500) throw new Error('That is on one page too many times to count.'); // the engine stops there
      for (const q of hits) {
        const a = Math.min(q[0], q[4]), b = Math.min(q[1], q[3]), c = Math.max(q[2], q[6]), d = Math.max(q[5], q[7]), spot = { page, x: (a - x0) / w, y: (b - y0) / h, w: (c - a) / w, h: (d - b) / h };
        if (!spots.some((o) => o.page === page && near(o.x, spot.x) && near(o.y, spot.y) && near(o.w, spot.w))) spots.push(spot);
      }
    }
    let letters = 0, picture = false;
    p.toStructuredText('preserve-images').walk({ onChar(c) { if (c.trim()) letters++; }, onImageBlock() { picture = true; } });
    if (picture && !letters) pictures.push(page);
  }
  return { spots, pictures };
}

type Glyph = { c: string; box: mupdf.Rect };

/** The letters on a page: the ones really drawn, or the ones you'd get by copying them out, which a tag in the page can change. */
function glyphs(page: mupdf.Page, copied = false): Glyph[] {
  const out: Glyph[] = [];
  page.toStructuredText(reading(copied)).walk({
    onChar(c, _origin, _font, _size, q) {
      if (c.trim()) out.push({ c, box: [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])] });
    },
  });
  return out;
}

/** Whether a box really covers a letter. Every letter has empty space above and below it, and brushing that doesn't count. */
const covers = (b: mupdf.Rect, { box: [x0, y0, x1, y1] }: Glyph) =>
  Math.min(b[2], x1) - Math.max(b[0], x0) > (x1 - x0) * 0.12 && Math.min(b[3], y1 - (y1 - y0) * 0.24) > Math.max(b[1], y0 + (y1 - y0) * 0.26);

/** Thin strips through the middle of the covered letters, one for each run of them, so nothing next to them gets caught. */
function strips(letters: Glyph[], boxes: mupdf.Rect[]): mupdf.Rect[] {
  const out: mupdf.Rect[] = [];
  let last = -2;
  letters.forEach((g, i) => {
    if (!boxes.some((b) => covers(b, g))) return;
    const [x0, y0, x1, y1] = g.box, w = x1 - x0, h = y1 - y0, y = (y0 + y1) / 2, strip: mupdf.Rect = [x0 + w * 0.3, y - h * 0.06, x1 - w * 0.3, y + h * 0.06], before = out[out.length - 1];
    if (last === i - 1 && Math.abs(before[1] - strip[1]) < h * 0.05 && strip[0] > before[0]) before[2] = strip[2];
    else out.push(strip);
    last = i;
  });
  return out;
}

const tally = (list: Glyph[]) => {
  const count = new Map<string, number>();
  for (const { c } of list) count.set(c, (count.get(c) ?? 0) + 1);
  return count;
};

/** A tag inside a page can say what its letters read as, and that's what gets copied out. It would still say it after the letters had gone, so these go too. */
function dropTags(doc: Pdf) {
  const keys = ['ActualText', 'Alt', 'E'], tag = /\/(?:ActualText|Alt|E)\s*(?:\((?:\\[^]|[^\\()])*\)|<[\da-fA-F\s]*>)/g;
  const tidy = (ref: mupdf.PDFObject) => {
    if (!ref.isStream()) return;
    const bytes = ref.readStream().asUint8Array();
    let before = '';
    for (let i = 0; i < bytes.length; i += 8192) before += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const after = before.replace(tag, '');
    if (after !== before) ref.writeStream(Uint8Array.from(after, (c) => c.charCodeAt(0)));
  };
  for (let i = 0, n = doc.countPages(); i < n; i++) {
    const drawing = doc.findPage(i).get('Contents');
    if (drawing.isArray()) drawing.forEach((part) => tidy(part)); else tidy(drawing);
  }
  for (let i = 1, n = doc.countObjects(); i < n; i++) {
    const ref = doc.newIndirect(i);
    if (!ref.isDictionary()) continue;
    if (ref.get('Subtype').asName() === 'Form') tidy(ref);
    for (const holder of [ref, ref.get('Resources')]) {
      const list = holder.isDictionary() ? holder.get('Properties') : holder;
      if (list.isDictionary()) list.forEach((t) => { if (t.isDictionary()) for (const key of keys) t.delete(key); });
    }
  }
}

/** The pages in a new file of their own. Bookmarks, links, form data and tags for screen readers can all hold another copy of the words, so none of them come along. */
function justPages(doc: Pdf) {
  const out = new mupdf.PDFDocument(), map = out.newGraftMap(), layers = doc.getTrailer().get('Root').get('OCProperties');
  for (let i = 0, n = doc.countPages(); i < n; i++) {
    const from = doc.findPage(i), page = out.newDictionary();
    page.put('Type', out.newName('Page'));
    for (const key of ['Contents', 'Resources', 'MediaBox', 'CropBox', 'Rotate', 'UserUnit', 'Group']) {
      const value = from.getInheritable(key);
      if (!value.isNull()) page.put(key, map.graftObject(value));
    }
    out.insertPage(-1, out.addObject(page));
  }
  if (!layers.isNull()) out.getTrailer().get('Root').put('OCProperties', map.graftObject(layers));
  return out;
}

export function blackOut(bytes: Uint8Array, areas: OnPage<Area>[], report: Report) {
  const doc = openAll(bytes);
  const pages = [...new Set(areas.map((a) => a.page))], allowed = new Map<number, Map<string, number>>(), photos = new Set<string>(), shape = (ref: mupdf.PDFObject) => `${ref.get('Width')} ${ref.get('Height')}`;
  eachPicture(doc, (ref) => { if (isJpeg(ref)) photos.add(shape(ref)); });
  pages.forEach((at, i) => {
    report(`Blacking out page ${at + 1}`, i / pages.length);
    const page = doc.loadPage(at), boxes = areas.filter((a) => a.page === at).map((a) => place(page, a)), letters = glyphs(page);
    allowed.set(at, tally(letters.filter((g) => !boxes.some((b) => covers(b, g)))));
    const mark = (rects: mupdf.Rect[]) => { for (const r of rects) { const m = page.createAnnotation('Redact'); m.setRect(r); m.update(); } };
    mark(strips(letters, boxes));
    page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE, mupdf.PDFPage.REDACT_TEXT_REMOVE);
    mark(boxes);
    page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_PIXELS, mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED, mupdf.PDFPage.REDACT_TEXT_NONE);
    // The engine closes the gap a little, so the exact width of a word can't be used to guess it.
    // That can slide the next letters under the box, so the box stops where they start.
    const now = glyphs(doc.loadPage(at));
    for (const b of boxes) for (const { box: g } of now) {
      const level = (g[1] + g[3]) / 2;
      if (level > b[1] && level < b[3] && g[0] < b[2] && g[0] > b[0] + (b[2] - b[0]) * 0.3) b[2] = g[0] - 0.5;
    }
    draw(doc, at, [], boxes.map((b) => `0 g ${b[0].toFixed(2)} ${b[1].toFixed(2)} ${(b[2] - b[0]).toFixed(2)} ${(b[3] - b[1]).toFixed(2)} re f`).join('\n'));
  });
  // A photo that was touched comes back unpacked, which can make the file many times bigger.
  eachPicture(doc, (ref) => { if (!isJpeg(ref) && photos.has(shape(ref))) pack(doc, ref, 90); });
  const clean = justPages(doc);
  dropTags(clean);
  const out = strip(save(clean), report);

  // Open the finished file again and make sure everything under the boxes really went.
  const check = openAll(out);
  for (const at of pages) for (const [c, n] of tally(glyphs(check.loadPage(at), true))) {
    if (n > (allowed.get(at)!.get(c) ?? 0)) throw new Error('Some of that text could not be removed, so nothing was saved.');
  }
  return out;
}

export function lock(bytes: Uint8Array, password: string, _report: Report) {
  return save(openPdf(bytes), { encrypt: 'aes-256', 'user-password': password, 'owner-password': password });
}

/** Opens a locked PDF with its password. Gives back null when the password is wrong. */
export function unlock(bytes: Uint8Array, password: string, _report: Report) {
  const doc = mupdf.Document.openDocument(bytes, 'file.pdf');
  // A PDF that opens on its own can still have limits, and only its owner's password (4) lifts those.
  const wanted = doc.needsPassword() ? 6 : 4;
  if (!(doc.authenticatePassword(password) & wanted)) return null;
  return save(doc.asPDF()!, { encrypt: 'none' });
}

export type Lockdown = 'open' | 'locked' | 'limited';

export function lockState(bytes: Uint8Array, _report: Report): Lockdown {
  const doc = mupdf.Document.openDocument(bytes, 'file.pdf');
  if (doc.needsPassword()) return 'locked';
  return doc.asPDF()?.getTrailer().get('Encrypt').isDictionary() ? 'limited' : 'open';
}

export type Detail = { label: string; value: string };
const named_details: [string, string][] = [['Title', 'Title'], ['Author', 'Author'], ['Subject', 'Subject'], ['Keywords', 'Keywords'], ['Made in', 'Creator'], ['PDF made by', 'Producer'], ['Created', 'CreationDate'], ['Last changed', 'ModDate']];

export function details(bytes: Uint8Array, _report: Report): Detail[] {
  const doc = openPdf(bytes), info = doc.getTrailer().get('Info'), root = doc.getTrailer().get('Root'), out: Detail[] = [];
  if (info.isDictionary()) for (const [label, key] of named_details) {
    const v = info.get(key);
    if (v.isString() && v.asString().trim()) out.push({ label, value: v.asString().trim() });
  }
  if (root.get('Metadata').isStream()) out.push({ label: 'Editing record', value: 'Yes' });
  const files = Object.keys(doc.getEmbeddedFiles());
  if (files.length) out.push({ label: 'Attached files', value: files.join(', ') });
  const names = new Set<string>();
  let photos = 0;
  for (let i = 0, n = doc.countPages(); i < n; i++) for (const a of doc.loadPage(i).getAnnotations()) {
    const who = a.getObject().get('T');
    if (who.isString() && who.asString().trim()) names.add(who.asString().trim());
  }
  for (let i = 1, n = doc.countObjects(); i < n; i++) {
    const ref = doc.newIndirect(i);
    if (isJpeg(ref)) { const b = copy(ref.readRawStream().asUint8Array()); if (cleanJpeg(b).length < b.length) photos++; }
  }
  if (names.size) out.push({ label: 'Names on comments', value: [...names].join(', ') });
  if (photos) out.push({ label: 'Photo details', value: photos === 1 ? 'In 1 photo' : `In ${photos} photos` });
  return out;
}

function isJpeg(ref: mupdf.PDFObject) {
  if (!ref.isStream() || ref.get('Subtype').asName() !== 'Image') return false;
  const f = ref.get('Filter');
  return f.asName() === 'DCTDecode' || (f.isArray() && f.length === 1 && f.get(0).asName() === 'DCTDecode');
}

export function strip(bytes: Uint8Array, _report: Report) {
  const doc = openPdf(bytes), trailer = doc.getTrailer(), root = trailer.get('Root');
  trailer.delete('Info');
  for (const key of ['Metadata', 'PieceInfo', 'LastModified', 'SpiderInfo', 'AF']) root.delete(key);
  for (const name of Object.keys(doc.getEmbeddedFiles())) doc.deleteEmbeddedFile(name);
  for (let i = 0, n = doc.countPages(); i < n; i++) {
    const page = doc.findPage(i), notes = page.get('Annots');
    for (const key of ['Metadata', 'PieceInfo', 'LastModified', 'Thumb', 'AF']) page.delete(key);
    if (notes.isArray()) notes.forEach((a) => { if (a.get('Subtype').asName() !== 'Widget') for (const key of ['T', 'M', 'CreationDate', 'NM']) a.delete(key); });
  }
  for (let i = 1, n = doc.countObjects(); i < n; i++) {
    const ref = doc.newIndirect(i);
    if (!ref.isStream()) continue;
    if (['Image', 'Form'].includes(ref.get('Subtype').asName())) for (const key of ['Metadata', 'PieceInfo', 'LastModified']) ref.delete(key);
    if (isJpeg(ref)) { const b = copy(ref.readRawStream().asUint8Array()), clean = cleanJpeg(b); if (clean.length < b.length) ref.writeRawStream(clean); }
  }
  return save(doc, { 'regenerate-id': 'yes' });
}
