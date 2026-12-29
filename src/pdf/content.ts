// Turns laid-out pages back into headings, paragraphs, lists, tables and pictures.
import * as mupdf from 'mupdf';
import { add, type Block, type Doc, type Picture, plain, type Run, tidy, trim } from '../lib/doc.ts';
import type { Report } from '../lib/rpc.ts';
import { copy, RGB } from './open.ts';

type Box = { x0: number; y0: number; x1: number; y1: number };
export type Line = Box & { runs: Run[]; text: string; size: number; block: number; bullet?: 'dot' | 'number' };
export type PageContent = { width: number; height: number; lines: Line[]; pictures: (Picture & Box & { block: number })[] };
type Face = Pick<Run, 'bold' | 'italic' | 'code' | 'font'>;

const DOTS = /^[•◦▪▫●○■□‣⁃∙·➢➤✓✔–—*-]$/;
const DOT_START = /^[•◦▪▫●○■□‣⁃∙➢➤✓✔]\s*/;
const NUMBER = /^\(?(\d{1,3}|[a-zA-Z]|[ivx]{1,4})[.)]$/;
const NUMBER_START = /^\(?(\d{1,3})[.)]\s+/;

function faceOf(font: mupdf.Font): Face {
  const raw = font.getName().replace(/^[A-Z]{6}\+/, '');
  const family = raw
    .replace(/[-,_ ]?(Bold|Italic|Oblique|Regular|Roman|Medium|Semi|Demi|Light|Black|Heavy|Book|It|Obl|MT|PS|Identity-H)+$/gi, '')
    .replace(/(PS|MT|PSMT)$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  return {
    bold: font.isBold() || /bold|black|heavy|semib|demi/i.test(raw) || undefined,
    italic: font.isItalic() || /ital|obliq/i.test(raw) || undefined,
    code: font.isMono() || /mono|courier|consol|menlo/i.test(raw) || undefined,
    font: family.trim() || undefined,
  };
}

export function readPage(page: mupdf.Page, faces: Map<number, Face>, withPictures: boolean): PageContent {
  const [bx, by, bx1, by1] = page.getBounds();
  const links = page.getLinks().filter((l) => l.isExternal()).map((l) => ({ box: l.getBounds(), href: l.getURI() }));
  const lines: Line[] = [];
  const pictures: PageContent['pictures'] = [];
  let block = 0;
  let line: Line | null = null;

  const finish = () => {
    if (!line) return;
    line.runs = trim(line.runs);
    line.text = plain(line.runs);
    if (line.text) lines.push(line);
    line = null;
  };

  page.toStructuredText('preserve-images').walk({
    beginTextBlock: () => void block++,
    beginLine: finish,
    endLine: finish,
    onChar(c, origin, font, size, quad, color) {
      const x0 = Math.min(quad[0], quad[4]) - bx, x1 = Math.max(quad[2], quad[6]) - bx;
      const y0 = Math.min(quad[1], quad[3]) - by, y1 = Math.max(quad[5], quad[7]) - by;
      // A wide gap inside one line means two separate things sitting side by side, like cells in a table.
      if (line && c !== ' ' && x0 - line.x1 > size * 1.6) finish();
      if (!line) {
        if (!c.trim()) return;
        line = { x0, y0, x1, y1, runs: [], text: '', size, block };
      }
      let face = faces.get(font.pointer);
      if (!face) faces.set(font.pointer, (face = faceOf(font)));
      const cx = (x0 + x1) / 2 + bx, link = links.find(({ box }) => cx > box[0] && cx < box[2] && origin[1] >= box[1] && origin[1] <= box[3] + 1);
      const hex = color.length === 3 ? color.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('') : undefined;
      add(line.runs, { text: c, ...face, size: Math.round(size * 2) / 2, color: hex === '000000' ? undefined : hex, href: link?.href });
      if (c.trim()) {
        line.x1 = Math.max(line.x1, x1);
        line.y0 = Math.min(line.y0, y0);
        line.y1 = Math.max(line.y1, y1);
        line.size = Math.max(line.size, size);
      }
    },
    onImageBlock(box, _transform, image) {
      block++;
      const width = box[2] - box[0], height = box[3] - box[1];
      if (!withPictures || width < 12 || height < 12) return;
      try {
        const clear = !!image.getMask();
        let pix = image.toPixmap();
        if (pix.getColorSpace()?.getType() !== 'RGB') pix = pix.convertToColorSpace(RGB, false);
        const data = clear || pix.getWidth() * pix.getHeight() < 40000 ? pix.asPNG() : pix.asJPEG(88);
        pictures.push({ kind: 'image', data: copy(data), type: clear || pix.getWidth() * pix.getHeight() < 40000 ? 'png' : 'jpg', width, height, x0: box[0] - bx, y0: box[1] - by, x1: box[2] - bx, y1: box[3] - by, block });
        pix.destroy();
      } catch {
        // A picture the engine can't read is left out, and the rest of the page still comes through.
      }
    },
  });
  finish();
  return { width: bx1 - bx, height: by1 - by, lines: joinBullets(lines), pictures };
}

/** A bullet or number usually sits apart from its text, so put the two back together. */
function joinBullets(lines: Line[]): Line[] {
  const gone = new Set<Line>();
  for (const mark of lines) {
    const dot = DOTS.test(mark.text);
    if (!dot && !NUMBER.test(mark.text)) continue;
    const next = lines
      .filter((l) => l !== mark && !gone.has(l) && l.x0 >= mark.x1 - 1 && l.x0 - mark.x1 < 60 && l.y0 < mark.y1 && l.y1 > mark.y0)
      .sort((a, b) => a.x0 - b.x0)[0];
    if (!next || next.bullet) continue;
    next.bullet = dot ? 'dot' : 'number';
    next.runs = [{ text: mark.text + ' ' }, ...next.runs];
    next.text = plain(next.runs);
    next.x0 = mark.x0;
    gone.add(mark);
  }
  return lines.filter((l) => !gone.has(l));
}

const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

export function toRows(lines: Line[]): Line[][] {
  const rows: { y0: number; y1: number; lines: Line[] }[] = [];
  for (const l of [...lines].sort((a, b) => a.y0 - b.y0)) {
    const row = rows.find((r) => Math.min(r.y1, l.y1) - Math.max(r.y0, l.y0) > 0.5 * Math.min(r.y1 - r.y0, l.y1 - l.y0));
    if (row) row.lines.push(l);
    else rows.push({ y0: l.y0, y1: l.y1, lines: [l] });
  }
  return rows.map((r) => r.lines.sort((a, b) => a.x0 - b.x0));
}

/** Works out the columns from the fullest rows, so a heading across the top doesn't merge them all. */
export function toColumns(rows: Line[][]): [number, number][] {
  const most = Math.max(...rows.map((r) => r.length));
  const spans = rows.filter((r) => r.length >= Math.max(2, most * 0.75)).flat().map((l): [number, number] => [l.x0, l.x1]).sort((a, b) => a[0] - b[0]);
  const columns: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = columns[columns.length - 1];
    if (last && a < last[1] - 1) last[1] = Math.max(last[1], b);
    else columns.push([a, b]);
  }
  return columns;
}

export function toCells(rows: Line[][], columns: [number, number][]): Run[][][] {
  const table: Run[][][] = [];
  let bottom = 0;
  for (const row of rows) {
    const cells: Run[][] = columns.map(() => []);
    for (const l of row) {
      const over = columns.map(([a, b]) => Math.min(b, l.x1) - Math.max(a, l.x0));
      const at = over.indexOf(Math.max(...over));
      cells[at] = cells[at].length ? [...cells[at], { text: ' ' }, ...l.runs] : l.runs;
    }
    const top = Math.min(...row.map((l) => l.y0)), size = row[0].size;
    const before = table[table.length - 1];
    // The second line of a wrapped cell: nothing in the first column, and tight under the row above.
    if (before && !cells[0].length && top - bottom < size * 0.45) cells.forEach((c, i) => c.length && (before[i] = [...before[i], { text: ' ' }, ...c]));
    else table.push(cells);
    bottom = Math.max(...row.map((l) => l.y1));
  }
  return table.map((row) => row.map(tidy));
}

export function findTables(lines: Line[]): { rows: Line[][]; cells: Run[][][] }[] {
  const found: { rows: Line[][]; cells: Run[][][] }[] = [];
  let rows: Line[][] = [];
  const flush = () => {
    const full = rows.filter((r) => r.length > 1);
    if (full.length >= 2) {
      const columns = toColumns(rows);
      const long = middle(full.flat().map((l) => l.text.length));
      const filled = full.flat().length / (full.length * columns.length);
      // Two or three columns of long lines is a newsletter layout, not a table.
      if (columns.length >= 2 && filled > 0.45 && (long <= 38 || columns.length > 3)) found.push({ rows, cells: toCells(rows, columns) });
    }
    rows = [];
  };
  let bottom = 0;
  for (const row of toRows(lines.filter((l) => !l.bullet))) {
    const top = Math.min(...row.map((l) => l.y0)), size = middle(row.map((l) => l.size));
    if (rows.length && top - bottom > size * 2.6) flush();
    if (row.length > 1) rows.push(row);
    else if (rows.length && top - bottom < size * 0.45 && row[0].x0 > rows[0][0].x0 + 4) rows.push(row);
    else flush();
    bottom = Math.max(...row.map((l) => l.y1));
  }
  flush();
  return found;
}

const wide = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

function joinLines(lines: Line[]): Run[] {
  let runs: Run[] = [];
  for (const l of lines) {
    const before = plain(runs);
    if (!before) runs = [...l.runs];
    else if (/[a-z]-$/.test(before) && /^[a-z]/.test(l.text)) {
      const last = runs[runs.length - 1];
      runs = [...runs.slice(0, -1), { ...last, text: last.text.slice(0, -1) }, ...l.runs];
    } else runs = [...runs, { ...runs[runs.length - 1], text: wide.test(before.slice(-1)) && wide.test(l.text[0]) ? '' : ' ' }, ...l.runs];
  }
  return tidy(runs);
}

function toParagraphs(lines: Line[], body: number, left: number, right: number): Block[] {
  const groups: Line[][] = [];
  const pitch = middle(lines.slice(1).map((l, i) => l.y0 - lines[i].y0).filter((d) => d > 0));
  const edge = Math.max(...lines.map((l) => l.x1));
  for (const l of lines) {
    const group = groups[groups.length - 1], prev = group?.[group.length - 1];
    const starts = !prev || l.bullet || DOT_START.test(l.text) || NUMBER_START.test(l.text) || Math.abs(l.size - prev.size) > prev.size * 0.12;
    const sameRow = prev && Math.abs(l.y0 - prev.y0) < prev.size * 0.4;
    const short = prev && !sameRow && prev.x1 < edge - Math.max(prev.size * 4, (edge - prev.x0) * 0.2) && Math.abs(prev.x0 - l.x0) < prev.size * 2;
    const gap = prev && pitch > 0 && l.y0 - prev.y0 > pitch * 1.5;
    if (starts || ((short || gap) && !sameRow)) groups.push([l]);
    else group.push(l);
  }
  return groups.map((group): Block => {
    const runs = joinLines(group), text = plain(runs), size = group[0].size;
    const dot = text.match(DOT_START) ?? (group[0].bullet === 'dot' ? text.match(/^\S\s*/) : null);
    const number = text.match(NUMBER_START) ?? (group[0].bullet === 'number' ? text.match(/^\S+\s*/) : null);
    if ((dot || number) && size < body * 1.25) {
      let cut = (dot ?? number)![0].length;
      const rest = runs.map((r) => { const take = Math.min(cut, r.text.length); cut -= take; return { ...r, text: r.text.slice(take) }; });
      return { kind: 'item', ordered: !dot, depth: Math.min(3, Math.max(0, Math.round((group[0].x0 - left - 18) / 22))), runs: trim(rest), start: number ? Number(number[1]) || undefined : undefined };
    }
    const spaceL = Math.min(...group.map((l) => l.x0)) - left, spaceR = right - Math.max(...group.map((l) => l.x1)), across = right - left;
    const align = spaceL > across * 0.06 && Math.abs(spaceL - spaceR) < across * 0.04 ? 'center' as const : spaceL > across * 0.35 && spaceR < across * 0.02 ? 'right' as const : undefined;
    if (size >= body * 1.15 && text.length < 160) return { kind: 'heading', level: size >= body * 1.6 ? 1 : size >= body * 1.3 ? 2 : 3, runs, align };
    return { kind: 'para', runs, align };
  });
}

/** Lines that repeat along the top or bottom of most pages are headers and footers, not part of the text. */
function dropRepeats(pages: PageContent[]) {
  if (pages.length < 3) return;
  const key = (p: PageContent, l: Line) => (l.y1 < p.height * 0.09 || l.y0 > p.height * 0.91 ? `${Math.round(l.y0 / 6)}|${l.text.replace(/\d+/g, '#')}` : '');
  const seen = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.lines.map((l) => key(p, l)))) if (k) seen.set(k, (seen.get(k) ?? 0) + 1);
  for (const p of pages) p.lines = p.lines.filter((l) => (seen.get(key(p, l)) ?? 0) < pages.length * 0.6);
}

export function readPages(doc: mupdf.Document, report: Report, withPictures = true): PageContent[] {
  const faces = new Map<number, Face>(), pages: PageContent[] = [], n = doc.countPages();
  for (let i = 0; i < n; i++) {
    report(`Reading page ${i + 1} of ${n}`, i / n);
    const page = doc.loadPage(i);
    pages.push(readPage(page, faces, withPictures));
    page.destroy();
  }
  return pages;
}

export function hasText(doc: mupdf.Document): boolean {
  const n = Math.min(doc.countPages(), 5);
  let letters = 0;
  for (let i = 0; i < n; i++) letters += doc.loadPage(i).toStructuredText('').asText().replace(/\s/g, '').length;
  return letters > n * 8;
}

export function toDoc(pages: PageContent[], title: string): Doc {
  dropRepeats(pages);
  const sizes = new Map<number, number>();
  for (const p of pages) for (const l of p.lines) sizes.set(Math.round(l.size * 2) / 2, (sizes.get(Math.round(l.size * 2) / 2) ?? 0) + l.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;
  const blocks: Block[] = [];

  pages.forEach((page, at) => {
    const tables = findTables(page.lines), taken = new Map<Line, (typeof tables)[number]>();
    for (const t of tables) for (const l of t.rows.flat()) taken.set(l, t);
    const left = Math.min(...page.lines.map((l) => l.x0)), right = Math.max(...page.lines.map((l) => l.x1));
    const scanned = page.lines.length > 0;
    // Keep the order the page was written in, which is what gets columns right.
    const parts: { block: number; make: () => Block[] }[] = [];
    const groups = new Map<number, Line[]>();
    for (const l of page.lines) if (!taken.has(l)) groups.set(l.block, [...(groups.get(l.block) ?? []), l]);
    for (const [block, lines] of groups) parts.push({ block, make: () => toParagraphs(lines, body, left, right) });
    for (const t of tables) parts.push({ block: Math.min(...t.rows.flat().map((l) => l.block)), make: () => [{ kind: 'table', rows: t.cells, head: t.cells[0].every((c) => !c.length || c.every((r) => r.bold)) }] });
    for (const p of page.pictures) {
      // On a scan that has been read, the picture of the page is the page, so the text is enough.
      if (scanned && (p.x1 - p.x0) * (p.y1 - p.y0) > page.width * page.height * 0.8) continue;
      parts.push({ block: p.block, make: () => [{ kind: 'image', data: p.data, type: p.type, width: p.width, height: p.height }] });
    }
    const made = parts.sort((a, b) => a.block - b.block).flatMap((p) => p.make());
    const last = blocks[blocks.length - 1], first = made[0];
    if (last?.kind === 'para' && first?.kind === 'para' && !/[.!?:;"”)]\s*$/.test(plain(last.runs)) && /^[a-z]/.test(plain(first.runs))) {
      last.runs = tidy([...last.runs, { ...last.runs[last.runs.length - 1], text: ' ' }, ...first.runs]);
      made.shift();
    } else if (at > 0 && blocks.length && made.length) {
      const before = pages[at - 1], end = Math.max(0, ...before.lines.map((l) => l.y1), ...before.pictures.map((p) => p.y1));
      if (end < before.height * 0.72) blocks.push({ kind: 'break' });
    }
    blocks.push(...made);
  });
  return { title, blocks };
}
