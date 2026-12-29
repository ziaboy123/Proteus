// One simple description of a document. Every reader turns a file into this,
// and every writer turns this into a file, so each format only has to be done once.

export type Align = 'center' | 'right';
export type Run = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  raise?: 'sup' | 'sub';
  href?: string;
  size?: number; // points
  font?: string;
  color?: string; // rrggbb
};
export type Picture = { kind: 'image'; data: Uint8Array; type: 'png' | 'jpg' | 'gif' | 'bmp' | 'webp' | 'svg'; width: number; height: number; alt?: string };
export type Block =
  | { kind: 'heading'; level: number; runs: Run[]; align?: Align }
  | { kind: 'para'; runs: Run[]; align?: Align }
  | { kind: 'item'; ordered: boolean; depth: number; runs: Run[]; start?: number }
  | { kind: 'quote'; runs: Run[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; rows: Run[][][]; head?: boolean }
  | Picture
  | { kind: 'rule' }
  | { kind: 'break' };
export type Doc = { title: string; blocks: Block[] };

export const plain = (runs: Run[]) => runs.map((r) => r.text).join('');

const same = (a: Run, b: Run) =>
  a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.strike === b.strike && a.raise === b.raise &&
  a.href === b.href && a.size === b.size && a.font === b.font && a.color === b.color;

/** Adds a run, joining it to the one before when they look the same. */
export function add(runs: Run[], run: Run) {
  const last = runs[runs.length - 1];
  if (last && same(last, run)) last.text += run.text;
  else runs.push(run);
}

/** Joins neighbouring runs that look the same, and drops empty ones. */
export function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && same(last, run)) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

export function trim(runs: Run[]): Run[] {
  const out = tidy(runs);
  if (out.length) out[0].text = out[0].text.trimStart();
  if (out.length) out[out.length - 1].text = out[out.length - 1].text.trimEnd();
  return out.filter((r) => r.text);
}
