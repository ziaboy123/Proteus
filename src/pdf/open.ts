import * as mupdf from 'mupdf';

export const RGB = mupdf.ColorSpace.DeviceRGB;
export const GRAY = mupdf.ColorSpace.DeviceGray;

/** Sent back when a PDF needs its password before anything can be done with it. */
export const LOCKED = 'LOCKED';

export function openAny(bytes: Uint8Array, name: string): mupdf.Document {
  const doc = mupdf.Document.openDocument(bytes, name);
  if (doc.needsPassword()) throw new Error(LOCKED);
  return doc;
}

export function openPdf(bytes: Uint8Array): mupdf.PDFDocument {
  const doc = openAny(bytes, 'file.pdf').asPDF();
  if (!doc) throw new Error('This is not a PDF.');
  return doc;
}

export function save(doc: mupdf.PDFDocument, options: Record<string, string> = {}): Uint8Array<ArrayBuffer> {
  return copy(doc.saveToBuffer({ garbage: 'deduplicate', compress: 'yes', objstms: 'yes', ...options }).asUint8Array());
}

/** The engine's memory moves about, so anything leaving it has to be copied out first. */
export const copy = (bytes: Uint8Array) => new Uint8Array(bytes) as Uint8Array<ArrayBuffer>;
