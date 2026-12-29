// Picture files the browser can't write by itself, and the details hidden inside the ones it can.
import { zlibSync } from 'fflate';
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { cleanJpeg, type Exif, jpegExif, readExif } from '../lib/jpeg.ts';

export type Pixels = { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };
type Bytes = Uint8Array<ArrayBuffer>;

export const seeThrough = ({ rgba }: Pixels) => {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) return true;
  return false;
};

export function toBmp({ width, height, rgba }: Pixels): Bytes {
  const row = Math.ceil((width * 3) / 4) * 4, out = new Uint8Array(54 + row * height), v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true);
  v.setInt32(18, width, true); v.setInt32(22, height, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true);
  v.setUint32(34, row * height, true); v.setInt32(38, 3780, true); v.setInt32(42, 3780, true);
  for (let y = 0; y < height; y++) for (let x = 0, i = y * width * 4, o = 54 + (height - 1 - y) * row; x < width; x++, i += 4) {
    const a = rgba[i + 3] / 255, w = 255 * (1 - a);
    out[o++] = rgba[i + 2] * a + w; out[o++] = rgba[i + 1] * a + w; out[o++] = rgba[i] * a + w;
  }
  return out;
}

export function toTiff(pages: Pixels[], dpi = 150): Bytes {
  const parts: Uint8Array[] = [], entry = (v: DataView, at: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(at, tag, true); v.setUint16(at + 2, type, true); v.setUint32(at + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(at + 8, value, true); else v.setUint32(at + 8, value, true);
  };
  const head = new Uint8Array(8);
  head.set([0x49, 0x49, 42, 0]);
  parts.push(head);
  let at = 8, link: [DataView, number] = [new DataView(head.buffer), 4];
  for (const p of pages) {
    const n = seeThrough(p) ? 4 : 3, row = p.width * n, raw = new Uint8Array(row * p.height);
    for (let y = 0, i = 0, o = 0; y < p.height; y++) {
      for (let x = 0; x < p.width; x++, i += 4) for (let c = 0; c < n; c++) raw[o++] = p.rgba[i + c];
      // Storing the difference from the pixel before packs photos much smaller.
      for (let x = o - 1; x >= o - row + n; x--) raw[x] = raw[x] - raw[x - n];
    }
    const data = zlibSync(raw, { level: 6 }), pad = data.length % 2, tags = n === 4 ? 15 : 14;
    const table = new Uint8Array(2 + tags * 12 + 4 + 8 + 16), v = new DataView(table.buffer), start = at + data.length + pad, more = start + 2 + tags * 12 + 4;
    link[0].setUint32(link[1], start, true);
    v.setUint16(0, tags, true);
    [[256, 4, 1, p.width], [257, 4, 1, p.height], [258, 3, n, more], [259, 3, 1, 8], [262, 3, 1, 2], [273, 4, 1, at], [277, 3, 1, n], [278, 4, 1, p.height], [279, 4, 1, data.length], [282, 5, 1, more + 8], [283, 5, 1, more + 16], [284, 3, 1, 1], [296, 3, 1, 2], [317, 3, 1, 2], ...(n === 4 ? [[338, 3, 1, 2]] : [])]
      .forEach(([tag, type, count, value], i) => entry(v, 2 + i * 12, tag, type, count, value));
    for (let c = 0; c < n; c++) v.setUint16(2 + tags * 12 + 4 + c * 2, 8, true);
    for (const o of [8, 16]) { v.setUint32(2 + tags * 12 + 4 + o, dpi, true); v.setUint32(2 + tags * 12 + 8 + o, 1, true); }
    parts.push(data, new Uint8Array(pad), table);
    link = [v, 2 + tags * 12];
    at = start + table.length;
  }
  return glue(parts);
}

export function toGif(p: Pixels): Bytes {
  const clear = seeThrough(p), format = clear ? 'rgba4444' : 'rgb565', colours = quantize(p.rgba, 256, { format, oneBitAlpha: clear });
  const gif = GIFEncoder(), hole = colours.findIndex((c: number[]) => c[3] === 0);
  gif.writeFrame(applyPalette(p.rgba, colours, format), p.width, p.height, { palette: colours, transparent: hole >= 0, transparentIndex: Math.max(0, hole) });
  gif.finish();
  return new Uint8Array(gif.bytes());
}

let table: Uint32Array | undefined;
function crc(b: Uint8Array) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  let c = 0xffffffff;
  for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A PNG with 256 colours, which is usually a third of the size and hard to tell apart. */
export function toSmallPng(p: Pixels): Bytes {
  const clear = seeThrough(p), format = clear ? 'rgba4444' : 'rgb565', colours: number[][] = quantize(p.rgba, 256, { format }), index = applyPalette(p.rgba, colours, format);
  const rows = new Uint8Array((p.width + 1) * p.height);
  for (let y = 0; y < p.height; y++) rows.set(index.subarray(y * p.width, (y + 1) * p.width), y * (p.width + 1) + 1);
  const chunk = (name: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    out.set([...name].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, p.width); v.setUint32(4, p.height); head.set([8, 3], 8);
  return glue([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', Uint8Array.from(colours.flatMap((c) => c.slice(0, 3)))),
    ...(clear ? [chunk('tRNS', Uint8Array.from(colours.map((c) => c[3])))] : []), chunk('IDAT', zlibSync(rows, { level: 9 })), chunk('IEND', new Uint8Array()),
  ]);
}

export function glue(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ---- Hidden details ----

const word = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const isTiff = (b: Uint8Array, at: number) => (b[at] === 0x4d && b[at + 1] === 0x4d && b[at + 3] === 42) || (b[at] === 0x49 && b[at + 1] === 0x49 && b[at + 2] === 42);

/** Looks for camera, date and place, whichever way the file stores them. */
export function findDetails(b: Uint8Array): Exif | null {
  if (b[0] === 0xff && b[1] === 0xd8) return jpegExif(b);
  const end = Math.min(b.length - 16, 4e6);
  for (let i = 0; i < end; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && !b[i + 4] && !b[i + 5] && isTiff(b, i + 6)) return readExif(b, i + 6); // Exif00
    if ((word(b, i) === 'eXIf' && isTiff(b, i + 4)) || (word(b, i) === 'EXIF' && isTiff(b, i + 8))) return readExif(b, i + (word(b, i) === 'eXIf' ? 4 : 8));
  }
  return null;
}

/** Cuts hidden details out of the file as it is. Gives back null when the picture has to be saved afresh instead. */
export function clean(b: Uint8Array): Bytes | null {
  if (b[0] === 0xff && b[1] === 0xd8) return cleanJpeg(b);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (word(b, 0) === '\x89PNG') {
    const keep: Uint8Array[] = [b.subarray(0, 8)];
    for (let at = 8; at + 12 <= b.length; ) {
      const size = 12 + v.getUint32(at);
      if (!['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'].includes(word(b, at + 4))) keep.push(b.subarray(at, at + size));
      at += size;
    }
    return glue(keep);
  }
  if (word(b, 0) === 'RIFF' && word(b, 8) === 'WEBP') {
    const keep: Uint8Array[] = [];
    for (let at = 12; at + 8 <= b.length; ) {
      const size = 8 + v.getUint32(at + 4, true), step = size + (size % 2), name = word(b, at);
      if (name !== 'EXIF' && name !== 'XMP ') {
        const part = b.slice(at, at + step);
        if (name === 'VP8X') part[8] &= ~0b1100; // these two flags say the parts we just dropped are there
        keep.push(part);
      }
      at += step;
    }
    const body = glue(keep), head = new Uint8Array(12);
    head.set(b.subarray(0, 12));
    new DataView(head.buffer).setUint32(4, body.length + 4, true);
    return glue([head, body]);
  }
  return null;
}

/** Works out what a picture is, and how big, from its first few bytes. */
export function measure(b: Uint8Array): { type: 'png' | 'jpg' | 'gif' | 'bmp' | 'webp' | 'svg'; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (word(b, 0) === '\x89PNG') return { type: 'png', width: v.getUint32(16), height: v.getUint32(20) };
    if (word(b, 0) === 'GIF8') return { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (b[0] === 0x42 && b[1] === 0x4d) return { type: 'bmp', width: v.getInt32(18, true), height: Math.abs(v.getInt32(22, true)) };
    if (word(b, 0) === 'RIFF' && word(b, 8) === 'WEBP') {
      const name = word(b, 12);
      if (name === 'VP8X') return { type: 'webp', width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(26, true) >> 8) };
      if (name === 'VP8L') { const n = v.getUint32(21, true); return { type: 'webp', width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) }; }
      return { type: 'webp', width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    }
    if (b[0] === 0xff && b[1] === 0xd8) for (let at = 2; at < b.length; ) {
      if (b[at] !== 0xff) return null;
      const mark = b[at + 1];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { type: 'jpg', height: v.getUint16(at + 5), width: v.getUint16(at + 7) };
      at += 2 + v.getUint16(at + 2);
    }
    if (/^\s*(<\?xml[\s\S]{0,400})?<svg/.test(new TextDecoder().decode(b.subarray(0, 600)))) return { type: 'svg', width: 400, height: 300 };
  } catch { /* cut short or damaged */ }
  return null;
}
