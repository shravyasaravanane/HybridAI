/* Tandem Notes service worker (generated at build time by vite.config.ts).
 * Precaches the whole build (website, app, fonts, icons) so both / and /app/
 * load in airplane mode right after the first visit. Gemini Nano and the
 * Firestore offline cache then keep the app usable offline.
 * Never touches cross-origin traffic (Firebase / Google APIs). */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `tandem-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tandem-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const shellFor = (path) => (path === '/app' || path.startsWith('/app/') ? '/app/index.html' : '/index.html');

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages: network first (fresh content online), cached shell offline.
  if (req.mode === 'navigate') {
    const shell = shellFor(url.pathname);
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(shell, copy));
          }
          return res;
        })
        .catch(() => caches.match(shell).then((hit) => hit || caches.match('/index.html'))),
    );
    return;
  }

  // Hashed assets, fonts, icons: cache first, then network (and remember it).
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
