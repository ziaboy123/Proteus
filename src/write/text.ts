// Doc to web page, Markdown and plain text.
import { type Block, type Doc, type Picture, plain, type Run } from '../lib/doc.ts';
import { xml } from './zip.ts';

export const mime: Record<Picture['type'], string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

function base64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
}

export const safeLink = (href?: string) => (href && /^(https?:|mailto:|tel:|#)/i.test(href) ? href : undefined);

const runHtml = (r: Run) => {
  let s = xml(r.text).replace(/\n/g, '<br/>');
  if (r.code) s = `<code>${s}</code>`;
  if (r.strike) s = `<s>${s}</s>`;
  if (r.raise) s = `<${r.raise}>${s}</${r.raise}>`;
  if (r.italic) s = `<em>${s}</em>`;
  if (r.bold) s = `<strong>${s}</strong>`;
  const href = safeLink(r.href);
  return href ? `<a href="${xml(href)}">${s}</a>` : s;
};
const runsHtml = (runs: Run[]) => runs.map(runHtml).join('');

export function body(blocks: Block[], picture: (p: Picture) => string): string {
  const out: string[] = [], open: string[] = [];
  const shut = (to: number) => { while (open.length > to) out.push(`</li></${open.pop()}>`); };
  for (const b of blocks) {
    if (b.kind === 'item') {
      const tag = b.ordered ? 'ol' : 'ul', depth = Math.min(b.depth, open.length);
      shut(depth + 1);
      if (open.length === depth + 1 && open[depth] !== tag) shut(depth);
      if (open.length === depth + 1) out.push('</li><li>');
      else { out.push(`<${tag}${b.ordered && b.start && b.start > 1 ? ` start="${b.start}"` : ''}><li>`); open.push(tag); }
      out.push(runsHtml(b.runs));
      continue;
    }
    shut(0);
    const align = 'align' in b && b.align ? ` style="text-align:${b.align}"` : '';
    // Bold on a whole heading says nothing the heading doesn't already.
    if (b.kind === 'heading') out.push(`<h${b.level}${align}>${runsHtml(b.runs.map((r) => ({ ...r, bold: undefined })))}</h${b.level}>`);
    else if (b.kind === 'para') out.push(`<p${align}>${runsHtml(b.runs)}</p>`);
    else if (b.kind === 'quote') out.push(`<blockquote><p>${runsHtml(b.runs)}</p></blockquote>`);
    else if (b.kind === 'code') out.push(`<pre><code>${xml(b.text)}</code></pre>`);
    else if (b.kind === 'rule') out.push('<hr/>');
    else if (b.kind === 'image') out.push(`<p>${picture(b)}</p>`);
    else if (b.kind === 'table') out.push(`<table>${b.rows.map((row, i) => `<tr>${row.map((c) => { const t = b.head && !i ? 'th' : 'td'; return `<${t}>${runsHtml(b.head && !i ? c.map((r) => ({ ...r, bold: undefined })) : c)}</${t}>`; }).join('')}</tr>`).join('')}</table>`);
  }
  shut(0);
  return out.join('\n');
}

export const css = `body{max-width:42em;margin:2em auto;padding:0 1.2em;font:1.05em/1.6 Georgia,serif;color:#1a1a1a;background:#fff}h1,h2,h3,h4,h5,h6{font-family:system-ui,sans-serif;line-height:1.25;margin:1.6em 0 .5em}img{max-width:100%;height:auto}table{border-collapse:collapse;margin:1.2em 0}th,td{border:1px solid #bbb;padding:.35em .7em;text-align:left;vertical-align:top}pre{overflow:auto;background:#f4f4f4;padding:1em}code{font-family:ui-monospace,Menlo,monospace;font-size:.92em}blockquote{margin:1em 0;padding-left:1em;border-left:3px solid #ccc}`;

export const toHtml = (doc: Doc) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(doc.title)}</title>
<style>${css}</style>
</head>
<body>
${body(doc.blocks, (p) => `<img src="data:${mime[p.type]};base64,${base64(p.data)}" width="${Math.round(p.width * 1.333)}" alt="${xml(p.alt ?? '')}">`)}
</body>
</html>
`;

/** Keeps the numbers going down a list, and starts again when the kind of list changes. */
function count(counts: number[], b: Extract<Block, { kind: 'item' }>) {
  counts.length = b.depth + 1;
  counts[b.depth] = b.ordered ? (counts[b.depth] || (b.start ?? 1) - 1) + 1 : 0;
}

const runMd = (r: Run) => {
  if (!r.text.trim()) return r.text;
  const [, before, words, after] = r.text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  let s = r.code ? `\`${words}\`` : words.replace(/([\\`*_[\]<>])/g, '\\$1');
  if (r.italic) s = `*${s}*`;
  if (r.bold) s = `**${s}**`;
  if (r.strike) s = `~~${s}~~`;
  const href = safeLink(r.href);
  return before + (href ? `[${s}](${href.replace(/[()\s]/g, encodeURIComponent)})` : s) + after;
};
const runsMd = (runs: Run[]) => runs.map(runMd).join('').replace(/\n/g, '  \n');

export function toMarkdown(doc: Doc): { text: string; pictures: Record<string, Uint8Array> } {
  const pictures: Record<string, Uint8Array> = {}, parts: string[] = [], counts: number[] = [];
  let last = '';
  for (const b of doc.blocks) {
    if (b.kind !== 'item') counts.length = 0;
    let s = '';
    if (b.kind === 'heading') s = `${'#'.repeat(b.level)} ${runsMd(b.runs.map((r) => ({ ...r, bold: undefined })))}`;
    else if (b.kind === 'para') s = runsMd(b.runs).replace(/^(\d+)([.)] )/, '$1\\$2').replace(/^([#+-] )/, '\\$1');
    else if (b.kind === 'item') {
      count(counts, b);
      s = `${'   '.repeat(b.depth)}${b.ordered ? `${counts[b.depth]}.` : '-'} ${runsMd(b.runs)}`;
    } else if (b.kind === 'quote') s = `> ${runsMd(b.runs)}`;
    else if (b.kind === 'code') s = `\`\`\`\n${b.text}\n\`\`\``;
    else if (b.kind === 'rule') s = '---';
    else if (b.kind === 'image') {
      const name = `pictures/picture-${Object.keys(pictures).length + 1}.${b.type}`;
      pictures[name] = b.data;
      s = `![${b.alt ?? ''}](${name})`;
    } else if (b.kind === 'table') {
      const rows = b.rows.map((r) => `| ${r.map((c) => runsMd(c).replace(/\|/g, '\\|').replace(/\s*\n/g, ' ')).join(' | ')} |`);
      s = [rows[0], `|${b.rows[0].map(() => ' --- |').join('')}`, ...rows.slice(1)].join('\n');
    }
    if (!s) continue;
    parts.push((parts.length ? (b.kind === 'item' && last === 'item' ? '\n' : '\n\n') : '') + s);
    last = b.kind;
  }
  return { text: parts.join('') + '\n', pictures };
}

export function toText(doc: Doc): string {
  const parts: string[] = [], counts: number[] = [];
  let last = '';
  for (const b of doc.blocks) {
    if (b.kind !== 'item') counts.length = 0;
    let s = '';
    if (b.kind === 'item') {
      count(counts, b);
      s = `${'  '.repeat(b.depth)}${b.ordered ? `${counts[b.depth]}.` : '-'} ${plain(b.runs)}`;
    } else if ('runs' in b) s = plain(b.runs);
    else if (b.kind === 'code') s = b.text;
    else if (b.kind === 'table') {
      const cells = b.rows.map((r) => r.map((c) => plain(c).replace(/\s+/g, ' ')));
      const widths = cells[0].map((_, i) => Math.min(40, Math.max(...cells.map((r) => r[i]?.length ?? 0))));
      s = cells.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
    }
    if (!s) continue;
    parts.push((parts.length ? (b.kind === 'item' && last === 'item' ? '\n' : '\n\n') : '') + s);
    last = b.kind;
  }
  return parts.join('') + '\n';
}
