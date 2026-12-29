import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { engines } from './scripts/versions.mjs';
import { offline } from './vite.offline.ts';

// The page may only talk to its own site, so a file couldn't be sent anywhere else even by mistake.
// The web server sends the same headers when it's live. The Office engine needs the first two to run at all.
export const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// LibreOffice builds some of its code as it runs. Only its own worker is allowed to do that, never the page.
export const officeHeaders = {
  ...headers,
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
export const headersFor = (url: string) => (url.includes('/engines/office/') ? officeHeaders : headers);

// Cloudflare keeps copies of .bin files but not .wasm ones, so every visitor would be fetching those from the server.
const assetFileNames = (f: { names: string[] }) => `assets/[name]-[hash][extname]${f.names[0]?.endsWith('.wasm') ? '.bin' : ''}`;

export default defineConfig(({ mode }) => ({
  base: '/proteus/',
  define: { __ENGINES__: JSON.stringify(engines) },
  plugins: [react(), offline()],
  worker: { format: 'es', rollupOptions: { output: { assetFileNames } } },
  build: {
    outDir: mode === 'test' ? 'test-output/site' : 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: mode === 'test' ? { main: 'index.html', tests: 'tests/page.html' } : 'index.html', output: { assetFileNames } },
  },
  optimizeDeps: { exclude: ['mupdf', '@jsquash/webp', '@jsquash/avif'] },
  server: { headers: { 'Cross-Origin-Opener-Policy': headers['Cross-Origin-Opener-Policy'], 'Cross-Origin-Embedder-Policy': headers['Cross-Origin-Embedder-Policy'] } },
  preview: { headers },
}));
