// The settings for each tool. They're all the same shape: a title, a line or two about it, the choices, and one button.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { type Item, type Options, read, usable } from '../convert.ts';
import { pdf, photo } from '../engines.ts';
import { type Kind, kinds, type Tool, toolName } from '../formats.ts';
import type { Exif } from '../lib/jpeg.ts';
import { type Language, languages, likelyLanguage } from '../ocr/ocr.ts';
import type { Area, Detail, Level, Numbers, Watermark } from '../pdf/edit.ts';
import { Choice, Field, follow, Frame, inWords, niceDate, Page, readPages, type Size, Tick, Turner, usePages } from './parts.tsx';

export type PanelProps = { tool: Tool; items: Item[]; kind: Kind; run: (o: Options) => void; back: () => void; add: (files: File[]) => void; change: (items: Item[]) => void; swap: (tool: Tool) => void };

/** These need room to show the page, so the drawing makes way for them. */
export const needsRoom = (tool: Tool) => ['pages', 'rotate', 'crop', 'sign', 'form', 'blackout', 'watermark', 'numbers'].includes(tool);

function Setup({ title, about, go, ready = true, onGo, back, children, board }: { title: string; about?: ReactNode; go?: string; ready?: boolean; onGo?: () => void; back: () => void; children?: ReactNode; board?: ReactNode }) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready) onGo?.(); };
  return (
    <form className={board ? 'setup split' : 'setup'} onSubmit={submit} noValidate>
      <div className="controls">
        <h1 className="title" tabIndex={-1}>{title}</h1>
        {about && <p className="about">{about}</p>}
        {children}
        <div className="actions">
          {go && <button className="main" disabled={!ready}>{go}</button>}
          <button type="button" className="quiet" onClick={back}>Back</button>
        </div>
      </div>
      {board && <div className="view">{board}</div>}
    </form>
  );
}

const Languages = ({ value, onChange }: { value: Language; onChange: (l: Language) => void }) => (
  <Field label="What language is it in?">{(id) => <select id={id} value={value} onChange={(e) => onChange(e.target.value as Language)}>{Object.entries(languages).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>}</Field>
);

const wide = () => Math.min(innerWidth - 40, 860);
/** Keeps a whole page in view on a computer, and lets it use the full width of a phone. */
const fit = ({ width, height }: Size) => ({ width: `min(100%, ${((76 * width) / height).toFixed(1)}vh)`, minWidth: 'min(100%, 300px)' });

// ---- Size, joining and splitting ----

function Smaller({ items, kind, run, back }: PanelProps) {
  const [level, setLevel] = useState<Level>('lot'), many = items.length > 1, pic = kind === 'photo';
  return (
    <Setup title={toolName('smaller', kind, many)} go={many ? 'Make them smaller' : 'Make it smaller'} onGo={() => run({ tool: 'smaller', level })} back={back}
      about={pic ? undefined : 'Text always stays sharp. The space comes from the pictures and from leftovers inside the file.'}>
      <Choice label="How much?" value={level} onChange={setLevel} options={[
        ['little', 'A little', 'Looks the same.'],
        ['lot', 'A lot', pic ? 'Fine on any screen. No more than 2,600 pixels across.' : 'Fine on any screen. Pictures lose a bit of detail.'],
        ['most', 'As small as possible', pic ? 'Good enough to send. No more than 1,500 pixels across.' : 'For strict email limits. Pictures look rougher.'],
      ]} />
    </Setup>
  );
}

/** Drag and drop for a list or a grid, with a mouse. Fingers need that movement for scrolling, so touch screens use the buttons. */
function useSort<T>(list: T[], set: (l: T[]) => void) {
  const [held, setHeld] = useState<number | null>(null), now = useRef({ list, set }), dragged = useRef(false);
  now.current = { list, set };
  const grab = (i: number) => (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button) return;
    const { clientX, clientY } = e;
    let at = i;
    dragged.current = false;
    const on = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 6) return;
      dragged.current = true;
      setHeld(at);
      const to = Number(document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-at]')?.dataset.at ?? at);
      if (to === at) return;
      const next = [...now.current.list];
      next.splice(to, 0, ...next.splice(at, 1));
      at = to;
      setHeld(at);
      now.current.set(next);
    };
    const off = () => { removeEventListener('pointermove', on); removeEventListener('pointerup', off); setHeld(null); setTimeout(() => { dragged.current = false; }); };
    addEventListener('pointermove', on);
    addEventListener('pointerup', off);
  };
  return { held, grab, dragged };
}

const swapped = <T,>(list: T[], i: number, by: number) => { const next = [...list], to = Math.min(Math.max(i + by, 0), list.length - 1); next.splice(to, 0, ...next.splice(i, 1)); return next; };
const Arrow = ({ up }: { up?: boolean }) => <svg viewBox="0 0 14 14" aria-hidden="true"><path d={up ? 'M7 12V2M2.5 6.5L7 2l4.5 4.5' : 'M7 2v10M2.5 7.5L7 12l4.5-4.5'} /></svg>;

function Join({ items, kind, run, back, add, change }: PanelProps) {
  const { held, grab } = useSort(items, change), many = items.length > 1;
  return (
    <Setup title={many ? 'Join them into one PDF' : 'Join it with other files'} go="Join them" ready={many} onGo={() => run({ tool: 'join' })} back={back}
      about={many ? `They join from top to bottom.${kind === 'mixed' ? ' Everything becomes one PDF.' : ''}` : 'Add the files you want to go with it. They can be any type Proteus opens, and they all become one PDF.'}>
      <ol className="files">
        {items.map((item, i) => (
          <li key={item.id} data-at={i} className={held === i ? 'held' : ''} onPointerDown={grab(i)}>
            <span className="what"><b>{item.name}</b> <small>{inWords(item.size)}</small></span>
            <span className="moves">
              <button type="button" disabled={i === 0} aria-label={`Move ${item.name} up`} onPointerDown={(e) => e.stopPropagation()} onClick={() => change(swapped(items, i, -1))}><Arrow up /></button>
              <button type="button" disabled={i === items.length - 1} aria-label={`Move ${item.name} down`} onPointerDown={(e) => e.stopPropagation()} onClick={() => change(swapped(items, i, 1))}><Arrow /></button>
              <button type="button" disabled={!many} aria-label={`Leave out ${item.name}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => change(items.filter((x) => x !== item))}><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" /></svg></button>
            </span>
          </li>
        ))}
      </ol>
      <label className="small pickmore">Add {many ? 'more files' : 'files'}<input type="file" multiple onChange={(e) => { add([...e.target.files!]); e.target.value = ''; }} /></label>
    </Setup>
  );
}

function Split({ items, run, back }: PanelProps) {
  const { pages, why } = usePages(items[0]), count = pages?.length ?? 0;
  const [way, setWay] = useState<'each' | 'every' | 'own'>('each'), [every, setEvery] = useState('2'), [own, setOwn] = useState('');
  const step = Math.max(1, Math.floor(Number(every)) || 0), all = Array.from({ length: count }, (_, i) => i);
  const groups = way === 'each' ? all.map((i) => [i]) : way === 'every' ? (Number(every) >= 1 ? all.filter((i) => i % step === 0).map((i) => all.slice(i, i + step)) : '') : readPages(own, count);
  const names = Array.isArray(groups) ? groups.map((g) => (g.length === 1 ? `page ${g[0] + 1}` : `pages ${g[0] + 1}-${g[g.length - 1] + 1}`)) : [];
  if (count === 1) return <Setup title="Split it up" about="This one only has one page, so there’s nothing to split." back={back} />;
  return (
    <Setup title="Split it up" go="Split it" ready={names.length > 0} onGo={() => run({ tool: 'split', groups: groups as number[][], names })} back={back} about={why || (count ? `It has ${count} pages.` : 'Counting the pages.')}>
      <Choice label="How?" value={way} onChange={setWay} options={[['each', 'Every page on its own'], ['every', 'Every few pages'], ['own', 'Pages I choose']]} />
      {way === 'every' && <Field label="Pages in each PDF">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={count} value={every} onChange={(e) => setEvery(e.target.value)} />}</Field>}
      {way === 'own' && <Field label="Which pages?" hint="A comma starts a new PDF, so 1-3, 5 makes two." wrong={typeof groups === 'string' ? groups : ''}>{(id) => <input id={id} autoComplete="off" placeholder="1-3, 5" value={own} onChange={(e) => setOwn(e.target.value)} />}</Field>}
      {names.length > 0 && <p className="sum" aria-live="polite">{names.length === 1 ? 'That makes 1 PDF.' : `That makes ${names.length} PDFs, saved together in a ZIP.`}</p>}
    </Setup>
  );
}

// ---- Pages ----

type Leaf = { page: number; turn: number };

function Pages({ tool, items, run, back }: PanelProps) {
  const { pages, why, version } = usePages(items[0]), turning = tool === 'rotate';
  const [order, setOrder] = useState<Leaf[]>([]), [picked, setPicked] = useState(new Set<number>());
  const { held, grab, dragged } = useSort(order, setOrder);
  const fresh = () => { setOrder((pages ?? []).map((_, page) => ({ page, turn: 0 }))); setPicked(new Set()); };
  useEffect(fresh, [pages]);
  const changed = order.length !== pages?.length || order.some((l, i) => l.page !== i || l.turn % 360);
  const turn = (by: number, which: (l: Leaf) => boolean) => setOrder(order.map((l) => (which(l) ? { ...l, turn: l.turn + by } : l)));
  const press = (l: Leaf) => {
    if (dragged.current) return;
    if (turning) return turn(90, (x) => x === l);
    const next = new Set(picked);
    if (!next.delete(l.page)) next.add(l.page);
    setPicked(next);
  };
  /** Moves everything that's picked one place along, keeping it in order. */
  const nudge = (by: number) => {
    const next = [...order], at = order.map((l, i) => (picked.has(l.page) ? i : -1)).filter((i) => i >= 0);
    if (by > 0) at.reverse();
    let edge = by < 0 ? 0 : next.length - 1;
    for (const i of at) {
      if (i === edge) { edge -= by; continue; }
      [next[i], next[i + by]] = [next[i + by], next[i]];
    }
    setOrder(next);
  };
  const none = !picked.size;
  return (
    <Setup title={toolName(tool, 'pdf')} go="Make the PDF" ready={changed && order.length > 0} onGo={() => run({ tool: 'pages', order: order.map((l) => ({ page: l.page, turn: ((l.turn % 360) + 360) % 360 })) })} back={back}
      about={why || (turning ? 'Press a page to turn it.' : 'Drag pages into order, or press them to pick them.')}
      board={<div className="grid">
        {pages && order.map((l, i) => {
          const s = pages[l.page], long = Math.max(s.width, s.height);
          return (
            <button key={l.page} type="button" data-at={i} className={`leaf ${held === i ? 'held' : ''}`} aria-pressed={turning ? undefined : picked.has(l.page)} aria-label={turning ? `Turn page ${l.page + 1}` : `Page ${l.page + 1}, now number ${i + 1}`} onPointerDown={turning ? undefined : grab(i)} onClick={() => press(l)}>
              <span className="square"><span style={{ width: `${(s.width / long) * 100}%`, transform: `rotate(${l.turn}deg)` }}><Page at={l.page} size={s} width={200} version={version} /></span></span>
              <span className="number">{l.page + 1}</span>
            </button>
          );
        })}
      </div>}>
      {turning
        ? <div className="tools"><button type="button" className="small" onClick={() => turn(-90, () => true)}>Turn all left</button><button type="button" className="small" onClick={() => turn(90, () => true)}>Turn all right</button><button type="button" className="small" disabled={!changed} onClick={fresh}>Undo it all</button></div>
        : <>
            <p className="sum" aria-live="polite">{none ? 'No pages picked.' : `${picked.size} ${picked.size === 1 ? 'page' : 'pages'} picked.`}</p>
            <div className="tools">
              <button type="button" className="small" disabled={none} onClick={() => nudge(-1)}>Move earlier</button><button type="button" className="small" disabled={none} onClick={() => nudge(1)}>Move later</button>
              <button type="button" className="small" disabled={none} onClick={() => turn(90, (l) => picked.has(l.page))}>Turn</button>
              <button type="button" className="small" disabled={none} onClick={() => { setOrder(order.filter((l) => !picked.has(l.page))); setPicked(new Set()); }}>Delete</button>
              <button type="button" className="small" onClick={() => setPicked(picked.size === order.length ? new Set() : new Set(order.map((l) => l.page)))}>{order.length && picked.size === order.length ? 'Pick none' : 'Pick all'}</button>
              <button type="button" className="small" disabled={!changed} onClick={fresh}>Undo it all</button>
            </div>
            {pages && !order.length && <p className="wrong" role="alert">There has to be at least one page left.</p>}
          </>}
    </Setup>
  );
}

// ---- Cropping and turning photos ----

type Look = { width: number; height: number; clear: boolean; details: Exif | null };

/** Opens a photo to look at, and finds out what's hidden in it. */
function usePhoto(item: Item, longest = 1400) {
  const [look, setLook] = useState<Look | null>(null), [why, setWhy] = useState(''), paper = useRef<HTMLCanvasElement>(null), picture = useRef<ImageBitmap | null>(null);
  useEffect(() => {
    let on = true;
    (async () => {
      const from = await usable({ ...item, bytes: await read(item) }), { picture: p, ...rest } = await photo.call('look', [from.bytes, from.ext, longest]);
      if (!on) return p.close();
      picture.current = p;
      setLook(rest);
    })().catch(() => on && setWhy(`${item.name} couldn’t be opened. It may be damaged.`));
    return () => { on = false; picture.current?.close(); picture.current = null; };
  }, [item, longest]);
  useEffect(() => {
    if (!look || !paper.current || !picture.current) return;
    paper.current.width = picture.current.width;
    paper.current.height = picture.current.height;
    paper.current.getContext('2d')!.drawImage(picture.current, 0, 0);
  }, [look]);
  return { look, why, paper };
}

const START: Area = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 }, EVERY = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function CropPdf({ items, run, back }: PanelProps) {
  const { pages, why, version } = usePages(items[0]), [at, setAt] = useState(0), [area, setArea] = useState(START), [which, setWhich] = useState<'all' | 'one'>('all');
  const { x, y, w, h } = area;
  return (
    <Setup title="Crop the edges" go="Crop it" ready={!!pages && (x > 0 || y > 0 || w < 1 || h < 1)} onGo={() => run({ tool: 'crop', area, only: which === 'one' ? at : null })} back={back}
      about={why || 'Drag the edges in. Everything inside the box stays.'}
      board={pages && <><Turner at={at} count={pages.length} onChange={setAt} /><div className="board" style={fit(pages[at])}><Page at={at} size={pages[at]} width={wide()} version={version} /><Frame area={area} onChange={setArea} corners={EVERY} label="The part to keep" className="keep" /></div></>}>
      {pages && pages.length > 1 && <Choice label="Which pages?" value={which} onChange={setWhich} options={[['all', 'Every page'], ['one', 'Just this one']]} />}
      <p className="note">Cropping hides the edges but doesn’t delete them. If there’s something private there, use Black out text.</p>
    </Setup>
  );
}

function CropPhoto({ items, run, back }: PanelProps) {
  const { look, why, paper } = usePhoto(items[0]), [area, setArea] = useState(START), [form, setForm] = useState('any');
  const ratios: Record<string, number> = { square: 1, wide: 16 / 9, photo: 4 / 3, tall: 4 / 5 }, ratio = form === 'any' || !look ? undefined : (ratios[form] * look.height) / look.width;
  const choose = (f: string) => {
    setForm(f);
    if (f === 'any' || !look) return;
    const r = (ratios[f] * look.height) / look.width, w = Math.min(0.94, 0.94 * r);
    setArea({ x: (1 - w) / 2, y: (1 - w / r) / 2, w, h: w / r });
  };
  return (
    <Setup title="Crop it" go="Crop it" ready={!!look} onGo={() => run({ tool: 'crop', area, only: null })} back={back} about={why || 'Drag the box over the part you want to keep.'}
      board={look && <div className="board" style={fit(look)}><div className="paper" style={{ aspectRatio: `${look.width} / ${look.height}` }}><canvas ref={paper} role="img" aria-label="Your photo" /></div><Frame area={area} onChange={setArea} ratio={ratio} corners={ratio ? ['se'] : EVERY} label="The part to keep" className="keep" /></div>}>
      <Choice label="Shape" value={form} onChange={choose} options={[['any', 'Any'], ['square', 'Square'], ['photo', '4 by 3'], ['tall', '4 by 5'], ['wide', '16 by 9']]} />
      {look && <p className="sum">{Math.round(area.w * look.width).toLocaleString()} by {Math.round(area.h * look.height).toLocaleString()} pixels</p>}
    </Setup>
  );
}

function TurnPhoto({ items, run, back }: PanelProps) {
  const { look, why, paper } = usePhoto(items[0], 1000), [turn, setTurn] = useState(0), [flip, setFlip] = useState(false), long = look ? Math.max(look.width, look.height) : 1;
  return (
    <Setup title="Rotate it" go="Save it this way" ready={!!look && (turn % 360 !== 0 || flip)} onGo={() => run({ tool: 'rotate', turn: ((turn % 360) + 360) % 360, flip })} back={back} about={why}
      board={look && <div className="square big"><span style={{ width: `${(look.width / long) * 100}%`, transform: `rotate(${turn}deg) scaleX(${flip ? -1 : 1})` }}><canvas ref={paper} role="img" aria-label="Your photo" /></span></div>}>
      {/* The flip happens before the turn, so what’s on screen is what gets saved. */}
      <div className="tools"><button type="button" className="small" onClick={() => setTurn(turn - 90)}>Turn left</button><button type="button" className="small" onClick={() => setTurn(turn + 90)}>Turn right</button><button type="button" className="small" aria-pressed={flip} onClick={() => setFlip(!flip)}>Mirror</button></div>
    </Setup>
  );
}

function Resize({ items, run, back }: PanelProps) {
  const many = items.length > 1, { look, why } = usePhoto(items[0], 64), [width, setWidth] = useState(''), [percent, setPercent] = useState('50');
  const shape = look ? look.width / look.height : 1, w = Number(width), good = many ? true : w >= 1 && w <= 20000 && w / shape <= 20000;
  useEffect(() => { if (look && !many) setWidth(String(Math.round(look.width / 2))); }, [look]);
  if (many) return (
    <Setup title="Resize them" go="Resize them" onGo={() => run({ tool: 'resize', percent: Number(percent) })} back={back}>
      <Choice label="New size" value={percent} onChange={setPercent} options={[['25', 'A quarter'], ['50', 'Half'], ['75', 'Three quarters']]} />
    </Setup>
  );
  return (
    <Setup title="Resize it" go="Resize it" ready={!!look && good} onGo={() => run({ tool: 'resize', width: w })} back={back} about={why || (look ? `It’s ${look.width.toLocaleString()} by ${look.height.toLocaleString()} pixels now.` : 'Measuring it.')}>
      <div className="pair">
        <Field label="Width">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={20000} value={width} onChange={(e) => setWidth(e.target.value)} />}</Field>
        <Field label="Height">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={20000} value={width ? Math.max(1, Math.round(w / shape)) : ''} onChange={(e) => setWidth(e.target.value ? String(Math.round(Number(e.target.value) * shape)) : '')} />}</Field>
      </div>
      {look && <div className="tools">{[25, 50, 75].map((p) => <button key={p} type="button" className="small" onClick={() => setWidth(String(Math.max(1, Math.round((look.width * p) / 100))))}>{p}%</button>)}</div>}
      {look && w > look.width && <p className="note">That’s bigger than it is now, so it’ll look a little soft.</p>}
    </Setup>
  );
}

// ---- Signing and filling in ----

type Mark = Area & { id: number; page: number; url: string; png: Uint8Array<ArrayBuffer>; shape: number };

async function toPng(c: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  return { png: new Uint8Array(await blob!.arrayBuffer()), url: URL.createObjectURL(blob!), shape: c.width / c.height };
}

/** Cuts away the empty space around a drawing. */
function trim(c: HTMLCanvasElement): HTMLCanvasElement | null {
  const { data } = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 12) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return null;
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 9;
  out.height = y1 - y0 + 9;
  out.getContext('2d')!.drawImage(c, 4 - x0, 4 - y0);
  return out;
}

async function writeOut(words: string, font: string, ink: string) {
  await document.fonts.load(`600 100px ${font}`, words);
  const c = document.createElement('canvas'), lines = words.split('\n');
  let pen = c.getContext('2d')!;
  pen.font = `600 100px ${font}`;
  c.width = Math.min(8000, Math.max(...lines.map((l) => pen.measureText(l).width)) + 160);
  c.height = 130 * lines.length + 90;
  pen = c.getContext('2d')!;
  pen.font = `600 100px ${font}`;
  pen.fillStyle = ink;
  lines.forEach((l, i) => pen.fillText(l, 80, 130 * (i + 1)));
  return trim(c);
}

const inks: Record<string, string> = { black: '#101418', blue: '#1d3f9b' };

function Pad({ ink, onChange }: { ink: string; onChange: (c: HTMLCanvasElement | null) => void }) {
  const paper = useRef<HTMLCanvasElement>(null), [used, setUsed] = useState(false);
  const clear = () => { const c = paper.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setUsed(false); onChange(null); };
  const draw = (e: React.PointerEvent) => {
    const c = paper.current!, pen = c.getContext('2d')!, r = c.getBoundingClientRect(), scale = c.width / r.width;
    let last = [(e.clientX - r.left) * scale, (e.clientY - r.top) * scale], mid = last;
    pen.strokeStyle = pen.fillStyle = ink;
    pen.lineCap = pen.lineJoin = 'round';
    pen.lineWidth = 7;
    pen.beginPath();
    pen.arc(last[0], last[1], 3.5, 0, 7);
    pen.fill();
    follow(e, c, (dx, dy) => {
      const next = [(e.clientX - r.left + dx * r.width) * scale, (e.clientY - r.top + dy * r.height) * scale], half = [(last[0] + next[0]) / 2, (last[1] + next[1]) / 2];
      pen.beginPath();
      pen.moveTo(mid[0], mid[1]);
      pen.quadraticCurveTo(last[0], last[1], half[0], half[1]);
      pen.stroke();
      last = next;
      mid = half;
    }, () => { setUsed(true); onChange(trim(c)); });
  };
  return (
    <div className="pad">
      <canvas ref={paper} width={1000} height={360} onPointerDown={draw} aria-label="Draw your signature here with a mouse or finger. You can also type it instead." role="img" />
      {used ? <button type="button" className="small" onClick={clear}>Clear</button> : <span aria-hidden="true">Sign here</span>}
    </div>
  );
}

/** Takes the white paper out of a photo of a signature, so only the ink is left. */
async function inkOnly(file: File) {
  const picture = await createImageBitmap(file), scale = Math.min(1, 1400 / Math.max(picture.width, picture.height)), c = document.createElement('canvas');
  c.width = Math.round(picture.width * scale);
  c.height = Math.round(picture.height * scale);
  const pen = c.getContext('2d')!;
  pen.drawImage(picture, 0, 0, c.width, c.height);
  picture.close();
  const image = pen.getImageData(0, 0, c.width, c.height), d = image.data, light = (i: number) => (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
  if (!d.some((v, i) => i % 4 === 3 && v < 250)) {
    const seen: number[] = [];
    for (let i = 0; i < d.length; i += 4 * 37) seen.push(light(i));
    const paper = seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.7)];
    for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.max(0, Math.min(255, (paper * 0.88 - light(i)) * 4));
    pen.putImageData(image, 0, 0);
  }
  return trim(c);
}

function Maker({ kind, onDone, onCancel }: { kind: 'signature' | 'words'; onDone: (c: HTMLCanvasElement) => void; onCancel: () => void }) {
  const [way, setWay] = useState<'draw' | 'type' | 'picture'>('draw'), [ink, setInk] = useState('black'), [words, setWords] = useState(''), [made, setMade] = useState<HTMLCanvasElement | null>(null), [why, setWhy] = useState('');
  const typing = kind === 'words' || way === 'type', ready = typing ? !!words.trim() : !!made;
  const finish = async () => { const c = typing ? await writeOut(words.trim(), kind === 'words' ? '"Hanken Grotesk Variable", sans-serif' : 'Caveat', inks[ink]) : made; if (c) onDone(c); };
  const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="maker">
      {kind === 'signature' && <Choice label="How?" value={way} onChange={(v) => { setWay(v); setMade(null); setWhy(''); }} options={[['draw', 'Draw it'], ['type', 'Type it'], ['picture', 'Use a picture']]} />}
      {kind === 'signature' && way === 'draw' && <Pad key={ink} ink={inks[ink]} onChange={setMade} />}
      {kind === 'signature' && way === 'type' && <Field label="Your name">{(id) => <input id={id} className="hand" autoComplete="name" value={words} onChange={(e) => setWords(e.target.value)} />}</Field>}
      {kind === 'signature' && way === 'picture' && <><label className="small pickmore">{made ? 'Choose a different one' : 'Choose a picture'}<input type="file" accept="image/*" onChange={async (e) => { const [f] = e.target.files!; if (!f) return; setWhy(''); try { const c = await inkOnly(f); setMade(c); if (!c) setWhy("There’s no writing on that one."); } catch { setWhy("That picture couldn’t be opened. A JPG or PNG will work."); } }} /></label>
        <p className={why ? 'wrong' : 'note'}>{why || (made ? 'Got it. The white paper has been taken out.' : 'A photo of your signature on white paper works well.')}</p></>}
      {kind === 'words' && <><Field label="What should it say?">{(id) => <textarea id={id} rows={2} value={words} onChange={(e) => setWords(e.target.value)} />}</Field><div className="tools"><button type="button" className="small" onClick={() => setWords(today)}>Today’s date</button></div></>}
      {(typing || way === 'draw') && <Choice label="Ink" value={ink} onChange={(v) => { setInk(v); setMade(null); }} options={[['black', 'Black'], ['blue', 'Blue']]} />}
      <div className="tools"><button type="button" className="small solid" disabled={!ready} onClick={finish}>Put it on the page</button><button type="button" className="small" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

let marks = 0;

function Sign({ items, run, back }: PanelProps) {
  const { pages, why, version } = usePages(items[0]), [at, setAt] = useState(0), [list, setList] = useState<Mark[]>([]), [making, setMaking] = useState<'signature' | 'words' | null>('signature');
  const place = async (c: HTMLCanvasElement) => {
    const made = await toPng(c), page = pages![at], tall = page.width / page.height; // turns a share of the width into a share of the height
    let w = making === 'signature' ? 0.3 : Math.min(0.8, (0.024 * made.shape) / tall), h = (w / made.shape) * tall;
    if (h > 0.4) { w *= 0.4 / h; h = 0.4; }
    setList([...list, { id: ++marks, page: at, x: (1 - w) / 2, y: 0.62 - h / 2, w, h, ...made }]);
    setMaking(null);
  };
  useEffect(() => () => list.forEach((m) => URL.revokeObjectURL(m.url)), []);
  return (
    <Setup title="Sign it" go="Finish the PDF" ready={list.length > 0 && !making} onGo={() => run({ tool: 'sign', stamps: list.map(({ page, x, y, w, h, png }) => ({ page, x, y, w, h, png })) })} back={back}
      about={why || (making ? undefined : 'Drag it to the right spot. Pull the corner to change its size.')}
      board={pages && <><Turner at={at} count={pages.length} onChange={setAt} /><div className="board" style={fit(pages[at])}><Page at={at} size={pages[at]} width={wide()} version={version} />
        {list.filter((m) => m.page === at).map((m) => <Frame key={m.id} area={m} ratio={(m.shape * pages[at].height) / pages[at].width} label="Your mark" className="mark" onChange={(a) => setList((l) => l.map((x) => (x.id === m.id ? { ...x, ...a } : x)))} onRemove={() => setList(list.filter((x) => x.id !== m.id))}><img src={m.url} alt="" draggable={false} /></Frame>)}</div></>}>
      {making && pages ? <Maker key={making} kind={making} onDone={place} onCancel={() => setMaking(null)} />
        : <div className="tools"><button type="button" className="small" onClick={() => setMaking('signature')}>{list.length ? 'Add another signature' : 'Add a signature'}</button><button type="button" className="small" onClick={() => setMaking('words')}>Add words or a date</button></div>}
      <p className="note">This is like signing on paper. It isn’t a certified digital signature, which a few official forms ask for.</p>
    </Setup>
  );
}

type Box = Area & { page: number; index: number; type: 'text' | 'long' | 'tick' | 'radio' | 'choice'; value: string; options: string[]; max: number; label: string };

function Form({ items, run, back, swap }: PanelProps) {
  const { pages, why, version } = usePages(items[0]), [boxes, setBoxes] = useState<Box[] | null>(null), [answers, setAnswers] = useState<Record<string, string>>({}), [at, setAt] = useState(0), [fixed, setFixed] = useState(false);
  useEffect(() => { (async () => { const found = await pdf.call('fields', [await read(items[0])]); setBoxes(found); if (found[0]) setAt(found[0].page); })().catch(() => setBoxes([])); }, [items[0]]);
  if (boxes && !boxes.length) return (
    <Setup title="Fill in the form" back={back} about="This PDF doesn’t have boxes you can type in. You can still write on it, though. Add words anywhere, then drag them into place.">
      <div className="tools"><button type="button" className="small solid" onClick={() => swap('sign')}>Write on it</button></div>
    </Setup>
  );
  const key = (b: Box) => `${b.page}:${b.index}`, value = (b: Box) => answers[key(b)] ?? b.value;
  const set = (b: Box, v: string) => setAnswers((a) => ({ ...a, ...(b.type === 'radio' ? Object.fromEntries(boxes!.filter((x) => x.type === 'radio' && x.label === b.label).map((x) => [key(x), ''])) : {}), [key(b)]: v }));
  const changed = boxes?.filter((b) => key(b) in answers && answers[key(b)] !== b.value) ?? [];
  return (
    <Setup title="Fill in the form" go="Finish the form" ready={changed.length > 0} onGo={() => run({ tool: 'form', fixed, answers: changed.map((b) => ({ page: b.page, index: b.index, value: answers[key(b)] })) })} back={back}
      about={why || (boxes ? `There ${boxes.length === 1 ? 'is 1 box' : `are ${boxes.length} boxes`} to fill in. Type straight on to the page.` : 'Looking for boxes to fill in.')}
      board={pages && boxes && <><Turner at={at} count={pages.length} onChange={setAt} /><div className="board form" style={fit(pages[at])}><Page at={at} size={pages[at]} width={wide()} version={version} />
        {boxes.filter((b) => b.page === at).map((b) => {
          const tall = (b.h * pages[at].height * 100) / pages[at].width, look = { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, fontSize: `${(b.type === 'long' ? Math.min(1.9, tall * 0.5) : Math.min(2.6, tall * 0.62)).toFixed(2)}cqw` }, same = { key: key(b), style: look, 'aria-label': b.label };
          if (b.type === 'tick' || b.type === 'radio') return <input {...same} key={key(b)} type={b.type === 'tick' ? 'checkbox' : 'radio'} checked={value(b) === 'yes'} onChange={(e) => set(b, e.target.checked ? 'yes' : '')} />;
          if (b.type === 'choice') return <select {...same} key={key(b)} value={value(b)} onChange={(e) => set(b, e.target.value)}><option value="" />{b.options.map((o) => <option key={o}>{o}</option>)}</select>;
          if (b.type === 'long') return <textarea {...same} key={key(b)} value={value(b)} maxLength={b.max || undefined} onChange={(e) => set(b, e.target.value)} />;
          return <input {...same} key={key(b)} value={value(b)} maxLength={b.max || undefined} autoComplete="off" onChange={(e) => set(b, e.target.value)} />;
        })}</div></>}>
      <Tick label="Set the answers so they can’t be changed" on={fixed} onChange={setFixed} />
    </Setup>
  );
}

// ---- Blacking out ----

type Bar = Area & { id: number; page: number };

function BlackOut({ items, run, back }: PanelProps) {
  const { pages, why, version } = usePages(items[0]), [at, setAt] = useState(0), [bars, setBars] = useState<Bar[]>([]), [words, setWords] = useState(''), [exact, setExact] = useState(false), [said, setSaid] = useState('');
  const here = bars.filter((b) => b.page === at);
  const draw = (e: React.PointerEvent) => {
    if (e.button) return;
    const board = e.currentTarget as HTMLElement, r = board.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, id = ++marks;
    let last: Bar | null = null;
    follow(e, board, (dx, dy) => {
      const x1 = Math.min(1, Math.max(0, x + dx)), y1 = Math.min(1, Math.max(0, y + dy));
      last = { id, page: at, x: Math.min(x, x1), y: Math.min(y, y1), w: Math.abs(x1 - x), h: Math.abs(y1 - y) };
      setBars((b) => [...b.filter((o) => o.id !== id), last!]);
    }, () => { if (last && (last.w < 0.006 || last.h < 0.004)) setBars((b) => b.filter((o) => o.id !== id)); });
  };
  const search = async () => {
    const word = words.trim();
    if (!word) return;
    setSaid('Looking');
    try {
      const { spots: found, pictures } = await pdf.call('find', [await read(items[0]), word, exact]), unread = pictures.map((p) => String(p + 1));
      setBars((b) => [...b, ...found.filter((f) => !b.some((o) => o.page === f.page && Math.abs(o.x - f.x) < 0.002 && Math.abs(o.y - f.y) < 0.002)).map((f) => ({ ...f, id: ++marks }))]);
      if (found.length) { setAt(found[0].page); setWords(''); }
      setSaid([
        found.length ? `Covered "${word}" in ${found.length} ${found.length === 1 ? 'place' : 'places'}.` : `Couldn’t find "${word}".`,
        unread.length && (unread.length === pages?.length ? 'This is a scan, so drag a box over it instead.' : unread.length === 1 ? `Page ${unread[0]} is a picture, so check that one yourself.`
          : `${unread.length > 6 ? `${unread.length} pages` : `Pages ${new Intl.ListFormat('en-GB').format(unread)}`} are pictures, so check those yourself.`),
      ].filter(Boolean).join(' '));
    } catch { setSaid("That search didn’t work. Drag a box over it instead."); }
  };
  return (
    <Setup title="Black out text" go="Black it out" ready={bars.length > 0} onGo={() => run({ tool: 'blackout', areas: bars.map(({ page, x, y, w, h }) => ({ page, x, y, w, h })) })} back={back}
      about={why || 'Drag a box over anything you want gone. What’s underneath is deleted from the file, not just covered up.'}
      board={pages && <><Turner at={at} count={pages.length} onChange={setAt} /><div className="board drawing" style={fit(pages[at])} onPointerDown={draw}><Page at={at} size={pages[at]} width={wide()} version={version} />
        {here.filter((b) => b.x < 1 && b.y < 1 && b.x + b.w > 0 && b.y + b.h > 0).map((b) => <Frame key={b.id} area={b} label="Black box" className="cover" onChange={(a) => setBars((l) => l.map((o) => (o.id === b.id ? { ...o, ...a } : o)))} onRemove={() => setBars((l) => l.filter((o) => o.id !== b.id))} />)}</div></>}>
      <Field label="Or black out a word everywhere" hint={said}>{(id) => <div className="with"><input id={id} autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }} /><button type="button" className="small" disabled={!words.trim() || !pages} onClick={search}>Find it</button></div>}</Field>
      <Tick label="Match capitals" on={exact} onChange={setExact} />
      {bars.length > 0 && <p className="sum" aria-live="polite">{bars.length} {bars.length === 1 ? 'box' : 'boxes'}{pages && pages.length > 1 ? `, ${here.length} on this page` : ''}. <button type="button" className="quiet" onClick={() => setBars([])}>Clear them</button></p>}
    </Setup>
  );
}

// ---- Passwords ----

function Lock({ items, run, back }: PanelProps) {
  const [password, setPassword] = useState(''), [show, setShow] = useState(false);
  return (
    <Setup title="Add a password" go="Lock it" ready={password.length > 0} onGo={() => run({ tool: 'lock', password })} back={back} about={`${items[0].name} won’t open without it.`}>
      <Field label="Password" hint="Write it down somewhere. If it’s lost, nobody can get the file open again, and that includes us.">{(id) => <input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Tick label="Show it" on={show} onChange={setShow} />
    </Setup>
  );
}

function Unlock({ items, run, back }: PanelProps) {
  const [password, setPassword] = useState(''), done = items[0].lock === 'removed';
  if (done) return <Setup title="Remove a password" go="Make the PDF" onGo={() => run({ tool: 'unlock', password: '' })} back={back} about="You’ve already opened it with the password, so this makes a copy that doesn’t ask for one." />;
  return (
    <Setup title="Remove a password" go="Unlock it" ready={password.length > 0} onGo={() => run({ tool: 'unlock', password })} back={back} about="This PDF opens without a password, but someone has limited what can be done with it. The password that set those limits takes them off.">
      <Field label="Password">{(id) => <input id={id} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
    </Setup>
  );
}

// ---- Things that go on every page ----

/** The first page, made by the real tool, so what's on screen is what comes out. */
function Preview({ item, make, when }: { item: Item; make: (b: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>; when: string }) {
  const { pages, why, version } = usePages(item, make, when);
  return why ? <p className="wrong" role="alert">{why}</p> : pages && <div className="board" style={fit(pages[0])}><Page at={0} size={pages[0]} width={wide()} version={version} label="How page 1 will look" /></div>;
}

function Watermarking({ items, run, back }: PanelProps) {
  const [mark, setMark] = useState<Watermark>({ text: 'Draft', strength: 'medium', slope: true }), good = !!mark.text.trim();
  return (
    <Setup title="Add a watermark" go="Add it" ready={good} onGo={() => run({ tool: 'watermark', ...mark })} back={back} board={<Preview item={items[0]} make={async (b) => (good ? pdf.call('watermark', [b, mark]) : b)} when={JSON.stringify(mark)} />}>
      <Field label="Words">{(id) => <input id={id} autoComplete="off" maxLength={60} value={mark.text} onChange={(e) => setMark({ ...mark, text: e.target.value })} />}</Field>
      <Choice label="How strong?" value={mark.strength} onChange={(strength) => setMark({ ...mark, strength })} options={[['light', 'Light'], ['medium', 'Medium'], ['strong', 'Strong']]} />
      <Tick label="Slope it across the page" on={mark.slope} onChange={(slope) => setMark({ ...mark, slope })} />
    </Setup>
  );
}

function Numbering({ items, run, back }: PanelProps) {
  const [n, setN] = useState<Numbers>({ spot: 'center', top: false, start: 1, style: 'plain' }), [start, setStart] = useState('1');
  return (
    <Setup title="Number the pages" go="Number them" onGo={() => run({ tool: 'numbers', ...n })} back={back} board={<Preview item={items[0]} make={(b) => pdf.call('numbers', [b, n])} when={JSON.stringify(n)} />}>
      <Choice label="Style" value={n.style} onChange={(style) => setN({ ...n, style })} options={[['plain', '1'], ['page', 'Page 1'], ['of', '1 of 9']]} />
      <Choice label="Top or bottom?" value={n.top ? 'top' : 'bottom'} onChange={(v) => setN({ ...n, top: v === 'top' })} options={[['bottom', 'Bottom'], ['top', 'Top']]} />
      <Choice label="Side" value={n.spot} onChange={(spot) => setN({ ...n, spot })} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} />
      <Field label="Start from">{(id) => <input id={id} type="number" inputMode="numeric" min={0} value={start} onChange={(e) => { setStart(e.target.value); const v = Math.floor(Number(e.target.value)); if (e.target.value && v >= 0 && v < 1e6) setN({ ...n, start: v }); }} />}</Field>
    </Setup>
  );
}

// ---- Hidden details ----

const Found = ({ list }: { list: Detail[] }) => <dl className="found">{list.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{niceDate(d.value)}</dd></div>)}</dl>;

function Strip({ items, run, back }: PanelProps) {
  const many = items.length > 1, [found, setFound] = useState<Detail[] | null>(null), [why, setWhy] = useState('');
  useEffect(() => { if (!many) (async () => setFound(await pdf.call('details', [await read(items[0])])))().catch(() => setWhy("Its details couldn’t be read, but they can still be taken out.")); }, []);
  const none = found?.length === 0;
  return (
    <Setup title="Strip hidden details" go={none ? undefined : 'Take them out'} ready={many || !!found || !!why} onGo={() => run({ tool: 'strip' })} back={back}
      about={why || (many ? 'This takes out names, dates, the software used, and the details inside any photos.' : none ? "There’s nothing hidden in this one." : found ? 'This is what anyone you send it to could find.' : 'Looking inside it.')}>
      {found && found.length > 0 && <Found list={found} />}
    </Setup>
  );
}

function Place({ items, run, back }: PanelProps) {
  const many = items.length > 1, { look, why } = usePhoto(items[0], 64), d = look?.details;
  const list = d ? [d.gps && { label: 'Location', value: 'The exact spot it was taken' }, d.camera && { label: 'Camera', value: d.camera }, d.taken && { label: 'Taken', value: d.taken }].filter((x) => !!x) as Detail[] : [];
  const none = !many && look && !list.length;
  return (
    <Setup title="Remove the location" go={none ? undefined : many ? 'Clean them up' : 'Take it out'} ready={many || !!look} onGo={() => run({ tool: 'place' })} back={back}
      about={why || (many ? 'This takes out where and when each photo was taken, and what took it.' : none ? "There’s no location in this one, or any other details about you." : look ? (d?.gps ? 'Anyone you send this photo to could find out:' : 'There’s no location in this one, but it does say:') : 'Looking inside it.')}>
      {!many && list.length > 0 && <Found list={list} />}
    </Setup>
  );
}

// ---- Reading words off pictures ----

function Scan({ items, run, back }: PanelProps) {
  const many = items.length > 1, [language, setLanguage] = useState<Language>(likelyLanguage), [has, setHas] = useState(false);
  useEffect(() => { if (!many) (async () => setHas(await pdf.call('hasText', [await read(items[0]), 'file.pdf'])))().catch(() => {}); }, []);
  return (
    <Setup title={toolName('scan', 'pdf', many)} go="Read it" onGo={() => run({ tool: 'scan', language })} back={back} about={has ? 'This PDF already has words you can search and copy, so you might not need this.' : 'Proteus reads the words and puts them behind the picture. It looks the same, but you can search it and copy from it.'}>
      <Languages value={language} onChange={setLanguage} />
    </Setup>
  );
}

function ReadOut({ run, back }: PanelProps) {
  const [language, setLanguage] = useState<Language>(likelyLanguage);
  return <Setup title="Copy the text out" go="Read it" onGo={() => run({ tool: 'read', language })} back={back} about="Works best on printed words in a sharp, straight photo."><Languages value={language} onChange={setLanguage} /></Setup>;
}

export function Panel(props: PanelProps) {
  const pic = props.kind === 'photo';
  switch (props.tool) {
    case 'smaller': return <Smaller {...props} />;
    case 'join': return <Join {...props} />;
    case 'split': return <Split {...props} />;
    case 'pages': return <Pages {...props} />;
    case 'rotate': return pic ? <TurnPhoto {...props} /> : <Pages {...props} />;
    case 'crop': return pic ? <CropPhoto {...props} /> : <CropPdf {...props} />;
    case 'sign': return <Sign {...props} />;
    case 'form': return <Form {...props} />;
    case 'scan': return <Scan {...props} />;
    case 'blackout': return <BlackOut {...props} />;
    case 'lock': return <Lock {...props} />;
    case 'unlock': return <Unlock {...props} />;
    case 'watermark': return <Watermarking {...props} />;
    case 'numbers': return <Numbering {...props} />;
    case 'strip': return <Strip {...props} />;
    case 'resize': return <Resize {...props} />;
    case 'read': return <ReadOut {...props} />;
    case 'place': return <Place {...props} />;
  }
}

/** The tools worth showing for what's been dropped in. A password can only come off a PDF that has one. */
export const toolsFor = (items: Item[], kind: Kind, many: Set<Tool>): Tool[] => kinds[kind].tools.filter((t) => (items.length === 1 || many.has(t)) && (t !== 'unlock' || !!items[0].lock) && (t !== 'lock' || !items[0].lock));
