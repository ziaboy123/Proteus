import { strFromU8, unzipSync } from 'fflate';
import { add, type Align, type Block, type Doc, type Run, tidy, trim } from '../lib/doc.ts';
import { picture } from './html.ts';

const parse = (b?: Uint8Array) => (b ? new DOMParser().parseFromString(strFromU8(b), 'text/xml') : null);
const tags = (root: Document | Element | null | undefined, name: string) => (root ? [...root.getElementsByTagNameNS('*', name)] : []);
const child = (el: Element | null | undefined, name: string) => [...(el?.children ?? [])].find((c) => c.localName === name);
const val = (el: Element | null | undefined, name = 'val') => [...(el?.attributes ?? [])].find((a) => a.localName === name)?.value;
const isOn = (el?: Element) => !!el && !['0', 'false', 'none'].includes(val(el) ?? '1');

export function fromDocx(bytes: Uint8Array, title: string): Doc {
  const files = unzipSync(bytes), main = parse(files['word/document.xml']);
  if (!main) throw new Error('This Word document is damaged.');
  const links = new Map(tags(parse(files['word/_rels/document.xml.rels']), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']));

  const levels = new Map<string, number>();
  for (const s of tags(parse(files['word/styles.xml']), 'style')) {
    const id = val(s, 'styleId')!, name = (val(child(s, 'name')) ?? '').toLowerCase(), outline = val(tags(s, 'outlineLvl')[0]);
    const level = name === 'title' ? 1 : Number(name.match(/^heading (\d)/)?.[1]) || (outline !== undefined && Number(outline) < 6 ? Number(outline) + 1 : 0);
    if (level) levels.set(id, Math.min(6, level));
  }

  const numbering = parse(files['word/numbering.xml']), shapes = new Map(tags(numbering, 'abstractNum').map((a) => [val(a, 'abstractNumId'), a]));
  const lists = new Map(tags(numbering, 'num').map((n) => [val(n, 'numId'), shapes.get(val(child(n, 'abstractNumId')))]));
  const isOrdered = (id: string, level: number) => { const l = tags(lists.get(id), 'lvl').find((x) => val(x, 'ilvl') === String(level)); return !!l && !['bullet', 'none'].includes(val(child(l, 'numFmt')) ?? 'bullet'); };

  const read = (p: Element, pictures: Block[]): Run[] => {
    const runs: Run[] = [];
    const go = (el: Element, href?: string) => {
      for (const c of el.children) {
        if (c.localName === 'hyperlink') go(c, links.get(val(c, 'id') ?? '') || undefined);
        else if (['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(c.localName)) go(c, href);
        else if (c.localName === 'r') {
          const look = child(c, 'rPr'), raise = val(child(look, 'vertAlign'));
          const style: Omit<Run, 'text'> = { bold: isOn(child(look, 'b')) || undefined, italic: isOn(child(look, 'i')) || undefined, strike: isOn(child(look, 'strike')) || undefined, raise: raise === 'superscript' ? 'sup' : raise === 'subscript' ? 'sub' : undefined, code: /courier|consol|menlo|mono/i.test(val(child(look, 'rFonts'), 'ascii') ?? '') || undefined, href };
          for (const t of c.children) {
            if (t.localName === 't') add(runs, { text: t.textContent ?? '', ...style });
            else if (t.localName === 'tab') add(runs, { text: ' ', ...style });
            else if (t.localName === 'noBreakHyphen') add(runs, { text: '-', ...style });
            else if (t.localName === 'br' && val(t, 'type') !== 'page') add(runs, { text: '\n', ...style });
            else if (t.localName === 'drawing' || t.localName === 'pict') {
              const id = val(tags(t, 'blip')[0], 'embed') ?? val(tags(t, 'imagedata')[0], 'id'), data = id ? files[`word/${links.get(id)?.replace(/^\/word\//, '')}`] : undefined;
              const size = tags(t, 'extent')[0], made = data && picture(data, val(tags(t, 'docPr')[0], 'descr') ?? '', size ? { width: Number(val(size, 'cx')) / 9525, height: Number(val(size, 'cy')) / 9525 } : undefined);
              if (made) pictures.push(made);
            }
          }
        }
      }
    };
    go(p);
    return tidy(runs);
  };

  const blocks: Block[] = [];
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      if (el.localName === 'sdt') { const inner = child(el, 'sdtContent'); if (inner) walk(inner); }
      else if (el.localName === 'tbl') {
        const rows = [...el.children].filter((c) => c.localName === 'tr').map((tr) => [...tr.children].filter((c) => c.localName === 'tc').flatMap((tc) => {
          const cell = tags(tc, 'p').flatMap((p, i): Run[] => [...(i ? [{ text: '\n' }] : []), ...read(p, [])]), span = Number(val(tags(tc, 'gridSpan')[0])) || 1;
          return [trim(cell), ...Array.from({ length: span - 1 }, () => [] as Run[])];
        }));
        const wide = Math.max(0, ...rows.map((r) => r.length));
        if (wide) blocks.push({ kind: 'table', head: rows.length > 1 && rows[0].every((c) => !c.length || c.every((r) => r.bold)), rows: rows.map((r) => [...r, ...Array.from({ length: wide - r.length }, () => [] as Run[])]) });
      } else if (el.localName === 'p') {
        const look = child(el, 'pPr'), pictures: Block[] = [], runs = trim(read(el, pictures)), style = val(child(look, 'pStyle')) ?? '', list = child(look, 'numPr');
        const set = val(child(look, 'jc')), align: Align | undefined = set === 'center' ? 'center' : set === 'right' || set === 'end' ? 'right' : undefined, level = levels.get(style);
        const id = val(child(list, 'numId')), depth = Number(val(child(list, 'ilvl')) ?? 0);
        if (runs.length) {
          if (level) blocks.push({ kind: 'heading', level, runs: runs.map((r) => ({ ...r, bold: undefined })), align });
          else if ((id && id !== '0') || /^List/i.test(style)) blocks.push({ kind: 'item', ordered: id ? isOrdered(id, depth) : /number/i.test(style), depth: Math.min(3, depth), runs });
          else blocks.push({ kind: 'para', runs, align });
        }
        blocks.push(...pictures);
      }
    }
  };
  walk(child(main.documentElement, 'body')!);
  return { title: tags(parse(files['docProps/core.xml']), 'title')[0]?.textContent?.trim() || title, blocks };
}
