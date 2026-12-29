import type { Doc } from '../lib/doc.ts';
import { type Report, serve } from '../lib/rpc.ts';
import { toDocx } from './docx.ts';
import { toEpub } from './epub.ts';
import { toPptx } from './pptx.ts';
import { toHtml, toMarkdown, toText } from './text.ts';
import { toXlsx } from './xlsx.ts';
import { zip } from './zip.ts';
import type { Deck, Sheet } from '../pdf/render.ts';

const api = {
  docx: (doc: Doc, _report: Report) => toDocx(doc),
  epub: (doc: Doc, _report: Report) => toEpub(doc),
  html: (doc: Doc, _report: Report) => toHtml(doc),
  md: (doc: Doc, _report: Report) => toMarkdown(doc),
  txt: (doc: Doc, _report: Report) => toText(doc),
  xlsx: (sheets: Sheet[], _report: Report) => toXlsx(sheets),
  pptx: (deck: Deck, _report: Report) => toPptx(deck),
  zip: (files: Record<string, string | Uint8Array>, _report: Report) => zip(files),
};

export type WriteApi = typeof api;
serve(api);
