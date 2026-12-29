// Pages to pictures and slides, and everything else to PDF.
import * as mupdf from 'mupdf';
import type { Report } from '../lib/rpc.ts';
import { findTables, type Line, type PageContent, readPage, toCells, toColumns, toRows } from './content.ts';
import { copy, openAny, openPdf, RGB, save } from './open.ts';
import type { Run } from '../lib/doc.ts';

const LONGEST = 7000; // dots along the longest side, so a poster doesn't use up all the memory

export const zoom = (page: mupdf.Page, dpi: number) => {
  const [x0, y0, x1, y1] = page.getBounds();
  return Math.min(dpi / 72, LONGEST / Math.max(x1 - x0, y1 - y0));
};

export type Pixels = { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };

export function pixels(page: mupdf.Page, scale: number): Pixels {
  const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), RGB, false), width = pix.getWidth(), height = pix.getHeight();
  const from = pix.getPixels(), stride = pix.getStride(), rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, o = 0; y < height; y++) for (let x = 0, i = y * stride; x < width; x++, i += 3) {
    rgba[o++] = from[i]; rgba[o++] = from[i + 1]; rgba[o++] = from[i + 2]; rgba[o++] = 255;
  }
  pix.destroy();
  return { width, height, rgba };
}

export function pictures(bytes: Uint8Array, name: string, type: 'jpg' | 'png', dpi: number, report: Report) {
  const doc = openAny(bytes, name), n = doc.countPages(), out: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < n; i++) {
    report(`Drawing page ${i + 1} of ${n}`, i / n);
    const page = doc.loadPage(i), z = zoom(page, dpi), pix = page.toPixmap(mupdf.Matrix.scale(z, z), RGB, false);
    pix.setResolution(dpi, dpi);
    out.push(copy(type === 'png' ? pix.asPNG() : pix.asJPEG(88)));
    pix.destroy();
    page.destroy();
  }
  return out;
}

const PAPER = { page: [595, 842, 11], book: [420, 595, 11] } as const;

export function toPdf(bytes: Uint8Array, name: string, paper: keyof typeof PAPER, css: string, report: Report) {
  const doc = openAny(bytes, name);
  if (css) doc.style(true, css);
  const [width, height, letters] = PAPER[paper];
  if (doc.isReflowable() as unknown as boolean) doc.layout(width, height, letters);
  const n = doc.countPages(), buffer = new mupdf.Buffer(), missing = new Set<string>();
  const writer = new mupdf.DocumentWriter(buffer, 'pdf', '');
  const links: { page: number; box: mupdf.Rect; uri: string }[] = [];
  for (let i = 0; i < n; i++) {
    report(`Laying out page ${i + 1} of ${n}`, i / n);
    const page = doc.loadPage(i), pen = writer.beginPage(page.getBounds());
    page.run(pen, mupdf.Matrix.identity);
    pen.close();
    writer.endPage();
    page.toStructuredText('').walk({ onChar(c, _o, font) { if (c.trim() && c !== '\u00ad' && !font.encodeCharacter(c.codePointAt(0)!)) missing.add(c); } });
    for (const link of page.getLinks()) {
      const uri = link.getURI(), to = link.isExternal() ? -1 : doc.resolveLink(link);
      if (link.isExternal() ? /^(https?|mailto):/i.test(uri) : to >= 0) links.push({ page: i, box: link.getBounds(), uri: link.isExternal() ? uri : `#page=${to + 1}` });
    }
  }
  writer.close();
  const out = openPdf(copy(buffer.asUint8Array()));
  for (const l of links) out.loadPage(l.page).createLink(l.box, l.uri);
  const contents = out.outlineIterator();
  for (const item of doc.loadOutline() ?? []) if (item.title && item.page !== undefined) contents.insert({ title: item.title, uri: `#page=${item.page + 1}`, open: false });
  try { out.subsetFonts(); } catch { /* fine to carry the whole font */ }
  return { pdf: save(out), missing: [...missing].slice(0, 12).join(' ') };
}

/** Photos to PDF, one to a page, each page shaped to fit its photo. */
export function photosToPdf(photos: Uint8Array[], report: Report) {
  const doc = new mupdf.PDFDocument();
  photos.forEach((data, i) => {
    report(`Adding photo ${i + 1} of ${photos.length}`, i / photos.length);
    const image = new mupdf.Image(data), w = image.getWidth(), h = image.getHeight(), fit = Math.min(842 / Math.max(w, h), 595 / Math.min(w, h), 1);
    const W = w * fit, H = h * fit, ref = doc.addImage(image);
    doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, { XObject: { Photo: ref } }, `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Photo Do Q`));
  });
  return save(doc);
}

export type Slide = { back?: { data: Uint8Array; type: 'png' | 'jpg' }; boxes: { x: number; y: number; w: number; h: number; pitch: number; lines: { runs: Run[]; x: number }[] }[] };
export type Deck = { width: number; height: number; slides: Slide[] };

/** Each page becomes a slide: real text boxes, sitting on a picture of everything else on the page. */
export function deck(bytes: Uint8Array, report: Report): Deck {
  const doc = openPdf(bytes), n = doc.countPages(), slides: Slide[] = [];
  const [x0, y0, x1, y1] = doc.loadPage(0).getBounds(), width = x1 - x0, height = y1 - y0;
  for (let i = 0; i < n; i++) {
    report(`Making slide ${i + 1} of ${n}`, i / n);
    let page = doc.loadPage(i);
    const read = readPage(page, new Map(), false), fit = Math.min(width / read.width, height / read.height);
    const left = (width - read.width * fit) / 2, top = (height - read.height * fit) / 2;
    const all = page.createAnnotation('Redact');
    all.setRect(page.getBounds());
    all.update();
    page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE, mupdf.PDFPage.REDACT_TEXT_REMOVE);
    page = doc.loadPage(i);
    const z = zoom(page, 150), pix = page.toPixmap(mupdf.Matrix.scale(z, z), RGB, false);
    let back: Slide['back'];
    if (pix.getPixels().some((v) => v < 250)) {
      const png = copy(pix.asPNG()), jpg = copy(pix.asJPEG(90));
      back = png.length < jpg.length * 1.2 ? { data: png, type: 'png' } : { data: jpg, type: 'jpg' };
    }
    pix.destroy();
    const groups: Line[][] = [];
    for (const l of read.lines) {
      const group = groups[groups.length - 1], prev = group?.[group.length - 1];
      const below = prev && l.block === prev.block && l.y0 > prev.y0 + prev.size * 0.6 && l.y0 - prev.y1 < prev.size && Math.min(l.x1, prev.x1) > Math.max(l.x0, prev.x0) && Math.abs(l.size - prev.size) < 1;
      if (below) group.push(l);
      else groups.push([l]);
    }
    slides.push({
      back,
      boxes: groups.map((lines) => {
        const x = Math.min(...lines.map((l) => l.x0)), y = Math.min(...lines.map((l) => l.y0));
        const pitch = lines.length > 1 ? (lines[lines.length - 1].y0 - lines[0].y0) / (lines.length - 1) : lines[0].y1 - lines[0].y0;
        return {
          x: left + x * fit, y: top + y * fit, w: (Math.max(...lines.map((l) => l.x1)) - x) * fit, h: (Math.max(...lines.map((l) => l.y1)) - y) * fit, pitch: Math.max(1, pitch * fit),
          lines: lines.map((l) => ({ x: (l.x0 - x) * fit, runs: l.runs.map((r) => ({ ...r, size: (r.size ?? 11) * fit })) })),
        };
      }),
    });
  }
  return { width, height, slides };
}

export type Sheet = { name: string; rows: string[][] };

/** Every table becomes its own sheet. With no tables, each page's text goes in as rows. */
export function sheets(pages: PageContent[]): Sheet[] {
  const out: Sheet[] = [], text = (rows: Run[][][]) => rows.map((r) => r.map((c) => c.map((x) => x.text).join('').trim()));
  pages.forEach((p, i) => findTables(p.lines).forEach((t) => out.push({ name: `Table ${out.length + 1} (page ${i + 1})`, rows: text(t.cells) })));
  if (out.length) return out;
  return pages.map((p, i) => {
    const rows = toRows(p.lines), columns = rows.some((r) => r.length > 1) ? toColumns(rows) : [[0, p.width] as [number, number]];
    return { name: `Page ${i + 1}`, rows: rows.length ? text(toCells(rows, columns)) : [] };
  });
}
