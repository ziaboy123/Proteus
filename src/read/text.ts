import type { Block, Doc } from '../lib/doc.ts';
import { fromHtml } from './html.ts';

/** Most text is UTF-8. Older Windows files often aren't, so try that before showing the wrong letters. */
export function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

export function fromText(text: string, title: string): Doc {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()), full = lines.filter((l) => l.length > 45);
  // Text wrapped by hand has most of its lines about the same length, and those belong back together.
  const wrapped = full.length > 4 && full.length > lines.filter(Boolean).length * 0.5 && Math.max(...full.map((l) => l.length)) <= 100;
  const blocks: Block[] = [];
  for (const part of lines.join('\n').split(/\n{2,}/)) {
    const own = part.replace(/^\n+|\n+$/g, '');
    if (!own.trim()) continue;
    if (/ {3,}\S|\t\S|[│┃─═+|]{2,}/.test(own.replace(/^\s+/, ''))) blocks.push({ kind: 'code', text: own });
    else blocks.push({ kind: 'para', runs: [{ text: wrapped ? own.replace(/\s*\n\s*/g, ' ').trim() : own }] });
  }
  return { title, blocks };
}

export async function fromMarkdown(text: string, title: string): Promise<Doc> {
  const { marked } = await import('marked');
  const doc = fromHtml(await marked.parse(text.replace(/^---\n[\s\S]*?\n---\n/, ''), { gfm: true }), title), first = doc.blocks[0];
  return { ...doc, title: first?.kind === 'heading' ? first.runs.map((r) => r.text).join('') : title };
}
