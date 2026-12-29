import { useEffect, useState } from 'react';
import type { Shape as Kind } from '../formats.ts';

// How wide each letter of the name gets, as a percentage, for each shape a file can take.
const widths: Record<Kind, number[]> = {
  page: [120, 105, 95, 85, 95, 105, 120], photo: [65, 80, 105, 140, 105, 80, 65], slides: [150, 130, 110, 90, 78, 68, 58],
  sheet: [58, 68, 78, 90, 110, 130, 150], book: [75, 140, 70, 140, 70, 140, 75],
};

export function Name({ shape, onClick }: { shape: Kind | null; onClick: () => void }) {
  return (
    <a className="name" href={import.meta.env.BASE_URL} aria-label="Proteus, start again" onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); onClick(); } }}>
      {[...'Proteus'].map((letter, i) => <span key={i} aria-hidden="true" style={{ fontStretch: `${shape ? widths[shape][i] : 100}%` }}>{letter}</span>)}
    </a>
  );
}

const drawings: Record<Kind, { box: string; art: React.ReactNode }> = {
  page: { box: '0 0 208 272', art: <><path d="M28 40h92v14H28z" className="hot" /><path d="M28 78h152v7H28zM28 98h152v7H28zM28 118h128v7H28zM28 152h152v7H28zM28 172h152v7H28zM28 192h140v7H28zM28 212h84v7H28z" className="mid" /></> },
  photo: { box: '0 0 296 212', art: <><circle cx="214" cy="62" r="25" className="hot" /><path d="M0 212V150l70-56 72 62 44-30 110 86z" className="mid" /><path d="M0 212v-28l70-34 96 62z" className="pale" /></> },
  slides: { box: '0 0 316 178', art: <><path d="M26 28h120v14H26z" className="pale" /><path d="M26 58h84v7H26zM26 76h96v7H26zM26 94h70v7H26z" className="mid" /><path d="M182 152V98h26v54zM256 152V80h26v72z" className="mid" /><path d="M219 152V52h26v100z" className="hot" /></> },
  sheet: { box: '0 0 286 220', art: <><path d="M0 0h286v40H0z" className="mid" /><path d="M143 112h71v36h-71z" className="hot" /><path d="M0 76h286M0 112h286M0 148h286M0 184h286M72 0v220M143 0v220M214 0v220" className="line" /></> },
  book: { box: '0 0 188 264', art: <><path d="M0 0h24v264H0z" className="mid" /><path d="M52 58h104v13H52zM52 82h72v13H52z" className="pale" /><circle cx="104" cy="172" r="30" className="hot" /></> },
};

/** The drawing on the right. It changes shape with whatever the file is about to become. */
export function Shape({ shape, caption, className = '' }: { shape: Kind; caption: string; className?: string }) {
  return (
    <div className={`shape ${className}`} aria-hidden="true">
      <div className="stage">
        <div className={`morph to-${shape}`}><svg key={shape} viewBox={drawings[shape].box} preserveAspectRatio="none">{drawings[shape].art}</svg></div>
      </div>
      <p>{caption}</p>
    </div>
  );
}

const loop: [Kind, string][] = [['page', 'pdf'], ['photo', 'jpg'], ['slides', 'pptx'], ['sheet', 'xlsx'], ['book', 'epub'], ['page', 'docx']];

/** On the front page it cycles through the shapes, unless the visitor's device asks for less movement. */
export function useLoop(on: boolean): [Kind, string] {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    if (!on || still.matches) return;
    const timer = setInterval(() => { if (!document.hidden) setAt((n) => (n + 1) % loop.length); }, 2300);
    return () => clearInterval(timer);
  }, [on]);
  return loop[at];
}
