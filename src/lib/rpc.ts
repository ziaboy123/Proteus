// Calls functions inside a worker as if they were local ones.
// Every function in a worker takes a `report` callback last, for progress.

export type Report = (text: string, done?: number) => void;

type Call = { id: number; fn: string; args: unknown[] };
type Reply = { id: number; out?: unknown; error?: string; broken?: boolean; report?: [string, number?] };
type Api = Record<string, (...args: any[]) => unknown>;
type Args<F> = F extends (...args: [...infer A, Report]) => unknown ? A : never;

/** Finds the memory that can be handed over instead of copied. */
function handover(value: unknown, found = new Set<Transferable>()): Set<Transferable> {
  if (value instanceof Uint8Array) {
    if (value.buffer instanceof ArrayBuffer) found.add(value.buffer);
  } else if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) found.add(value);
  else if (Array.isArray(value)) value.forEach((v) => handover(v, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => handover(v, found));
  return found;
}

export function serve(api: Api) {
  self.onmessage = async ({ data }: MessageEvent<Call>) => {
    const { id, fn, args } = data;
    const send = (reply: Omit<Reply, 'id'>, transfer: Transferable[] = []) => self.postMessage({ id, ...reply }, { transfer });
    try {
      const out = await api[fn](...args, ((text, done) => send({ report: [text, done] })) satisfies Report);
      send({ out }, [...handover(out)]);
    } catch (err) {
      // An engine that crashes or runs out of memory can't be trusted with the next file, so it gets replaced.
      const error = err instanceof Error ? err.message : String(err), broken = err instanceof WebAssembly.RuntimeError || err instanceof RangeError || /out of memory|malloc|Aborted/i.test(error);
      send({ error: broken && !/memory/i.test(error) ? `${error} (memory)` : error, broken });
    }
  };
  // Messages sent while an engine is still loading get lost, so nothing is sent until this arrives.
  self.postMessage({ id: 0 } satisfies Reply);
}

export class Remote<T extends Api> {
  #make: () => Worker;
  #worker?: Worker;
  #ready = false;
  #queue: Call[] = [];
  #next = 1;
  #waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; report?: Report }>();

  constructor(make: () => Worker) {
    this.#make = make;
  }

  call<K extends keyof T & string>(fn: K, args: Args<T[K]>, report?: Report): Promise<Awaited<ReturnType<T[K]>>> {
    if (!this.#worker) {
      this.#worker = this.#make();
      this.#worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.id === 0) {
          this.#ready = true;
          for (const call of this.#queue.splice(0)) this.#worker!.postMessage(call);
          return;
        }
        const job = this.#waiting.get(data.id);
        if (!job) return;
        if (data.report) return job.report?.(...data.report);
        this.#waiting.delete(data.id);
        if (data.error !== undefined) job.no(new Error(data.error));
        else job.ok(data.out);
        if (data.broken) this.stop();
      };
      this.#worker.onerror = (e) => this.stop(this.#ready ? e.message || 'It crashed (memory)' : 'NOT_LOADED');
    }
    const id = this.#next++;
    return new Promise((ok, no) => {
      this.#waiting.set(id, { ok, no, report });
      if (this.#ready) this.#worker!.postMessage({ id, fn, args } satisfies Call);
      else this.#queue.push({ id, fn, args });
    });
  }

  /** Ends the worker, which also frees every file it was holding. */
  stop(why = 'Stopped') {
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#ready = false;
    this.#queue = [];
    for (const job of this.#waiting.values()) job.no(new Error(why));
    this.#waiting.clear();
  }
}
