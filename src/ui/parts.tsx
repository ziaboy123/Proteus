// The pieces that more than one panel uses.
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { explain, type Item, read } from '../convert.ts';
import { pdf } from '../engines.ts';
import type { Area } from '../pdf/edit.ts';

export type Size = { width: number; height: number };

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, string?][]; onChange: (v: T) => void }) {
  const group = useId(), big = options.some((o) => o[2]);
  return (
    <fieldset className={big ? 'choice big' : 'choice'}>
      <legend>{label}</legend>
      <div>
        {options.map(([v, name, about]) => (
          <label key={v}>
            <input type="radio" name={group} checked={v === value} onChange={() => onChange(v)} />
            <span><b>{name}</b>{about && <small>{about}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const Tick = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => (
  <label className="tick"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
);

export function Field({ label, hint, wrong, children }: { label: string; hint?: string; wrong?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {wrong ? <p className="wrong" role="alert">{wrong}</p> : hint && <p>{hint}</p>}
    </div>
  );
}

/** Opens a PDF so its pages can be drawn. Changing `remake` draws a changed copy instead, for a live preview. */
export function usePages(item: Item, remake?: (bytes: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>, when = '') {
  const [pages, setPages] = useState<Size[] | null>(null), [why, setWhy] = useState(''), [version, setVersion] = useState(0);
  useEffect(() => {
    let on = true;
    const timer = setTimeout(async () => {
      try {
        const bytes = await read(item), sizes = await pdf.call('view', [remake ? await remake(bytes) : bytes, 'file.pdf']);
        if (on) { setPages(sizes); setVersion((v) => v + 1); setWhy(''); }
      } catch (err) { if (on) setWhy(explain(err, [item])); }
    }, when ? 220 : 0);
    return () => { on = false; clearTimeout(timer); };
  }, [item, when]);
  return { pages, why, version };
}

/** One page, drawn when it's about to scroll into view. */
export function Page({ at, size, width, version, children, className = '', label, ...rest }: { at: number; size: Size; width: number; version: number; label?: string } & React.HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null), paper = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true;
    const eye = new IntersectionObserver(async ([seen]) => {
      if (!seen.isIntersecting) return;
      eye.disconnect();
      try {
        const picture = await pdf.call('look', [at, Math.round(width * Math.min(devicePixelRatio || 1, 2))]);
        if (!on || !paper.current) return picture.close();
        paper.current.width = picture.width;
        paper.current.height = picture.height;
        paper.current.getContext('2d')!.drawImage(picture, 0, 0);
        picture.close();
      } catch { /* the panel has already said what’s wrong */ }
    }, { rootMargin: '300px' });
    eye.observe(box.current!);
    return () => { on = false; eye.disconnect(); };
  }, [at, width, version]);
  return (
    <div ref={box} className={`paper ${className}`} style={{ aspectRatio: `${size.width} / ${size.height}` }} {...rest}>
      <canvas ref={paper} role="img" aria-label={label ?? `Page ${at + 1}`} />
      {children}
    </div>
  );
}

export function Turner({ at, count, onChange }: { at: number; count: number; onChange: (n: number) => void }) {
  if (count < 2) return null;
  return (
    <div className="turner">
      <button type="button" className="small" disabled={at === 0} onClick={() => onChange(at - 1)}>Previous</button>
      <span aria-live="polite">Page {at + 1} of {count}</span>
      <button type="button" className="small" disabled={at === count - 1} onClick={() => onChange(at + 1)}>Next</button>
    </div>
  );
}

/** Follows a finger or mouse. Distances come back as fractions of the board, so they fit any size of page. */
export function follow(e: React.PointerEvent, board: HTMLElement, move: (dx: number, dy: number) => void, end?: () => void) {
  e.preventDefault();
  e.stopPropagation();
  (e.currentTarget as HTMLElement).focus?.({ preventScroll: true });
  const { width, height } = board.getBoundingClientRect(), { clientX, clientY, pointerId } = e;
  const on = (m: PointerEvent) => { if (m.pointerId === pointerId) move((m.clientX - clientX) / width, (m.clientY - clientY) / height); };
  const off = (m: PointerEvent) => { if (m.pointerId !== pointerId) return; removeEventListener('pointermove', on); removeEventListener('pointerup', off); removeEventListener('pointercancel', off); end?.(); };
  addEventListener('pointermove', on);
  addEventListener('pointerup', off);
  addEventListener('pointercancel', off);
}

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b));
const LEAST = 0.012;

/** A box on a page that can be moved and resized, by mouse, finger or arrow keys. `ratio` keeps its proportions. */
export function Frame({ area, onChange, ratio, corners = ['se'], label, onRemove, className = '', children }: {
  area: Area; onChange: (a: Area) => void; ratio?: number; corners?: string[]; label: string; onRemove?: () => void; className?: string; children?: ReactNode;
}) {
  const board = (e: React.SyntheticEvent) => (e.currentTarget as HTMLElement).closest('.board') as HTMLElement;
  const shift = (a: Area, dx: number, dy: number) => onChange({ ...a, x: clamp(a.x + dx, 0, 1 - a.w), y: clamp(a.y + dy, 0, 1 - a.h) });
  const size = (a: Area, corner: string, dx: number, dy: number) => {
    let { x, y, w, h } = a;
    if (ratio) {
      w = clamp(a.w + dx, 0.03, Math.min(1 - x, (1 - y) * ratio));
      return onChange({ x, y, w, h: w / ratio });
    }
    if (corner.includes('e')) w = clamp(a.w + dx, LEAST, 1 - x);
    if (corner.includes('s')) h = clamp(a.h + dy, LEAST, 1 - y);
    if (corner.includes('w')) { x = clamp(a.x + dx, 0, a.x + a.w - LEAST); w = a.x + a.w - x; }
    if (corner.includes('n')) { y = clamp(a.y + dy, 0, a.y + a.h - LEAST); h = a.y + a.h - y; }
    onChange({ x, y, w, h });
  };
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if ((e.key === 'Delete' || e.key === 'Backspace') && onRemove) { e.preventDefault(); onRemove(); }
    if (!step) return;
    e.preventDefault();
    if (e.shiftKey) size(area, 'se', step[0], step[1]);
    else shift(area, step[0], step[1]);
  };
  return (
    <div className={`frame ${className}`} role="group" tabIndex={0} aria-label={`${label}. Arrow keys move it. Shift and arrow keys resize it.`} onKeyDown={keys}
      style={{ left: `${area.x * 100}%`, top: `${area.y * 100}%`, width: `${area.w * 100}%`, height: `${area.h * 100}%` }}
      onPointerDown={(e) => { const from = area; follow(e, board(e), (dx, dy) => shift(from, dx, dy)); }}>
      {children}
      {corners.map((c) => <i key={c} className={`grip ${c}`} onPointerDown={(e) => { const from = area; follow(e, board(e), (dx, dy) => size(from, c, dx, dy)); }} />)}
      {onRemove && <button type="button" className="remove" aria-label={`Remove ${label.toLowerCase()}`} onPointerDown={(e) => e.stopPropagation()} onClick={onRemove}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg></button>}
    </div>
  );
}

/** "2026:05:14 05:41:08" from a camera, or "D:20260514054108" from a PDF, as a date people write. */
export function niceDate(raw: string): string {
  const m = raw.match(/^(?:D:)?(\d{4}):?(\d\d):?(\d\d)\s?(?:(\d\d):?(\d\d))?/);
  if (!m) return raw;
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return m[4] ? `${day} at ${m[4]}:${m[5]}` : day;
}

export const inWords = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** Which pages someone means by "1-3, 5". Gives back what's wrong as words when it can't tell. */
export function readPages(text: string, count: number): number[][] | string {
  const parts = text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const out: number[][] = [];
  for (const p of parts) {
    const m = p.match(/^(\d+)(?:\s*(?:-|–|to)\s*(\d+)?)?$/i);
    if (!m) return `"${p}" isn’t a page number. Try something like 1-3, 5.`;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : /[-–]|to/i.test(p) ? count : a;
    if (a < 1 || b < 1 || a > count || b > count) return `It only has ${count} ${count === 1 ? 'page' : 'pages'}.`;
    out.push(Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => (a <= b ? a + i : a - i) - 1));
  }
  return out;
}
