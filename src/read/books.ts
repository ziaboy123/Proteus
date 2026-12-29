import { strFromU8, unzipSync } from 'fflate';
import type { Block, Doc } from '../lib/doc.ts';
import { fromHtml, picture } from './html.ts';

const parse = (b: Uint8Array) => new DOMParser().parseFromString(strFromU8(b), 'text/xml');
const tags = (root: Document | Element, name: string) => [...root.getElementsByTagNameNS('*', name)];

/** Turns "../images/a.png" inside "OEBPS/text/one.xhtml" into "OEBPS/images/a.png". */
function follow(from: string, to: string) {
  const parts = from.split('/').slice(0, -1);
  for (const p of decodeURIComponent(to.split('#')[0]).split('/')) if (p === '..') parts.pop(); else if (p !== '.') parts.push(p);
  return parts.join('/');
}

export function fromEpub(bytes: Uint8Array, title: string): Doc {
  const files = unzipSync(bytes);
  if (files['META-INF/encryption.xml'] && /xmlenc#aes/.test(strFromU8(files['META-INF/encryption.xml']))) throw new Error('COPY_PROTECTED');
  const at = tags(parse(files['META-INF/container.xml']), 'rootfile')[0].getAttribute('full-path')!, book = parse(files[at]);
  const items = new Map(tags(book, 'item').map((i) => [i.getAttribute('id'), i])), blocks: Block[] = [];
  for (const ref of tags(book, 'itemref')) {
    const item = items.get(ref.getAttribute('idref')), href = item?.getAttribute('href');
    if (!href || item?.getAttribute('properties')?.includes('nav')) continue;
    const path = follow(at, href), page = files[path];
    if (page) blocks.push(...fromHtml(strFromU8(page), title, (src) => files[follow(path, src)]).blocks);
  }
  return { title: tags(book, 'title')[0]?.textContent?.trim() || title, blocks };
}

/** FictionBook is close to a web page already, so it's rewritten as one and read the same way. */
export function fromFb2(bytes: Uint8Array, title: string): Doc {
  const kind = strFromU8(bytes.subarray(0, 100)).match(/encoding=["']([\w-]+)/)?.[1] ?? 'utf-8';
  const book = new DOMParser().parseFromString(new TextDecoder(kind).decode(bytes).replace(/^<\?xml[^>]*\?>/, ''), 'text/xml');
  const pictures = new Map(tags(book, 'binary').map((b) => [b.getAttribute('id'), Uint8Array.from(atob((b.textContent ?? '').replace(/\s/g, '')), (c) => c.charCodeAt(0))]));
  const swap: Record<string, string> = { emphasis: 'em', strong: 'strong', strikethrough: 's', sup: 'sup', sub: 'sub', code: 'code', p: 'p', v: 'p', subtitle: 'h4', table: 'table', tr: 'tr', td: 'td', th: 'th', cite: 'blockquote', epigraph: 'blockquote', 'text-author': 'p' };
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const make = (node: Node, level: number): string => {
    if (node.nodeType === 3) return safe(node.textContent ?? '');
    if (node.nodeType !== 1) return '';
    const el = node as Element, inner = (l = level) => [...el.childNodes].map((c) => make(c, l)).join('');
    if (el.localName === 'section') return inner(level + 1);
    if (el.localName === 'title') return `<h${Math.min(6, Math.max(1, level))}>${tags(el, 'p').map((p) => [...p.childNodes].map((c) => make(c, level)).join('')).join('<br>')}</h${Math.min(6, Math.max(1, level))}>`;
    if (el.localName === 'image') return `<img src="${[...el.attributes].find((a) => a.localName === 'href')?.value ?? ''}">`;
    if (el.localName === 'empty-line') return '<br>';
    const tag = swap[el.localName];
    return tag ? `<${tag}>${inner()}</${tag}>` : inner();
  };
  const name = tags(book, 'book-title')[0]?.textContent?.trim() || title;
  return { ...fromHtml(tags(book, 'body').map((b) => make(b, 1)).join('<hr>'), name, (src) => pictures.get(src.replace(/^#/, ''))), title: name };
}

export function comicPages(bytes: Uint8Array): { name: string; data: Uint8Array }[] {
  return Object.entries(unzipSync(bytes))
    .filter(([name]) => /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(name) && !/(^|\/)(\._|__MACOSX)/.test(name))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([name, data]) => ({ name: name.split('/').pop()!, data }));
}

export const fromComic = (bytes: Uint8Array, title: string): Doc => ({ title, blocks: comicPages(bytes).flatMap((p) => picture(p.data) ?? []) });
