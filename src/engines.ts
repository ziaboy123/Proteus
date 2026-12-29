import type { PhotoApi } from './images/worker.ts';
import { Remote } from './lib/rpc.ts';
import type { PdfApi } from './pdf/worker.ts';
import type { WriteApi } from './write/worker.ts';

export const pdf = new Remote<PdfApi>(() => new Worker(new URL('./pdf/worker.ts', import.meta.url), { type: 'module', name: 'pdf' }));
export const photo = new Remote<PhotoApi>(() => new Worker(new URL('./images/worker.ts', import.meta.url), { type: 'module', name: 'photo' }));
export const writer = new Remote<WriteApi>(() => new Worker(new URL('./write/worker.ts', import.meta.url), { type: 'module', name: 'writer' }));

/** Lets go of every file. Closing a worker frees all the memory it was using. */
export function forget() {
  pdf.stop();
  photo.stop();
  writer.stop();
}
