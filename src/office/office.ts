// LibreOffice, running inside the page. It's a big download, so it's only fetched when a file needs it.
import type { WorkerBrowserConverter } from '@matbee/libreoffice-converter/browser';
import type { Report } from '../lib/rpc.ts';

export type OfficeTarget = 'pdf' | 'docx' | 'odt' | 'rtf' | 'txt' | 'xlsx' | 'ods' | 'csv' | 'html' | 'pptx' | 'odp';

const base = `${import.meta.env.BASE_URL}${__ENGINES__.office}`;
const parts = Object.entries(__ENGINES__.officeSizes);
const total = parts.reduce((n, [, size]) => n + size, 0);

/** Phones don't give a web page enough memory for this, and the page would just crash. */
export const canRun = () => {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return false;
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  return !apple && !(memory && memory < 4);
};

let ready: Promise<WorkerBrowserConverter> | undefined;

/** Downloads the two big files first, so there's a real percentage to show. The browser keeps them for next time. */
async function fetchParts(report: Report) {
  let done = 0;
  await Promise.all(parts.map(async ([name]) => {
    const res = await fetch(base + name);
    if (!res.ok || !res.body) throw new Error('OFFICE_DOWNLOAD');
    for (const reader = res.body.getReader(); ; ) {
      const { done: end, value } = await reader.read();
      if (end) break;
      done += value.length;
      report('Fetching the Office converter. This only happens once', Math.min(0.99, done / total));
    }
  }));
}

async function start(report: Report) {
  const { WorkerBrowserConverter } = await import('@matbee/libreoffice-converter/browser');
  await fetchParts(report);
  report('Starting the Office converter');
  const office = new WorkerBrowserConverter({
    sofficeJs: `${base}soffice.js`, sofficeWasm: `${base}soffice.wasm.bin`, sofficeData: `${base}soffice.data.bin`, sofficeWorkerJs: `${base}soffice.worker.js`,
    browserWorkerJs: `${base}browser.worker.global.js`,
  });
  await office.initialize();
  return office;
}

export async function office(bytes: Uint8Array, name: string, to: OfficeTarget, report: Report, filterOptions?: string): Promise<Uint8Array<ArrayBuffer>> {
  ready ??= start(report);
  let engine: WorkerBrowserConverter;
  try { engine = await ready; } catch (err) { ready = undefined; throw err; }
  report('Changing shape');
  // The name only matters for its ending, so the real one never goes further than it needs to.
  const out = await engine.convert(new Uint8Array(bytes), { outputFormat: to, filterOptions }, `file.${name.split('.').pop()!.toLowerCase()}`);
  return new Uint8Array(out.data);
}

/** Switched off outright. Asking it to close waits for the file it's on, and then it crashes on the way out. */
export function stopOffice() {
  const old = ready;
  ready = undefined;
  old?.then((engine) => (engine as unknown as { worker: Worker | null }).worker?.terminate(), () => { /* it never started */ });
}
