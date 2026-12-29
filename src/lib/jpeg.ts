// JPEG files are a list of labelled parts, so hidden details can be cut out
// without touching the picture itself.

type Part = { mark: number; from: number; to: number };

function parts(b: Uint8Array): Part[] {
  const out: Part[] = [];
  if (b[0] !== 0xff || b[1] !== 0xd8) return out;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const mark = b[at + 1];
    if (mark === 0xff) { at++; continue; }
    if (mark === 0xda || mark === 0xd9) break;
    const to = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    out.push({ mark, from: at, to });
    at = to;
  }
  return out;
}

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const isExif = (b: Uint8Array, p: Part) => p.mark === 0xe1 && text(b, p.from + 4, 4) === 'Exif';

export type Exif = { turn: number; gps: boolean; camera?: string; taken?: string };

/** Reads the few details worth telling someone about. `tiff` is the start of the EXIF block's own data. */
export function readExif(b: Uint8Array, tiff: number): Exif {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), little = b[tiff] === 0x49;
  const out: Exif = { turn: 1, gps: false };
  const words = (at: number, n: number) => text(b, n > 4 ? tiff + v.getUint32(at + 8, little) : at + 8, n).replace(/\0.*$/s, '').trim();
  const read = (at: number) => {
    if (at + 2 > b.length) return;
    for (let i = 0, n = v.getUint16(at, little); i < n; i++) {
      const e = at + 2 + i * 12, tag = v.getUint16(e, little), count = v.getUint32(e + 4, little);
      if (tag === 0x0112) out.turn = v.getUint16(e + 8, little) || 1;
      else if (tag === 0x8825) out.gps = v.getUint16(tiff + v.getUint32(e + 8, little), little) > 1;
      else if (tag === 0x0110) out.camera = words(e, count) || undefined;
      else if (tag === 0x9003) out.taken = words(e, count) || undefined;
      else if (tag === 0x8769) read(tiff + v.getUint32(e + 8, little));
    }
  };
  try { read(tiff + v.getUint32(tiff + 4, little)); } catch { /* damaged details are treated as none */ }
  return out;
}

export function jpegExif(b: Uint8Array): Exif | null {
  const p = parts(b).find((x) => isExif(b, x));
  return p ? readExif(b, p.from + 10) : null;
}

/** Takes out location, camera, date, editing history and comments. Keeps the colours, and which way up it goes. */
export function cleanJpeg(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const all = parts(b), turn = jpegExif(b)?.turn ?? 1;
  const drop = all.filter((p) => p.mark === 0xfe || (p.mark >= 0xe1 && p.mark <= 0xef && p.mark !== 0xe2 && p.mark !== 0xee));
  const icc = all.filter((p) => p.mark === 0xe2 && text(b, p.from + 4, 11) !== 'ICC_PROFILE');
  const cuts = [...drop, ...icc].sort((x, y) => x.from - y.from);
  const pieces: Uint8Array[] = [b.subarray(0, 2)];
  if (turn > 1) pieces.push(new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]));
  let at = 2;
  for (const c of cuts) { pieces.push(b.subarray(at, c.from)); at = c.to; }
  pieces.push(b.subarray(at));
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let to = 0;
  for (const p of pieces) { out.set(p, to); to += p.length; }
  return out;
}
