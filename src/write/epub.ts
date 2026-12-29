import { type Block, type Doc, type Picture, plain } from '../lib/doc.ts';
import { body, css, mime } from './text.ts';
import { HEAD, xml, zip } from './zip.ts';

/** A new chapter starts at each main heading, or every so often when there are none. */
function chapters(doc: Doc): { title: string; blocks: Block[] }[] {
  const heads = doc.blocks.filter((b) => b.kind === 'heading'), top = Math.min(...heads.map((b) => b.level));
  const level = heads.filter((b) => b.level === top).length > 1 ? top : top + 1;
  const out: { title: string; blocks: Block[] }[] = [{ title: doc.title, blocks: [] }];
  for (const b of doc.blocks) {
    const now = out[out.length - 1];
    if (b.kind === 'heading' && b.level <= level && now.blocks.length) out.push({ title: plain(b.runs).slice(0, 120), blocks: [b] });
    else if (!heads.length && now.blocks.length >= 250) out.push({ title: `Part ${out.length + 1}`, blocks: [b] });
    else {
      if (b.kind === 'heading' && !now.blocks.length) now.title = plain(b.runs).slice(0, 120);
      now.blocks.push(b);
    }
  }
  return out;
}

export function toEpub(doc: Doc): Uint8Array<ArrayBuffer> {
  const pictures: Record<string, Picture> = {}, list = chapters(doc), id = `urn:uuid:${crypto.randomUUID()}`;
  const page = (title: string, inner: string) => `${HEAD}<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en"><head><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>
${inner}
</body></html>`;
  const files: Record<string, string> = {};
  list.forEach((c, i) => {
    files[`OEBPS/chapter-${i + 1}.xhtml`] = page(c.title, `<section>${body(c.blocks, (p) => {
      const name = `picture-${Object.keys(pictures).length + 1}.${p.type}`;
      pictures[name] = p;
      return `<img src="${name}" alt="${xml(p.alt ?? '')}"/>`;
    })}</section>`);
  });
  const links = list.map((c, i) => `<li><a href="chapter-${i + 1}.xhtml">${xml(c.title)}</a></li>`).join('');
  return zip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': `${HEAD}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'OEBPS/book.opf': `${HEAD}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${id}</dc:identifier><dc:title>${xml(doc.title)}</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>${list.map((_, i) => `<item id="c${i + 1}" href="chapter-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}${Object.entries(pictures).map(([n, p], i) => `<item id="p${i + 1}" href="${n}" media-type="${mime[p.type]}"/>`).join('')}</manifest><spine toc="ncx">${list.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`,
    'OEBPS/nav.xhtml': page('Contents', `<nav epub:type="toc"><h1>Contents</h1><ol>${links}</ol></nav>`),
    'OEBPS/toc.ncx': `${HEAD}<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${id}"/></head><docTitle><text>${xml(doc.title)}</text></docTitle><navMap>${list.map((c, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="chapter-${i + 1}.xhtml"/></navPoint>`).join('')}</navMap></ncx>`,
    'OEBPS/style.css': css.replace(/^body\{[^}]*\}/, 'body{margin:0 .6em;line-height:1.5}'),
    ...files,
    ...Object.fromEntries(Object.entries(pictures).map(([n, p]) => [`OEBPS/${n}`, p.data])),
  });
}
