// Writes public/licences.txt: everything this site is built from, and the licence each part came with.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages;
const line = '-'.repeat(78), texts = new Map(), named = [];
/** The address MuPDF's package gives for itself asks for a password. */
const better = { mupdf: 'https://github.com/ArtifexSoftware/mupdf' };

for (const [where, pack] of Object.entries(lock)) {
  const name = where.split('node_modules/').pop();
  if (!where || pack.dev || pack.optional || name.startsWith('@types/') || name === 'undici-types') continue;
  const folder = path.join(root, where), about = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const link = better[name] ?? (about.repository?.url ?? about.repository ?? about.homepage ?? '').replace(/^git\+|^git:\/\/|\.git$/g, '').replace(/^github:/, 'https://github.com/').replace(/^(?=[\w-]+\/[\w-]+$)/, 'https://github.com/').replace(/^github\.com/, 'https://github.com');
  const file = fs.readdirSync(folder).find((f) => /^licen[cs]e/i.test(f)), title = `${name} ${pack.version} (${pack.license})`;
  named.push(`${title}\n  ${link}`);
  if (!file) continue;
  const text = fs.readFileSync(path.join(folder, file), 'utf8').replace(/\r/g, '').trim();
  texts.set(text, [...(texts.get(text) ?? []), title]);
}

const page = `PROTEUS
https://daniyalzia.co.uk/proteus/

Proteus is free software under the GNU Affero General Public License, version 3
or later. Its source code, and how to build it, is at:
https://github.com/ziaboy123/Proteus

It stands on a lot of other people's work. Thank you to all of them.

${line}
THE BIG ENGINES
${line}

MuPDF, by Artifex Software (AGPL-3.0-or-later)
  Opens, draws and edits PDFs.
  https://mupdf.com
  Source: https://github.com/ArtifexSoftware/mupdf

LibreOffice, by The Document Foundation and its contributors (MPL-2.0)
  Converts Word, Excel and PowerPoint files. Compiled for browsers by the
  @matbee/libreoffice-converter project. It includes other open source code and
  fonts, each under its own licence, listed at:
  https://www.libreoffice.org/licenses/
  Source: https://github.com/matbeedotcom/libreoffice-document-converter
          https://git.libreoffice.org/core
  Licence: https://www.mozilla.org/MPL/2.0/

Tesseract, by its contributors (Apache-2.0), with Leptonica (BSD-2-Clause)
  Reads the words off scans and photos. The language files are Apache-2.0.
  https://github.com/tesseract-ocr/tesseract
  https://github.com/tesseract-ocr/tessdata_best

libheif and libde265, by struktur AG (LGPL-3.0)
  Open iPhone photos.
  https://github.com/strukturag/libheif
  https://github.com/strukturag/libde265

libavif and libaom, by the Alliance for Open Media (BSD-2-Clause, with the
  AOM patent licence)
  Read and write AVIF pictures.
  https://github.com/AOMediaCodec/libavif
  https://aomedia.googlesource.com/aom

libwebp, by Google (BSD-3-Clause)
  Reads and writes WebP pictures.
  https://chromium.googlesource.com/webm/libwebp

${line}
EVERY PACKAGE
${line}

${named.join('\n\n')}

${[...texts].map(([text, who]) => `${line}\n${who.join('\n')}\n${line}\n\n${text}`).join('\n\n')}
`;
fs.writeFileSync(path.join(root, 'public/licences.txt'), page);
