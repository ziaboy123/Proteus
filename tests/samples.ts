// Makes the files the tests use. Nothing here is a real document.
import * as mupdf from 'mupdf';
import { join } from '../src/pdf/edit.ts';
import { photosToPdf, toPdf } from '../src/pdf/render.ts';

const quiet = () => {};
const text = (s: string) => new TextEncoder().encode(s);

export const REPORT = `<html><head><title>Harbour survey</title><style>@page{margin:60px}body{font-family:serif;font-size:12px}h1{font-size:26px}h2{font-size:18px}td,th{border:1px solid #888;padding:4px 14px}</style></head><body>
<h1>Harbour survey</h1><p>The <b>north wall</b> was checked on <i>12 March</i> and found to be sound. This paragraph is long enough to wrap on to a second line, which shows whether lines are joined back together. More is at <a href="https://example.com/report">the full report</a>.</p>
<h2>Findings</h2><ul><li>Two loose stones near the steps</li><li>Rope worn on mooring four</li></ul><ol><li>Order new rope</li><li>Book the diver</li></ol>
<table><tr><th>Mooring</th><th>Depth</th><th>State</th></tr><tr><td>One</td><td>4.2</td><td>Good</td></tr><tr><td>Two</td><td>1,250</td><td>Good</td></tr><tr><td>Four</td><td>3.9</td><td>Replace rope</td></tr></table>
<p>Checked by A. Example.</p><!--next--><h2>Second page</h2><p>The secret word is Kingfisher and it appears once here.</p><!--next--><h2>Third page</h2><p>This is the last one.</p></body></html>`;

export const report = () => {
  const [head, rest] = REPORT.split('<body>'), parts = rest.split('<!--next-->');
  return join(parts.map((p) => ({ bytes: toPdf(text(`${head}<body>${p}</body></html>`), 'report.html', 'page', '', quiet).pdf, title: 'Survey' })), quiet);
};

/** A photo with a made-up camera, date and place hidden inside it, lying on its side. */
export function photo(): Uint8Array {
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 1600, 1200], false), px = pix.getPixels();
  for (let y = 0, i = 0; y < 1200; y++) for (let x = 0; x < 1600; x++) { px[i++] = (x * 255) / 1600; px[i++] = (y * 255) / 1200; px[i++] = (x * y) % 200; }
  const jpg = pix.asJPEG(95), exif: number[] = [];
  const u16 = (n: number) => exif.push(n >> 8, n & 255), u32 = (n: number) => { u16(n >>> 16); u16(n & 65535); };
  const entry = (tag: number, type: number, count: number, value: number, short = false) => { u16(tag); u16(type); u32(count); if (short) { u16(value); u16(0); } else u32(value); };
  exif.push(0x4d, 0x4d); u16(42); u32(8);
  u16(3); entry(0x0110, 2, 12, 50); entry(0x0112, 3, 1, 6, true); entry(0x8825, 4, 1, 62); u32(0);
  exif.push(...text('TestCam 900\0'));
  u16(2); entry(1, 2, 2, 0x4e000000); entry(3, 2, 2, 0x57000000); u32(0);
  const head = [0xff, 0xe1, 0, 0, ...text('Exif\0\0'), ...exif];
  head[2] = (head.length - 2) >> 8; head[3] = (head.length - 2) & 255;
  const out = new Uint8Array(jpg.length + head.length);
  out.set(jpg.subarray(0, 2)); out.set(head, 2); out.set(jpg.subarray(2), 2 + head.length);
  return out;
}

export const scan = () => {
  const page = mupdf.Document.openDocument(report(), 'a.pdf').loadPage(0), z = 200 / 72;
  return photosToPdf([new Uint8Array(page.toPixmap(mupdf.Matrix.scale(z, z), mupdf.ColorSpace.DeviceRGB, false).asJPEG(80))], quiet);
};

/** One name in every place a PDF can keep it: written different ways, past the crop, on a layer that's switched off, and in the parts that never show. */
export function named(): Uint8Array {
  const doc = new mupdf.PDFDocument(), name = (s: string) => doc.newName(s), words = (s: string) => doc.newString(s), line = (y: number, s: string) => `BT /F 12 Tf 50 ${y} Td (${s}) Tj ET`;
  const font = doc.addObject({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('Helvetica'), Encoding: name('WinAnsiEncoding') }), layer = doc.addObject({ Type: name('OCG'), Name: words('Draft') });
  const drawing = [
    line(800, 'Statement by Kingfisher'), line(780, 'KINGFISHER, 4 Elm Road'), line(760, 'kingfisher@example.com'),
    '/Span <</ActualText (Kingfisher)>> BDC', line(740, 'Kingfisher'), 'EMC /Span /Tag BDC', line(720, 'Kingfisher'), 'EMC /OC /Draft BDC', line(700, 'Kingfisher, in the first draft'), 'EMC',
    line(680, 'Mrs O\\222Brien and Ren\\351e Smith\\226Jones'), line(660, 'Nothing to hide here'), line(30, 'Kingfisher, past the edge'),
  ].join('\n');
  doc.insertPage(-1, doc.addPage([0, 0, 595, 842], 0, { Font: { F: font }, Properties: { Draft: layer, Tag: doc.addObject({ ActualText: words('Kingfisher') }) } }, drawing));
  const sheet = doc.findPage(0), box = doc.addObject({ Type: name('Annot'), Subtype: name('Widget'), FT: name('Tx'), F: 4, P: sheet, T: words('name'), V: words('Kingfisher'), DA: words('/F 12 Tf 0 g'), Rect: [50, 400, 300, 424] });
  const root = doc.getTrailer().get('Root'), about = doc.addEmbeddedFile('kingfisher.txt', 'text/plain', text('All about Kingfisher'), new Date(), new Date(), false);
  sheet.put('CropBox', [0, 60, 595, 842]);
  sheet.put('Annots', [box]);
  sheet.put('AF', [about]);
  root.put('AF', [about]);
  root.put('Names', { Dests: { Names: [words('kingfisher'), [sheet, name('Fit')]] } });
  root.put('OCProperties', { OCGs: [layer], D: { OFF: [layer] } });
  root.put('AcroForm', { Fields: [box], DR: { Font: { F: font } }, DA: words('/F 12 Tf 0 g'), XFA: doc.addStream('<name>Kingfisher</name>', {}) });
  root.put('StructTreeRoot', { Type: name('StructTreeRoot'), K: doc.addObject({ Type: name('StructElem'), S: name('Figure'), Alt: words('Kingfisher by the river') }) });
  doc.insertEmbeddedFile('kingfisher.txt', about);
  doc.outlineIterator().insert({ title: 'Statement by Kingfisher', uri: '#page=1', open: true });
  const page = doc.loadPage(0), note = page.createAnnotation('FreeText');
  note.setRect([300, 200, 540, 230]);
  note.setContents('Ask Kingfisher');
  note.update();
  page.createLink([50, 70, 220, 90], 'mailto:kingfisher@example.com');
  for (const w of page.getWidgets()) w.update();
  return new Uint8Array(doc.saveToBuffer('').asUint8Array());
}

export function form(): Uint8Array {
  const doc = new mupdf.PDFDocument(), font = doc.addSimpleFont(new mupdf.Font('Helvetica'), 'Latin');
  const page = doc.insertPage(-1, doc.addPage([0, 0, 400, 300], 0, { Font: { F: font } }, 'BT /F 12 Tf 30 250 Td (Name) Tj 0 -40 Td (Member) Tj 0 -40 Td (Boat) Tj ET')) ?? doc.findPage(0);
  const name = (s: string) => doc.newName(s), box = (d: object) => doc.addObject({ Type: name('Annot'), Subtype: name('Widget'), P: page, F: 4, DA: doc.newString('/F 12 Tf 0 g'), ...d });
  const tick = (show: string) => doc.addStream(show, { Type: name('XObject'), Subtype: name('Form'), BBox: [0, 0, 16, 16] });
  const list = [
    box({ FT: name('Tx'), T: doc.newString('name'), Rect: [100, 244, 300, 264] }),
    box({ FT: name('Btn'), T: doc.newString('member'), Rect: [100, 206, 116, 222], AS: name('Off'), V: name('Off'), AP: { N: { Yes: tick('0 g 3 3 10 10 re f'), Off: tick('') } } }),
    box({ FT: name('Ch'), Ff: 131072, T: doc.newString('boat'), Rect: [100, 164, 300, 184], Opt: [doc.newString('Dinghy'), doc.newString('Trawler')] }),
  ];
  page.put('Annots', list);
  doc.getTrailer().get('Root').put('AcroForm', { Fields: list, DR: { Font: { F: font } }, DA: doc.newString('/F 12 Tf 0 g') });
  return new Uint8Array(doc.saveToBuffer('').asUint8Array());
}
