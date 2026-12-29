// Puts compressed copies beside the files worth compressing, so the web server doesn't do it again for every visitor.
// The big .bin files get a brotli copy as well. That's slow to make but much smaller, so it's kept for the next build.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '../dist'), kept = path.resolve(import.meta.dirname, '../node_modules/.cache/proteus');
fs.mkdirSync(kept, { recursive: true });

function brotli(data) {
  const copy = path.join(kept, `${createHash('sha256').update(data).digest('hex')}.br`);
  if (!fs.existsSync(copy)) fs.writeFileSync(copy, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }));
  return fs.readFileSync(copy);
}

let before = 0, after = 0;
for (const name of fs.readdirSync(root, { recursive: true })) {
  if (!/\.(js|css|html|svg|txt|bin|webmanifest)$/.test(name)) continue;
  const file = path.join(root, name), data = fs.readFileSync(file);
  if (data.length < 1000) continue;
  const copies = { gz: gzipSync(data, { level: 9 }) };
  if (copies.gz.length > data.length * 0.95) continue;
  if (name.endsWith('.bin')) copies.br = brotli(data);
  for (const [ending, small] of Object.entries(copies)) fs.writeFileSync(`${file}.${ending}`, small);
  before += data.length;
  after += (copies.br ?? copies.gz).length;
}
console.log(`Compressed ${(before / 1e6).toFixed(0)} MB to ${(after / 1e6).toFixed(0)} MB.`);
