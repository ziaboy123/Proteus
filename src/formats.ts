export type Shape = 'page' | 'photo' | 'slides' | 'sheet' | 'book';
export type Format = 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'jpg' | 'png' | 'webp' | 'avif' | 'gif' | 'tiff' | 'bmp' | 'txt' | 'html' | 'epub' | 'md' | 'rtf' | 'odt' | 'ods' | 'odp' | 'csv';
export type Kind = 'pdf' | 'word' | 'sheet' | 'slides' | 'photo' | 'book' | 'text' | 'mixed';
export type Tool = 'smaller' | 'join' | 'split' | 'pages' | 'rotate' | 'crop' | 'sign' | 'form' | 'scan' | 'blackout' | 'lock' | 'unlock' | 'watermark' | 'numbers' | 'strip' | 'resize' | 'read' | 'place';

export const formats: Record<Format, { label: string; shape: Shape; mime: string }> = {
  pdf: { label: 'PDF', shape: 'page', mime: 'application/pdf' },
  docx: { label: 'Word', shape: 'page', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  pptx: { label: 'PowerPoint', shape: 'slides', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  xlsx: { label: 'Excel', shape: 'sheet', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  jpg: { label: 'JPG', shape: 'photo', mime: 'image/jpeg' },
  png: { label: 'PNG', shape: 'photo', mime: 'image/png' },
  webp: { label: 'WebP', shape: 'photo', mime: 'image/webp' },
  avif: { label: 'AVIF', shape: 'photo', mime: 'image/avif' },
  gif: { label: 'GIF', shape: 'photo', mime: 'image/gif' },
  tiff: { label: 'TIFF', shape: 'photo', mime: 'image/tiff' },
  bmp: { label: 'BMP', shape: 'photo', mime: 'image/bmp' },
  txt: { label: 'Plain text', shape: 'page', mime: 'text/plain' },
  html: { label: 'Web page', shape: 'slides', mime: 'text/html' },
  epub: { label: 'Ebook', shape: 'book', mime: 'application/epub+zip' },
  md: { label: 'Markdown', shape: 'page', mime: 'text/markdown' },
  rtf: { label: 'Rich text', shape: 'page', mime: 'application/rtf' },
  odt: { label: 'OpenDocument', shape: 'page', mime: 'application/vnd.oasis.opendocument.text' },
  ods: { label: 'OpenDocument', shape: 'sheet', mime: 'application/vnd.oasis.opendocument.spreadsheet' },
  odp: { label: 'OpenDocument', shape: 'slides', mime: 'application/vnd.oasis.opendocument.presentation' },
  csv: { label: 'CSV', shape: 'sheet', mime: 'text/csv' },
};

export const kinds: Record<Kind, { shape: Shape; opens: string[]; into: Format[]; tools: Tool[] }> = {
  pdf: {
    shape: 'page', opens: ['pdf'], into: ['docx', 'pptx', 'xlsx', 'jpg', 'png', 'webp', 'tiff', 'txt', 'html', 'epub', 'md'],
    tools: ['smaller', 'join', 'split', 'pages', 'rotate', 'crop', 'sign', 'form', 'scan', 'blackout', 'lock', 'unlock', 'watermark', 'numbers', 'strip'],
  },
  word: { shape: 'page', opens: ['docx', 'doc', 'odt', 'rtf'], into: ['pdf', 'docx', 'odt', 'rtf', 'txt', 'html', 'epub', 'md'], tools: ['join'] },
  sheet: { shape: 'sheet', opens: ['xlsx', 'xls', 'ods', 'csv'], into: ['pdf', 'xlsx', 'ods', 'csv', 'html'], tools: ['join'] },
  slides: { shape: 'slides', opens: ['pptx', 'ppt', 'odp'], into: ['pdf', 'pptx', 'odp', 'jpg', 'png'], tools: ['join'] },
  photo: {
    shape: 'photo', opens: ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'avif', 'gif', 'tif', 'tiff', 'bmp', 'svg'], into: ['pdf', 'jpg', 'png', 'webp', 'avif', 'gif', 'tiff', 'bmp'],
    tools: ['smaller', 'resize', 'crop', 'rotate', 'read', 'place', 'join'],
  },
  book: { shape: 'book', opens: ['epub', 'mobi', 'fb2', 'cbz'], into: ['pdf', 'epub', 'txt', 'html', 'jpg'], tools: ['join'] },
  text: { shape: 'page', opens: ['txt', 'md', 'markdown', 'html', 'htm'], into: ['pdf', 'docx', 'epub', 'html', 'md', 'txt'], tools: ['join'] },
  mixed: { shape: 'page', opens: [], into: ['pdf'], tools: ['join'] },
};

/** Tools that can run on a whole pile of files in one go. */
export const forMany = new Set<Tool>(['smaller', 'join', 'strip', 'resize', 'read', 'place', 'scan']);

export const toolName = (tool: Tool, kind: Kind, many = false): string => ({
  smaller: many ? 'Make them smaller' : 'Make it smaller',
  join: many ? 'Join them into one PDF' : 'Join it with other files',
  split: 'Split it up', pages: 'Move or delete pages', rotate: kind === 'photo' ? 'Rotate it' : 'Rotate pages', crop: kind === 'photo' ? 'Crop it' : 'Crop the edges',
  sign: 'Sign it', form: 'Fill in the form', scan: many ? 'Make scans searchable' : 'Make a scan searchable', blackout: 'Black out text', lock: 'Add a password', unlock: 'Remove a password',
  watermark: 'Add a watermark', numbers: 'Number the pages', strip: 'Strip hidden details', resize: many ? 'Resize them' : 'Resize it', read: 'Copy the text out', place: 'Remove the location',
})[tool];

export const accept = Object.values(kinds).flatMap((k) => k.opens.map((e) => `.${e}`)).join(',');

const begins = (b: Uint8Array, s: string, at = 0) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Goes by what's really in the file, so a photo that's been renamed still opens. */
export function recognise(name: string, b: Uint8Array): { kind: Kind; ext: string } | null {
  const said = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  let ext = said;
  if (begins(b.subarray(0, 1024), '%PDF') || String.fromCharCode(...b.subarray(0, 1024)).includes('%PDF-')) ext = 'pdf';
  else if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ext = 'jpg';
  else if (begins(b, '\x89PNG')) ext = 'png';
  else if (begins(b, 'GIF8')) ext = 'gif';
  else if (begins(b, 'RIFF') && begins(b, 'WEBP', 8)) ext = 'webp';
  else if (begins(b, 'II*\0') || begins(b, 'MM\0*')) ext = 'tiff';
  else if (begins(b, 'ftyp', 4)) { const brand = String.fromCharCode(...b.subarray(8, 12)); if (/^avi[fs]$/.test(brand)) ext = 'avif'; else if (/^(hei[cxmsf]|hev[cx]|mif1|msf1)$/.test(brand)) ext = said === 'avif' ? 'avif' : 'heic'; }
  else if (begins(b, '{\\rtf')) ext = 'rtf';
  else if (begins(b, 'BM') && said === 'bmp') ext = 'bmp';
  const kind = (Object.keys(kinds) as Kind[]).find((k) => kinds[k].opens.includes(ext));
  return kind ? { kind, ext } : null;
}
