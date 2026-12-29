import type * as mupdf from 'mupdf';
import { type Report, serve } from '../lib/rpc.ts';
import { hasText, readPages, toDoc } from './content.ts';
import * as edit from './edit.ts';
import { openAny } from './open.ts';
import * as render from './render.ts';

let open: mupdf.Document | null = null;

const api = {
  ...edit,
  pictures: render.pictures,
  toPdf: render.toPdf,
  photosToPdf: render.photosToPdf,
  deck: render.deck,

  content: (bytes: Uint8Array, name: string, title: string, report: Report) => toDoc(readPages(openAny(bytes, name), report), title),
  sheets: (bytes: Uint8Array, report: Report) => render.sheets(readPages(openAny(bytes, 'file.pdf'), report, false)),
  hasText: (bytes: Uint8Array, name: string, _report: Report) => hasText(openAny(bytes, name)),

  /** A first look at a PDF as it arrives: whether it's locked, and whether any of it had to be mended. */
  check(bytes: Uint8Array, report: Report) {
    const lock = edit.lockState(bytes, report);
    if (lock === 'locked') return { lock, pages: 1, mended: false };
    const doc = openAny(bytes, 'file.pdf').asPDF()!;
    return { lock, pages: doc.countPages(), mended: doc.wasRepaired() };
  },

  /** Opens a file to look at. Only one is open at a time. */
  view(bytes: Uint8Array, name: string, _report: Report) {
    open?.destroy();
    const doc = (open = openAny(bytes, name));
    return Array.from({ length: doc.countPages() }, (_, i) => {
      const [x0, y0, x1, y1] = doc.loadPage(i).getBounds();
      return { width: x1 - x0, height: y1 - y0 };
    });
  },

  async look(page: number, width: number, _report: Report) {
    const p = open!.loadPage(page), [x0, , x1] = p.getBounds(), out = render.pixels(p, Math.min(width / (x1 - x0), render.zoom(p, 400)));
    p.destroy();
    return createImageBitmap(new ImageData(out.rgba, out.width, out.height));
  },

  pixels(bytes: Uint8Array, name: string, page: number, dpi: number, _report: Report) {
    const p = openAny(bytes, name).loadPage(page);
    return render.pixels(p, render.zoom(p, dpi));
  },

  pageCount: (bytes: Uint8Array, name: string, _report: Report) => openAny(bytes, name).countPages(),
};

export type PdfApi = typeof api;
serve(api);
