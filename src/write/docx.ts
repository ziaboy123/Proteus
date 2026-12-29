import { AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat, Packer, PageBreak, Paragraph, type ParagraphChild, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import type { Align, Block, Doc, Run } from '../lib/doc.ts';
import { safeLink } from './text.ts';

const HEADS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const TEXT_WIDTH = 468; // points between the margins of an A4 page
const bullets = ['•', '◦', '▪', '•'];

const text = (r: Run, plainLink = false) => {
  const lines = r.text.split('\n');
  return lines.map((t, i) => new TextRun({
    text: t, break: i ? 1 : undefined, bold: r.bold, italics: r.italic, strike: r.strike, superScript: r.raise === 'sup', subScript: r.raise === 'sub',
    font: r.code ? 'Courier New' : r.font, size: r.size ? Math.round(r.size * 2) : undefined, color: r.color, style: plainLink ? 'Hyperlink' : undefined,
  }));
};

const children = (runs: Run[]): ParagraphChild[] => runs.flatMap((r): ParagraphChild[] => {
  const link = safeLink(r.href);
  return link && !link.startsWith('#') ? [new ExternalHyperlink({ link, children: text(r, true) })] : text(r);
});

const align = (a?: Align) => (a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : undefined);

export async function toDocx(doc: Doc): Promise<Uint8Array<ArrayBuffer>> {
  let list = 0, before: Block | undefined;
  const starts = new Map<number, number>([[0, 1]]);
  const made: (Paragraph | Table)[] = [];
  for (const b of doc.blocks) {
    if (b.kind === 'heading') made.push(new Paragraph({ heading: HEADS[b.level - 1] ?? HEADS[5], alignment: align(b.align), children: children(b.runs) }));
    else if (b.kind === 'para') made.push(new Paragraph({ alignment: align(b.align), spacing: { after: 140 }, children: children(b.runs) }));
    else if (b.kind === 'item') {
      if (b.ordered && !(before?.kind === 'item' && (before.ordered || before.depth > b.depth))) starts.set(++list, b.start ?? 1);
      made.push(new Paragraph({ children: children(b.runs), spacing: { after: 60 }, ...(b.ordered ? { numbering: { reference: `n${list}`, level: b.depth } } : { numbering: { reference: 'dots', level: b.depth } }) }));
    } else if (b.kind === 'quote') made.push(new Paragraph({ indent: { left: 500 }, border: { left: { style: BorderStyle.SINGLE, size: 12, space: 12, color: 'BBBBBB' } }, spacing: { after: 140 }, children: children(b.runs) }));
    else if (b.kind === 'code') made.push(new Paragraph({ spacing: { after: 140 }, shading: { fill: 'F4F4F4' }, children: text({ text: b.text, code: true, size: 9.5 }) }));
    else if (b.kind === 'break') made.push(new Paragraph({ children: [new PageBreak()] }));
    else if (b.kind === 'rule') made.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: 'AAAAAA' } }, children: [] }));
    else if (b.kind === 'image') {
      if (b.type === 'webp' || b.type === 'svg') continue; // Word can't show these, so they're turned into PNG before they get here
      const fit = Math.min(1, TEXT_WIDTH / b.width, 640 / b.height);
      made.push(new Paragraph({ spacing: { after: 140 }, children: [new ImageRun({ type: b.type, data: b.data, transformation: { width: Math.round(b.width * fit * 1.3333), height: Math.round(b.height * fit * 1.3333) } })] }));
    } else if (b.kind === 'table' && b.rows.length) {
      const columns = Math.max(...b.rows.map((r) => r.length)), size = b.rows.reduce((w, r) => r.map((c, i) => Math.max(w[i] ?? 4, Math.min(40, c.reduce((n, x) => n + x.text.length, 0)))), [] as number[]);
      const total = size.reduce((a, c) => a + c, 0) || 1, widths = Array.from({ length: columns }, (_, i) => Math.round(((size[i] ?? 4) / total) * TEXT_WIDTH * 20));
      made.push(new Table({
        width: { size: TEXT_WIDTH * 20, type: WidthType.DXA }, columnWidths: widths,
        rows: b.rows.map((row, y) => new TableRow({ tableHeader: b.head && !y, children: widths.map((w, x) => new TableCell({ width: { size: w, type: WidthType.DXA }, margins: { top: 50, bottom: 50, left: 90, right: 90 }, children: [new Paragraph({ children: children((row[x] ?? []).map((r) => (b.head && !y ? { ...r, bold: true } : r))) })] })) })),
      }), new Paragraph({ children: [] }));
    }
    before = b;
  }
  const levels = (make: (i: number) => object) => [0, 1, 2, 3].map((i) => ({ level: i, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500 * (i + 1), hanging: 300 } } }, ...make(i) })) as any;
  const file = new Document({
    title: doc.title,
    creator: '', lastModifiedBy: '', description: '',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } }, ...Object.fromEntries([36, 29, 25, 22, 22, 22].map((size, i) => [`heading${i + 1}`, { run: { size, bold: true, color: '000000' }, paragraph: { spacing: { before: 280, after: 110 }, keepNext: true } }])) } },
    numbering: { config: [{ reference: 'dots', levels: levels((i) => ({ format: LevelFormat.BULLET, text: bullets[i] })) }, ...[...starts].map(([n, start]) => ({ reference: `n${n}`, levels: levels((i) => ({ format: LevelFormat.DECIMAL, text: `%${i + 1}.`, start: i ? 1 : start })) }))] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1273, bottom: 1273, left: 1273, right: 1273 } } }, children: made.length ? made : [new Paragraph({ children: [] })] }],
  });
  return new Uint8Array(await (await Packer.toBlob(file)).arrayBuffer());
}
