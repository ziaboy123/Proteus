// Keeps the page and its converters on the device, so Proteus works with the internet off.
// It never sees your files. They're opened inside the page and aren't requests, so they don't pass through here.
const PAGE = 'proteus-page-__PAGE__', ENGINES = '__ENGINES__', FILES = '__FILES__';

self.addEventListener('install', (e) => e.waitUntil(caches.open(PAGE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'no-cache' }))))));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('proteus-') && name !== PAGE && name !== ENGINES) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), base = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  // The page itself comes fresh when there's internet, so a fix reaches everyone straight away.
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).catch(async () => (await caches.match(base.href, { cacheName: PAGE })) ?? Response.error()));
  const file = url.pathname.slice(base.pathname.length), engine = file.startsWith('engines/');
  if (/^engines\/office\/.*\.bin$/.test(file)) return; // the page keeps these two itself, as they come down (office.ts)
  if (!engine && !file.startsWith('assets/')) return e.respondWith(fetch(e.request).catch(async () => (await caches.match(e.request, { cacheName: PAGE })) ?? Response.error()));
  e.respondWith((async () => {
    const kept = await caches.match(e.request, { ignoreVary: true });
    if (kept) return kept;
    const fresh = await fetch(e.request);
    if (engine && fresh.status === 200) {
      const copy = fresh.clone();
      e.waitUntil(caches.open(ENGINES).then((c) => c.put(e.request, copy)).catch(() => {})); // no room left: it still works, it just isn't kept
    }
    return fresh;
  })());
});
