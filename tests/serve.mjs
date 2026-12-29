// A small web server that sends the same rules as the live one.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const { headers, headersFor } = await import('../vite.config.ts');
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };

export async function serve(site, samples) {
  const missing = new Set(), asked = [];
  const server = http.createServer((q, r) => {
    const url = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    asked.push(url);
    const file = samples && url.startsWith('/samples/') ? path.join(samples, path.basename(url)) : path.join(site, url.replace(/^\/proteus\//, '') || 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { missing.add(url); r.writeHead(404, headers); return r.end(); }
    r.writeHead(200, { ...headersFor(url), 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  return { server, missing, asked, base: `http://127.0.0.1:${server.address().port}` };
}
