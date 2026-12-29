import { type Report, serve } from '../lib/rpc.ts';
import { clean, findDetails, type Pixels, seeThrough, toBmp, toGif, toSmallPng, toTiff } from './files.ts';

export type PhotoType = 'jpg' | 'png' | 'webp' | 'avif' | 'gif' | 'tiff' | 'bmp';
export type Change = { quality?: number; longest?: number; width?: number; height?: number; area?: { x: number; y: number; w: number; h: number }; turn?: number; flip?: boolean; few?: boolean };

const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', tiff: 'image/tiff', bmp: 'image/bmp' };
const MOST = 40e6; // dots. Bigger than this and phones run out of memory

async function open(bytes: Uint8Array, ext: string): Promise<ImageBitmap[]> {
  if (/^tiff?$/.test(ext)) {
    const UTIF = await import('utif2'), buffer = new Uint8Array(bytes).buffer, pages = UTIF.decode(buffer);
    return Promise.all(pages.filter((p) => p.t256 || p.width !== undefined).map((p) => {
      UTIF.decodeImage(buffer, p);
      return createImageBitmap(new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(p)), p.width, p.height));
    }));
  }
  const blob = new Blob([new Uint8Array(bytes)], { type: ext === 'heic' || ext === 'heif' ? 'image/heic' : '' });
  try {
    return [await createImageBitmap(blob, { imageOrientation: 'from-image' })];
  } catch (err) {
    if (!/^hei[cf]$/.test(ext)) throw err;
    const { heicTo } = await import('heic-to/csp');
    return [await heicTo({ blob, type: 'bitmap' })];
  }
}

function paint(from: ImageBitmap, how: Change, white: boolean): OffscreenCanvas {
  const { x, y, w, h } = how.area ?? { x: 0, y: 0, w: 1, h: 1 }, turned = ((how.turn ?? 0) / 90) % 2 !== 0;
  const cutW = Math.max(1, Math.round(from.width * w)), cutH = Math.max(1, Math.round(from.height * h));
  let W = turned ? cutH : cutW, H = turned ? cutW : cutH;
  if (how.width && how.height) [W, H] = [how.width, how.height];
  const fit = Math.min(1, (how.longest ?? Infinity) / Math.max(W, H), Math.sqrt(MOST / (W * H)));
  W = Math.max(1, Math.round(W * fit)); H = Math.max(1, Math.round(H * fit));
  const canvas = new OffscreenCanvas(W, H), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  if (white) { pen.fillStyle = '#fff'; pen.fillRect(0, 0, W, H); }
  pen.imageSmoothingQuality = 'high';
  pen.translate(W / 2, H / 2);
  pen.rotate(((how.turn ?? 0) * Math.PI) / 180);
  if (how.flip) pen.scale(-1, 1);
  const [dw, dh] = turned ? [H, W] : [W, H];
  pen.drawImage(from, from.width * x, from.height * y, cutW, cutH, -dw / 2, -dh / 2, dw, dh);
  return canvas;
}

const grab = (c: OffscreenCanvas): Pixels => ({ width: c.width, height: c.height, rgba: c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data as Uint8ClampedArray<ArrayBuffer> });

async function native(canvas: OffscreenCanvas, type: string, quality?: number) {
  const blob = await canvas.convertToBlob({ type, quality });
  return blob.type === type ? new Uint8Array(await blob.arrayBuffer()) : null;
}

async function write(canvas: OffscreenCanvas, to: PhotoType, how: Change): Promise<Uint8Array<ArrayBuffer>> {
  const quality = how.quality ?? 0.9;
  if (to === 'png') return how.few ? toSmallPng(grab(canvas)) : (await native(canvas, mime.png))!;
  if (to === 'jpg') return (await native(canvas, mime.jpg, quality))!;
  if (to === 'bmp') return toBmp(grab(canvas));
  if (to === 'gif') return toGif(grab(canvas));
  if (to === 'tiff') return toTiff([grab(canvas)]);
  const p = grab(canvas), data = new ImageData(p.rgba, p.width, p.height);
  if (to === 'webp') {
    const done = await native(canvas, mime.webp, quality);
    if (done) return done;
    const { default: encode } = await import('@jsquash/webp/encode.js');
    return new Uint8Array(await encode(data, { quality: quality * 100 }));
  }
  const { default: encode } = await import('@jsquash/avif/encode.js');
  return new Uint8Array(await encode(data, { quality: Math.round(quality * 100 * 0.72), speed: 8 }));
}

const api = {
  async change(bytes: Uint8Array, ext: string, to: PhotoType, how: Change, _report: Report) {
    const pages = await open(bytes, ext), out: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] = [];
    for (const page of pages) {
      const canvas = paint(page, how, to === 'jpg');
      out.push({ data: await write(canvas, to, how), width: canvas.width, height: canvas.height });
      page.close();
    }
    return out;
  },

  /** A look at the picture, its real size, and anything hidden in it. */
  async look(bytes: Uint8Array, ext: string, longest: number, _report: Report) {
    const [page] = await open(bytes, ext), canvas = paint(page, { longest }, false);
    return { picture: canvas.transferToImageBitmap(), width: page.width, height: page.height, clear: seeThrough(grab(paint(page, { longest: 200 }, false))), details: findDetails(bytes) };
  },

  clean: (bytes: Uint8Array, _report: Report) => clean(bytes),

  async encode(pages: Pixels[], to: PhotoType, _report: Report) {
    if (to === 'tiff') return toTiff(pages);
    const { width, height, rgba } = pages[0], canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
    return write(canvas, to, { quality: 0.86 });
  },
};

export type PhotoApi = typeof api;
serve(api);
