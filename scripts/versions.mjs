// The engines are kept by browsers for a year, so their address changes with their version.
import fs from 'node:fs';
import path from 'node:path';

const pack = (p) => path.resolve(import.meta.dirname, '../node_modules', p), version = (p) => JSON.parse(fs.readFileSync(pack(`${p}/package.json`), 'utf8')).version;
const size = (f) => fs.statSync(pack(`@matbee/libreoffice-converter/wasm/${f}`)).size;

export const engines = {
  office: `engines/office/${version('@matbee/libreoffice-converter')}/`,
  ocr: `engines/ocr/${version('tesseract.js')}/`,
  officeSizes: { 'soffice.wasm.bin': size('soffice.wasm'), 'soffice.data.bin': size('soffice.data') },
};
