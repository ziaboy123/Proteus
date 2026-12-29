import { strToU8, type Zippable, zipSync } from 'fflate';

const squashed = /\.(jpe?g|png|gif|webp|avif|zip|epub|docx|xlsx|pptx)$/i;

export function zip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const list: Zippable = {};
  // Files are listed in this order in the zip, which matters for ebooks: "mimetype" has to come first, unpacked.
  for (const [name, data] of Object.entries(files)) list[name] = [typeof data === 'string' ? strToU8(data) : data, { level: name === 'mimetype' || squashed.test(name) ? 0 : 6 }];
  return zipSync(list) as Uint8Array<ArrayBuffer>;
}

export const xml = (s: string | number) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
