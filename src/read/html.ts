import { add, type Align, type Block, type Doc, type Picture, plain, type Run, tidy, trim } from '../lib/doc.ts';
import { measure } from '../images/files.ts';

export type FindFile = (path: string) => Uint8Array | undefined;

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'IFRAME', 'OBJECT', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'NAV']);
const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'ADDRESS', 'CENTER', 'DL', 'DT', 'DD', 'FORM', 'FIELDSET', 'DETAILS', 'SUMMARY', 'BODY', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'PRE', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

export function picture(data: Uint8Array, alt = '', shown?: { width?: number; height?: number }): Picture | null {
  const m = measure(data);
  if (!m || !m.width || !m.height) return null;
  const width = shown?.width || (shown?.height ? (shown.height * m.width) / m.height : m.width), height = shown?.height && shown.width ? shown.height : (width * m.height) / m.width;
  return { kind: 'image', data, type: m.type, width: width * 0.75, height: height * 0.75, alt };
}

function dataUrl(src: string): Uint8Array | undefined {
  const m = src.match(/^data:[^,]*?(;base64)?,([\s\S]*)$/i);
  if (!m) return;
  try {
    return m[1] ? Uint8Array.from(atob(m[2].replace(/\s/g, '')), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[2]));
  } catch { return; }
}

export function fromHtml(html: string, title: string, find?: FindFile): Doc {
  // Parsed as an inert page: scripts in it never run and nothing in it is fetched.
  const page = new DOMParser().parseFromString(html, 'text/html'), blocks: Block[] = [];
  let runs: Run[] = [], align: Align | undefined, left = 0;

  const flush = (make: (r: Run[]) => Block = (r) => ({ kind: 'para', runs: r, align })) => {
    const done = trim(runs);
    runs = [];
    if (done.length) blocks.push(make(done));
  };
  const image = (el: Element): Picture | null => {
    const src = el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '', data = /^data:/i.test(src) ? dataUrl(src) : find?.(src);
    if (!data) { if (src) left++; return null; }
    return picture(data, el.getAttribute('alt') ?? '', { width: Number(el.getAttribute('width')) || undefined, height: Number(el.getAttribute('height')) || undefined });
  };

  const inline = (node: Node, style: Omit<Run, 'text'>, into: Run[], pictures: Block[]) => {
    if (node.nodeType === 3) {
      let text = (node.textContent ?? '').replace(/[ \t\r\n\f]+/g, ' ');
      if (/\s$/.test(plain(into)) || !into.length) text = text.replace(/^ /, '');
      if (text) add(into, { text, ...style });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement, tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    if (tag === 'BR') return add(into, { text: '\n', ...style });
    if (tag === 'IMG' || tag === 'IMAGE') { const p = image(el); if (p) pictures.push(p); return; }
    const next = { ...style }, look = el.style;
    if (['B', 'STRONG', 'TH'].includes(tag) || Number(look?.fontWeight) >= 600 || look?.fontWeight === 'bold') next.bold = true;
    if (['I', 'EM', 'CITE', 'DFN', 'VAR'].includes(tag) || look?.fontStyle === 'italic') next.italic = true;
    if (['CODE', 'KBD', 'SAMP', 'TT'].includes(tag)) next.code = true;
    if (['S', 'DEL', 'STRIKE'].includes(tag)) next.strike = true;
    if (tag === 'SUP') next.raise = 'sup';
    if (tag === 'SUB') next.raise = 'sub';
    if (tag === 'A' && el.getAttribute('href')) next.href = /^(https?:|mailto:|tel:)/i.test(el.getAttribute('href')!) ? el.getAttribute('href')! : undefined;
    for (const child of el.childNodes) inline(child, next, into, pictures);
    if (BLOCKS.has(tag) && into.length && !/\n$/.test(plain(into))) add(into, { text: '\n', ...style });
  };

  const cells = (el: Element): Run[] => {
    const into: Run[] = [];
    for (const child of el.childNodes) inline(child, {}, into, []);
    return trim(into);
  };

  const walk = (node: Node, depth: number) => {
    if (node.nodeType === 3 || (node.nodeType === 1 && !BLOCKS.has((node as Element).tagName.toUpperCase()) && !(node as Element).querySelector?.('p,div,table,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre,section'))) {
      const pictures: Block[] = [];
      inline(node, {}, runs, pictures);
      if (pictures.length) { flush(); blocks.push(...pictures); }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement, tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    flush();
    const before = align, set = (el.getAttribute('align') || el.style?.textAlign || (tag === 'CENTER' ? 'center' : '')).toLowerCase();
    align = set === 'center' || set === 'right' ? set : set ? undefined : before;
    const all = () => el.childNodes.forEach((c) => walk(c, depth));
    if (/^H[1-6]$/.test(tag)) {
      const pictures: Block[] = [];
      for (const c of el.childNodes) inline(c, {}, runs, pictures);
      flush((r) => ({ kind: 'heading', level: Number(tag[1]), runs: r, align }));
      blocks.push(...pictures);
    } else if (tag === 'HR') blocks.push({ kind: 'rule' });
    else if (tag === 'PRE') { const text = (el.textContent ?? '').replace(/^\n/, '').trimEnd(); if (text) blocks.push({ kind: 'code', text }); }
    else if (tag === 'BLOCKQUOTE') {
      const from = blocks.length;
      all(); flush();
      for (let i = from; i < blocks.length; i++) { const b = blocks[i]; if (b.kind === 'para') blocks[i] = { kind: 'quote', runs: b.runs }; }
    } else if (tag === 'UL' || tag === 'OL') {
      let start: number | undefined = Number(el.getAttribute('start')) || 1;
      for (const li of el.children) {
        if (li.tagName.toUpperCase() !== 'LI') { walk(li, depth); continue; }
        const from = blocks.length;
        li.childNodes.forEach((c) => walk(c, depth + 1));
        flush();
        const first = blocks.slice(from).find((b) => b.kind === 'para');
        if (first) blocks[blocks.indexOf(first)] = { kind: 'item', ordered: tag === 'OL', depth: Math.min(depth, 3), runs: (first as { runs: Run[] }).runs, start };
        start = undefined;
      }
    } else if (tag === 'TABLE') {
      const rows = [...el.querySelectorAll('tr')].filter((r) => r.closest('table') === el);
      const list = rows.map((r) => [...r.children].filter((c) => /^T[DH]$/i.test(c.tagName)).flatMap((c) => [cells(c), ...Array.from({ length: Math.min(20, Number(c.getAttribute('colspan')) || 1) - 1 }, () => [] as Run[])]));
      const wide = Math.max(0, ...list.map((r) => r.length));
      if (wide === 1 || el.querySelector('table')) rows.forEach((r) => [...r.children].forEach((c) => { c.childNodes.forEach((x) => walk(x, depth)); flush(); })); // tables used for layout
      else if (wide) blocks.push({ kind: 'table', head: !!rows[0]?.querySelector('th'), rows: list.map((r) => [...r, ...Array.from({ length: wide - r.length }, () => [] as Run[])]) });
    } else all();
    flush();
    align = before;
  };

  walk(page.body, 0);
  flush();
  return { title: page.title.trim() || title, blocks: blocks.map((b) => ('runs' in b ? { ...b, runs: tidy(b.runs) } : b)) };
}
