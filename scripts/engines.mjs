// Copies the heavy engines out of node_modules into public/, so this site serves them itself.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), from = (p) => path.join(root, 'node_modules', p), to = (p) => path.join(root, 'public/engines', p);
const office = '@matbee/libreoffice-converter', files = [
  ...['soffice.js', 'soffice.wasm', 'soffice.data', 'soffice.worker.js'].map((f) => [`${office}/wasm/${f}`, `office/${f}`]),
  [`${office}/dist/browser.worker.global.js`, 'office/browser.worker.global.js'],
  ['tesseract.js/dist/worker.min.js', 'ocr/worker.min.js'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((k) => [`tesseract.js-core/tesseract-core-${k}.wasm.js`, `ocr/tesseract-core-${k}.wasm.js`]),
  ...['eng', 'fra', 'deu', 'spa', 'ita', 'por', 'nld', 'pol'].map((l) => [`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `ocr/lang/${l}.traineddata.gz`]),
];
for (const [a, b] of files) {
  const target = to(b);
  if (fs.existsSync(target) && fs.statSync(target).size === fs.statSync(from(a)).size) continue;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(from(a), target);
}
