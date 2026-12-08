// Makes the app work offline. Online, it always tries for the newest version first,
// so an update on the web page reaches the phone without reinstalling.
const CACHE = 'musia-20';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'fonts/Bravura.woff2',
  'js/app.js', 'js/audio.js', 'js/chords.js', 'js/cloud-config.js', 'js/cloud.js', 'js/detector.js', 'js/engine.js', 'js/features.js', 'js/fingers.js', 'js/falling.js', 'js/importers.js',
  'js/instrument.js', 'js/lesson.js', 'js/library.js', 'js/midi.js', 'js/model.js', 'js/pdf-notes.js', 'js/pdf-shapes.js', 'js/pictures.js', 'js/formats.js', 'js/scroll.js', 'js/sheet.js', 'js/songs.js', 'js/spectrum.js', 'js/store.js', 'js/worklet.js', 'songs.json',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (/^(musia|fermata)-/.test(k) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    if (saved && /\.(woff2|png)$/.test(new URL(e.request.url).pathname)) return saved;
    const fresh = fetch(e.request).then((r) => {
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    });
    if (!saved) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    const slow = new Promise((ok) => setTimeout(() => ok(saved), 2000));
    return Promise.race([fresh.then((r) => (r.ok ? r : saved)).catch(() => saved), slow]);
  })());
});
