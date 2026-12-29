import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { convert, explain, type Item, kindOf, type Made, type Options, outcome, read, run, toItem } from './convert.ts';
import { forget, pdf } from './engines.ts';
import { type Format, formats, forMany, type Kind, kinds, type Shape as Outline, type Tool, toolName } from './formats.ts';
import type { Report } from './lib/rpc.ts';
import { likelyLanguage, stopReading } from './ocr/ocr.ts';
import { stopOffice } from './office/office.ts';
import { needsRoom, Panel, toolsFor } from './ui/panels.tsx';
import { Field, inWords } from './ui/parts.tsx';
import { Name, Shape, useLoop } from './ui/Shape.tsx';

type Step =
  | { at: 'front' | 'opening' | 'files' | 'unknown' }
  | { at: 'locked'; waiting: Item[]; open: Item[]; adding: boolean }
  | { at: 'setup'; tool: Tool }
  | { at: 'working'; name: string; shape: Outline }
  | { at: 'done'; made: Made; shape: Outline }
  | { at: 'failed'; why: string };

/** A file it can't take, and whether that's because it's damaged. */
type Left = { name: string; broken: boolean };

const several: Record<Kind, string> = { pdf: 'PDFs', word: 'documents', sheet: 'spreadsheets', slides: 'presentations', photo: 'photos', book: 'books', text: 'text files', mixed: 'files' };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const list = (names: string[]) => (names.length < 4 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`);

function stopAll() {
  forget();
  stopReading();
  stopOffice();
}

export function App() {
  const [step, setStep] = useState<Step>({ at: 'front' }), [items, setItems] = useState<Item[]>([]), [left, setLeft] = useState<Left[]>([]);
  const [peek, setPeek] = useState<Format | null>(null), [over, setOver] = useState(false), [note, setNote] = useState<{ text: string; done?: number }>({ text: '' }), [saved, setSaved] = useState(false);
  const [touch] = useState(() => matchMedia('(pointer: coarse)').matches), looping = useLoop(step.at === 'front');
  const turn = useRef(0), sheet = useRef<HTMLElement>(null), started = useRef(false);
  const kind = items.length ? kindOf(items) : 'pdf', many = items.length > 1;

  // ---- Opening files ----

  async function open(files: File[], adding = false) {
    if (!files.length) return;
    const mine = ++turn.current, slow = setTimeout(() => mine === turn.current && !adding && setStep({ at: 'opening' }), 350);
    const found = await Promise.all(files.map((f) => toItem(f.name, f).catch(() => null))), waiting: Item[] = [], broken = new Set<number>(files.flatMap((f, i) => (f.size ? [] : [i])));
    for (const [i, item] of found.entries()) if (item?.kind === 'pdf') try {
      const first = await pdf.call('check', [await read(item)]);
      if (!first.pages) broken.add(i);
      else if (first.lock === 'locked') waiting.push(item);
      else Object.assign(item, { mended: first.mended, lock: first.lock === 'limited' ? 'limited' : undefined });
    } catch (err) {
      if (mine !== turn.current) return;
      if ((err as Error).message === 'NOT_LOADED') { clearTimeout(slow); return setStep({ at: 'failed', why: explain(err, []) }); }
      broken.add(i);
    }
    const good = found.filter((f, i) => f !== null && !broken.has(i)) as Item[];
    clearTimeout(slow);
    if (mine !== turn.current) return;
    setLeft(files.flatMap((f, i) => (found[i] && !broken.has(i) ? [] : [{ name: f.name, broken: broken.has(i) }])));
    if (!good.length && !adding) return setStep({ at: 'unknown' });
    if (waiting.length) return setStep({ at: 'locked', waiting, open: good, adding });
    settle(good, adding);
  }

  function settle(good: Item[], adding: boolean) {
    setPeek(null);
    setItems(adding ? [...items, ...good] : good);
    if (adding) setStep({ at: 'setup', tool: 'join' });
    else if (good.length) setStep({ at: 'files' });
    else restart();
  }

  async function sample(file: string, name: string) {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${file}`);
      if (!res.ok) throw new Error('Failed to fetch');
      await open([new File([await res.blob()], name)]);
    } catch (err) { setStep({ at: 'failed', why: explain(err, []) }); }
  }

  // ---- Making things ----

  async function start(to: Format | Tool, work: (report: Report) => Promise<Made>) {
    const mine = ++turn.current, began = performance.now(), { name, shape } = outcome(items, to);
    setNote({ text: '' });
    setSaved(false);
    setStep({ at: 'working', name, shape });
    try {
      const made = await work((text, done) => { if (mine === turn.current) setNote({ text, done }); });
      const rest = 700 - (performance.now() - began); // long enough to see it change shape
      if (rest > 0 && !calm.matches) await new Promise((ok) => setTimeout(ok, rest));
      if (mine === turn.current) setStep({ at: 'done', made, shape: made.name.endsWith('.zip') || !made.name.includes('.') ? shape : formats[made.name.split('.').pop() as Format]?.shape ?? shape });
    } catch (err) {
      if (mine !== turn.current) return; // it was stopped
      console.error(err);
      setStep({ at: 'failed', why: explain(err, items) });
    }
  }

  const turnInto = (to: Format) => start(to, (report) => convert(items, to, likelyLanguage(), report));
  const useTool = (o: Options) => start(o.tool, (report) => run(items, o, report));

  function stop() {
    turn.current++;
    stopAll();
    setStep({ at: 'files' });
  }

  function restart() {
    turn.current++;
    stopAll();
    setItems([]);
    setLeft([]);
    setPeek(null);
    setStep({ at: 'front' });
  }

  function save(made: Made) {
    const link = document.createElement('a'), url = URL.createObjectURL(made.blob);
    link.href = url;
    link.download = made.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setSaved(true);
  }

  // ---- Dropping and pasting, anywhere on the page ----

  const drop = useRef(open);
  drop.current = open;
  const adding = step.at === 'setup' && step.tool === 'join', closed = step.at === 'working' || (step.at === 'setup' && !adding);
  const rules = useRef({ adding, closed });
  rules.current = { adding, closed };
  useEffect(() => {
    let timer = 0;
    const holds = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const onOver = (e: DragEvent) => { if (!holds(e)) return; e.preventDefault(); if (rules.current.closed) { e.dataTransfer!.dropEffect = 'none'; return; } setOver(true); clearTimeout(timer); timer = window.setTimeout(() => setOver(false), 250); };
    const onDrop = (e: DragEvent) => { if (!holds(e)) return; e.preventDefault(); setOver(false); if (!rules.current.closed) void drop.current([...e.dataTransfer!.files], rules.current.adding); };
    const onPaste = (e: ClipboardEvent) => { const files = [...(e.clipboardData?.files ?? [])]; if (files.length && !rules.current.closed && !(e.target as HTMLElement).closest('input,textarea')) void drop.current(files, rules.current.adding); };
    addEventListener('dragover', onOver);
    addEventListener('drop', onDrop);
    addEventListener('paste', onPaste);
    return () => { removeEventListener('dragover', onOver); removeEventListener('drop', onDrop); removeEventListener('paste', onPaste); };
  }, []);

  // ---- Moving around ----

  // The browser's Back button goes back a step here, so it doesn't leave the page and lose the file.
  const back = () => (step.at === 'files' || step.at === 'unknown' || step.at === 'locked' || step.at === 'opening' ? restart() : step.at === 'working' ? stop() : items.length ? setStep({ at: 'files' }) : restart());
  const goBack = useRef(back);
  goBack.current = back;
  const away = step.at !== 'front';
  useEffect(() => {
    if (away && !history.state?.busy) history.pushState({ busy: true }, '');
    else if (!away && history.state?.busy) history.back();
  }, [away, step]);
  useEffect(() => {
    const popped = () => { if (!history.state?.busy) goBack.current(); };
    addEventListener('popstate', popped);
    return () => removeEventListener('popstate', popped);
  }, []);

  const risky = step.at === 'working' || (step.at === 'done' && !saved) || (step.at === 'setup' && ['sign', 'form', 'pages', 'blackout'].includes(step.tool));
  useEffect(() => {
    if (!risky) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [risky]);

  // Each new screen starts at its heading, for the keyboard and for screen readers.
  const place = step.at === 'setup' ? `setup ${step.tool}` : step.at;
  useEffect(() => {
    if (!started.current) { started.current = true; return; }
    sheet.current?.querySelector<HTMLElement>('.title')?.focus({ preventScroll: true });
    if ((sheet.current?.getBoundingClientRect().top ?? 0) < 0) sheet.current!.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
  }, [place]);

  // ---- What's on screen ----

  const shape: Outline = step.at === 'front' ? looping[0] : step.at === 'working' || step.at === 'done' ? step.shape : peek ? formats[peek].shape : kinds[kind].shape;
  const caption = step.at === 'front' ? `anything.${looping[1]}` : step.at === 'working' ? step.name : step.at === 'done' ? step.made.name : peek ? outcome(items, peek).name : many ? `${items.length} ${several[kind]}` : items[0]?.name ?? left[0]?.name ?? '';
  const room = step.at === 'setup' && needsRoom(step.tool);

  return (
    <div className="proteus">
      <header>
        <Name shape={step.at === 'front' ? null : shape} onClick={restart} />
        <nav aria-label="Page"><a href="#formats">What it can do</a><a href="#private">How it stays private</a></nav>
      </header>
      <main>
        <section ref={sheet} className={`sheet ${over ? 'over' : ''} ${room ? 'room' : ''}`} aria-label="Convert a file">
          <div className="fold" aria-hidden="true" />
          <div className="content">
            {step.at === 'front' && <Front touch={touch} open={open} sample={sample} />}
            {step.at === 'opening' && <><h1 className="title" tabIndex={-1}>Opening it</h1><p className="lead">Big files take a moment.</p></>}
            {step.at === 'files' && (
              <>
                <Picked items={items} kind={kind} left={left} />
                <h1 className="title" tabIndex={-1}>{many ? 'Turn them into' : 'Turn it into'}</h1>
                <div className="tiles" onMouseLeave={() => setPeek(null)}>
                  {kinds[kind].into.filter((f) => many || !(f === items[0].ext || (f === 'jpg' && items[0].ext === 'jpeg') || (f === 'md' && items[0].ext === 'markdown') || (f === 'html' && items[0].ext === 'htm') || (f === 'tiff' && items[0].ext === 'tif')))
                    .map((f) => <button key={f} type="button" onClick={() => turnInto(f)} onMouseEnter={() => setPeek(f)} onFocus={() => setPeek(f)} onBlur={() => setPeek(null)}>{many && f === 'pdf' && kind === 'photo' ? 'One PDF' : formats[f].label}</button>)}
                </div>
                <h2 className="minor">{many ? 'Or do something with them' : 'Or do something with it'}</h2>
                <div className="jobs">{toolsFor(items, kind, forMany).map((t) => <button key={t} type="button" onClick={() => setStep({ at: 'setup', tool: t })}>{toolName(t, kind, many)}</button>)}</div>
                <button type="button" className="quiet" onClick={restart}>{many ? 'Use different files' : 'Use a different file'}</button>
              </>
            )}
            {step.at === 'locked' && <Locked key={step.waiting[0].id} item={step.waiting[0]} onOpen={(item) => { const all = step.open.map((x) => (x.id === item.id ? item : x)), waiting = step.waiting.slice(1); if (waiting.length) setStep({ ...step, waiting, open: all }); else settle(all, step.adding); }}
              onSkip={step.open.length > 1 || step.adding ? () => { const all = step.open.filter((x) => x.id !== step.waiting[0].id), waiting = step.waiting.slice(1); if (waiting.length) setStep({ ...step, waiting, open: all }); else settle(all, step.adding); } : undefined} onBack={restart} />}
            {step.at === 'setup' && <Panel key={step.tool} tool={step.tool} items={items} kind={kind} run={useTool} back={() => setStep({ at: 'files' })} add={(f) => open(f, true)} change={setItems} swap={(tool) => setStep({ at: 'setup', tool })} />}
            {step.at === 'working' && (
              <>
                <h1 className="title huge" tabIndex={-1}>Changing shape</h1>
                <p className="lead">Making {step.name} on your device.</p>
                <div className={note.done === undefined ? 'bar waiting' : 'bar'} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={note.done === undefined ? undefined : Math.round(note.done * 100)}><div style={note.done === undefined ? undefined : { transform: `scaleX(${Math.max(0.02, note.done)})` }} /></div>
                <p className="doing" aria-live="polite">{note.text}</p>
                <button type="button" className="quiet" onClick={stop}>Stop</button>
              </>
            )}
            {step.at === 'done' && <Done made={step.made} saved={saved} touch={touch} save={() => save(step.made)} shared={() => setSaved(true)} again={() => { setPeek(null); setStep({ at: 'files' }); }} more={() => open([new File([step.made.blob], step.made.name)])} restart={restart} />}
            {step.at === 'failed' && (
              <>
                <h1 className="title big" tabIndex={-1}>That didn’t work.</h1>
                <p className="lead">{step.why}</p>
                <div className="actions">{items.length > 0 && <button type="button" className="main" onClick={() => setStep({ at: 'files' })}>Try something else</button>}<button type="button" className="quiet" onClick={restart}>Start with a new file</button></div>
              </>
            )}
            {step.at === 'unknown' && (
              <>
                <h1 className="title big" tabIndex={-1}>It can’t open {left.length > 1 ? 'these' : 'this one'}.</h1>
                <p className="lead">{left.some((f) => f.broken) ? `${list(left.map((f) => f.name))} ${left.length > 1 ? 'are' : 'is'} empty or damaged. If you downloaded ${left.length > 1 ? 'them' : 'it'}, try downloading again.` : <>{list(left.map((f) => f.name))} {left.length > 1 ? 'aren’t types' : 'isn’t a type'} of file Proteus knows. Everything it can open is <a href="#formats">listed further down the page</a>.</>}</p>
                <div className="actions"><Pick open={open}>Choose a different file</Pick></div>
              </>
            )}
          </div>
          {!room && <Shape shape={shape} caption={caption} className={step.at === 'files' || step.at === 'setup' ? 'optional' : ''} />}
        </section>
      </main>
      <About />
    </div>
  );
}

const Pick = ({ open, children }: { open: (f: File[]) => void; children: ReactNode }) => (
  <label className="main pick">{children}<input type="file" multiple onChange={(e) => { open([...e.target.files!]); e.target.value = ''; }} /></label>
);

function Front({ touch, open, sample }: { touch: boolean; open: (f: File[]) => void; sample: (file: string, name: string) => void }) {
  return (
    <>
      <h1 className="title giant" tabIndex={-1}>{touch ? 'Pick any file.' : 'Drop any file here.'}</h1>
      <p className="lead">Proteus shows you everything it can turn into. Pick one, and it changes shape.</p>
      <div className="begin"><Pick open={open}>Choose a file</Pick><span>It stays on your device. Nothing gets uploaded.</span></div>
      <p className="try">No file to hand? Try <button type="button" className="quiet" onClick={() => sample('report.pdf', 'Field trip report.pdf')}>a PDF</button>, <button type="button" className="quiet" onClick={() => sample('photo.heic', 'IMG_2041.heic')}>an iPhone photo</button> or <button type="button" className="quiet" onClick={() => sample('letter.docx', 'Field trip letter.docx')}>a Word document</button>.</p>
    </>
  );
}

function Picked({ items, kind, left }: { items: Item[]; kind: Kind; left: Left[] }) {
  const size = inWords(items.reduce((n, i) => n + i.size, 0));
  return (
    <>
      {items.length === 1 ? <p className="picked"><b>{items[0].name}</b> <span>{size}</span></p> : (
        <details className="picked"><summary><b>{items.length} {several[kind]}</b> <span>{size}</span></summary><ul>{items.map((i) => <li key={i.id}>{i.name} <span>{inWords(i.size)}</span></li>)}</ul></details>
      )}
      {left.length > 0 && <p className="note">Left out {list(left.map((f) => f.name))}, because Proteus can’t open {left.length > 1 ? 'them' : 'it'}.</p>}
      {items.some((i) => i.mended) && <p className="note">{items.length > 1 ? 'One of these PDFs' : 'This PDF'} is damaged. Proteus mended what it could, but check nothing’s missing.</p>}
    </>
  );
}

function Locked({ item, onOpen, onSkip, onBack }: { item: Item; onOpen: (i: Item) => void; onSkip?: () => void; onBack: () => void }) {
  const [password, setPassword] = useState(''), [wrong, setWrong] = useState(false), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const out = await read(item).then((b) => pdf.call('unlock', [b, password])).catch(() => null);
    setBusy(false);
    if (out) onOpen({ ...item, blob: new Blob([out as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), lock: 'removed' });
    else setWrong(true);
  };
  return (
    <form className="setup" onSubmit={(e) => { e.preventDefault(); if (password && !busy) void go(); }}>
      <h1 className="title big" tabIndex={-1}>It’s locked.</h1>
      <p className="lead">Type the password for {item.name} to open it. What you make from it won’t have a password, unless you add one.</p>
      <Field label="Password" wrong={wrong ? "That password didn’t open it. Capital letters matter." : ''}>{(id) => <input id={id} type="password" autoComplete="off" value={password} onChange={(e) => { setPassword(e.target.value); setWrong(false); }} />}</Field>
      <div className="actions"><button className="main" disabled={!password || busy}>Open it</button>{onSkip && <button type="button" className="quiet" onClick={onSkip}>Leave this one out</button>}<button type="button" className="quiet" onClick={onBack}>Use a different file</button></div>
    </form>
  );
}

function Done({ made, saved, touch, save, shared, again, more, restart }: { made: Made; saved: boolean; touch: boolean; save: () => void; shared: () => void; again: () => void; more: () => void; restart: () => void }) {
  const [copied, setCopied] = useState(false), file = new File([made.blob], made.name, { type: made.blob.type }), share = touch && navigator.canShare?.({ files: [file] });
  const smaller = made.before && made.blob.size < made.before ? Math.round((1 - made.blob.size / made.before) * 100) : 0;
  return (
    <>
      <h1 className="title huge" tabIndex={-1}>It’s ready.</h1>
      <p className="lead"><b>{made.name}</b> <span className="size">{inWords(made.blob.size)}</span></p>
      {made.before !== undefined && <p className="sum">{smaller > 0 ? `${smaller}% smaller. It was ${inWords(made.before)}.` : "It didn’t get any smaller."}</p>}
      {made.pieces > 1 && <p className="sum">{made.pieces} files, together in a ZIP.</p>}
      {made.notes.map((n) => <p key={n} className="note">{n}</p>)}
      {made.text !== undefined && <textarea className="words" aria-label="The words it read" readOnly rows={8} value={made.text} />}
      <div className="actions">
        {made.text !== undefined && <button type="button" className="main" onClick={async () => { try { await navigator.clipboard.writeText(made.text!); setCopied(true); } catch { document.querySelector<HTMLTextAreaElement>('.words')?.select(); } }}>{copied ? 'Copied' : 'Copy it'}</button>}
        <button type="button" className={made.text === undefined ? 'main' : 'quiet'} onClick={save}>{saved ? 'Save it again' : made.text === undefined ? 'Save it' : 'Save it as a text file'}</button>
        {share && <button type="button" className="quiet" onClick={() => { navigator.share({ files: [file] }).then(shared, () => {}); }}>Share it</button>}
        <button type="button" className="quiet" onClick={again}>Do something else with the original</button>
        {made.pieces === 1 && made.text === undefined && <button type="button" className="quiet" onClick={more}>Carry on with this one</button>}
        <button type="button" className="quiet" onClick={restart}>Start with a new file</button>
      </div>
    </>
  );
}

const rows: [string, string, string][] = [
  ['PDF', 'Including scans', 'Word, PowerPoint, Excel, JPG, PNG, WebP, TIFF, plain text, a web page, an ebook, Markdown'],
  ['Documents', 'DOCX, DOC, ODT, RTF', 'PDF, Word, OpenDocument, rich text, plain text, a web page, an ebook, Markdown'],
  ['Spreadsheets', 'XLSX, XLS, ODS, CSV', 'PDF, Excel, OpenDocument, CSV, a web page'],
  ['Slides', 'PPTX, PPT, ODP', 'PDF, PowerPoint, OpenDocument, JPG, PNG'],
  ['Photos and images', 'JPG, PNG, HEIC, WebP, AVIF, GIF, TIFF, BMP, SVG', 'PDF, JPG, PNG, WebP, AVIF, GIF, TIFF, BMP'],
  ['Ebooks and comics', 'EPUB, MOBI, FB2, CBZ', 'PDF, EPUB, plain text, a web page, JPG'],
  ['Text and web pages', 'TXT, Markdown, HTML', 'PDF, Word, an ebook, a web page, Markdown, plain text'],
];

/** Everything under the converter. It never changes, whatever's going on above. */
function About() {
  const [kept, setKept] = useState(false), [open, setOpen] = useState(false);
  useEffect(() => { if (import.meta.env.PROD) void navigator.serviceWorker?.ready.then(() => setKept(true)); }, []);
  // Links to a section scroll there without touching the address, or the browser's Back button would think it had left the file.
  useEffect(() => {
    const jump = (e: MouseEvent) => {
      const to = (e.target as Element).closest?.('a[href^="#"]')?.getAttribute('href'), section = to && document.querySelector<HTMLElement>(to);
      if (!section || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (to === '#formats') flushSync(() => setOpen(true)); // or it would lead to a list that's shut
      section.scrollIntoView();
      section.focus({ preventScroll: true });
    };
    if (location.hash === '#formats') setOpen(true);
    addEventListener('click', jump);
    return () => removeEventListener('click', jump);
  }, []);
  return (
    <>
      <section id="formats" tabIndex={-1} aria-label="What it can do">
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>
            <h2>What it can do</h2>
            <span>PDFs, documents, spreadsheets, slides, photos, ebooks and web pages</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16" /><path className="upright" d="M12 4v16" /></svg>
          </summary>
          <dl>
            {rows.map(([have, types, gets]) => <div key={have}><dt>{have}<small>{types}</small></dt><dd><i>turns into</i> {gets}</dd></div>)}
            <div><dt>Everyday PDF jobs</dt><dd>Join, split, reorder, rotate, crop, make smaller, sign, fill in forms, make scans searchable, black out text, add or remove a password, watermark, number the pages and strip hidden details.</dd></div>
            <div><dt>Everyday photo jobs</dt><dd>Make smaller, resize, crop, rotate, copy the text out and remove the location. Drop in a pile and it does them all at once.</dd></div>
          </dl>
        </details>
      </section>
      <section id="private" tabIndex={-1} aria-label="How it stays private">
        <h2>Turn your Wi-Fi off. It still works.</h2>
        <div>
          <p>Everything happens inside your browser, on your own device. There’s no upload, so there’s no copy of your file for anyone to keep, read or lose.</p>
          <p>Like any website, we can tell that someone visited the page. We can’t see your files, their names, or what’s in them.</p>
          <p className={kept ? 'kept yes' : 'kept'}>{kept ? 'This device has what it needs to work offline now.' : 'It needs the internet once, to fetch itself.'} Word, Excel and PowerPoint files use a bigger converter, about 50 MB, which is fetched the first time you need it.</p>
        </div>
      </section>
      <footer>
        <span>Free to use. No account, no ads.</span>
        <span><a href="https://github.com/ziaboy123/Proteus">Source code</a><a href={`${import.meta.env.BASE_URL}licences.txt`}>Licences</a><a href="/privacy">Privacy</a><a href="/">Part of daniyalzia.co.uk</a></span>
      </footer>
    </>
  );
}
