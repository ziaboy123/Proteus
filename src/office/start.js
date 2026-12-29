// Runs just before the Office converter's own worker. The page has already put its two big files in the browser's cache (see office.ts),
// so they're taken from there. Left to fetch them itself, it would sometimes download all 50 MB a second time.
{
  const ask = self.fetch.bind(self);
  self.fetch = async (what, how) => (/\.bin$/.test(what) && await self.caches?.match(what, { ignoreVary: true }).catch(() => undefined)) || ask(what, how);
}
importScripts('browser.worker.global.js');
