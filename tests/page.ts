// Lets the tests drive the real conversions, in a real browser.
import { convert, explain, type Options, run, toItem } from '../src/convert.ts';
import type { Format } from '../src/formats.ts';

type Given = { name: string; url: string };
const base64 = async (b: Blob) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.readAsDataURL(b); });

Object.assign(window, {
  async go(files: Given[], action: { to: Format } | Options) {
    const items = await Promise.all(files.map(async (f) => (await toItem(f.name, await (await fetch(f.url)).blob()))!));
    const start = performance.now(), steps = new Set<string>(), report = (t: string) => void steps.add(t.replace(/\d+/g, '#'));
    try {
      const made = 'to' in action ? await convert(items, action.to, 'eng', report) : await run(items, action, report);
      return { name: made.name, notes: made.notes, text: made.text, pieces: made.pieces, size: made.blob.size, ms: Math.round(performance.now() - start), data: await base64(made.blob), steps: [...steps] };
    } catch (err) {
      return { failed: explain(err, items), why: String((err as Error)?.message ?? err).slice(0, 300) };
    }
  },
  ready: true,
});
