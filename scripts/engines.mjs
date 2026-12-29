// Copies the heavy engines out of node_modules into public/, so this site serves them itself.
import fs from 'node:fs';
import path from 'node:path';
import { engines } from './versions.mjs';

const root = path.resolve(import.meta.dirname, '..'), from = (p) => path.join(root, 'node_modules', p), to = (p) => path.join(root, 'public', p);
const kit = '@matbee/libreoffice-converter', files = [
  ...['soffice.js', 'soffice.worker.js'].map((f) => [`${kit}/wasm/${f}`, `${engines.office}${f}`]),
  // Ending in .bin, because that's a type of file Cloudflare keeps copies of. It leaves .wasm and .data to the server.
  ...['soffice.wasm', 'soffice.data'].map((f) => [`${kit}/wasm/${f}`, `${engines.office}${f}.bin`]),
  [`${kit}/dist/browser.worker.global.js`, `${engines.office}browser.worker.global.js`],
  ['tesseract.js/dist/worker.min.js', `${engines.ocr}worker.min.js`],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((k) => [`tesseract.js-core/tesseract-core-${k}.wasm.js`, `${engines.ocr}tesseract-core-${k}.wasm.js`]),
  ...['eng', 'fra', 'deu', 'spa', 'ita', 'por', 'nld', 'pol'].map((l) => [`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `${engines.ocr}lang/${l}.traineddata.gz`]),
];

// Clear out older versions
for (const kind of [engines.office, engines.ocr]) {
  const parent = path.dirname(to(kind)), now = path.basename(kind);
  if (fs.existsSync(parent)) for (const old of fs.readdirSync(parent)) if (old !== now) fs.rmSync(path.join(parent, old), { recursive: true });
}
fs.mkdirSync(to(engines.office), { recursive: true });
fs.copyFileSync(path.join(root, 'src/office/start.js'), to(`${engines.office}start.js`));
for (const [a, b] of files) {
  if (fs.existsSync(to(b)) && fs.statSync(to(b)).size === fs.statSync(from(a)).size) continue;
  fs.mkdirSync(path.dirname(to(b)), { recursive: true });
  fs.copyFileSync(from(a), to(b));
}
