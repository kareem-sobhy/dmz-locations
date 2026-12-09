// Service worker: lets the installed app open without signal.
// - App files: network first, fall back to the saved copy.
// - Map tiles you have already viewed: saved copy first (up to ~3000 tiles).
// The cache is named after js/version.js, so a new version always starts with fresh files.
importScripts('js/version.js');
const APP_CACHE = 'dmz-app-' + (self.APP_VERSION || '0');
const TILE_CACHE = 'dmz-tiles-v2';
const MAX_TILES = 3000;
const APP_FILES = ['./', 'index.html', 'js/version.js', 'css/style.css', 'js/app.js', 'js/store.js', 'js/tickets.js', 'js/team.js', 'js/route.js', 'js/firebase-config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(APP_FILES.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![APP_CACHE, TILE_CACHE].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const isTile = (url) => /tile\.opentopomap\.org|tile\.openstreetmap\.org|arcgisonline\.com\/ArcGIS\/rest\/services/.test(url);
const isFirebaseApi = (url) => /firestore\.googleapis\.com|identitytoolkit|securetoken|googleapis\.com\/identity/.test(url);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || isFirebaseApi(req.url)) return;

  if (isTile(req.url)) {
    e.respondWith(caches.open(TILE_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') {
        cache.put(req, res.clone());
        cache.keys().then((keys) => { if (keys.length > MAX_TILES) keys.slice(0, keys.length - MAX_TILES).forEach((k) => cache.delete(k)); });
      }
      return res;
    }));
    return;
  }

  // Our own files skip the browser's short-term HTTP cache, so an update shows up right away.
  const own = req.url.startsWith(self.location.origin);
  e.respondWith(fetch(req, own ? { cache: 'no-cache' } : undefined).then((res) => {
    if (res.ok && (req.url.startsWith(self.location.origin) || /cdnjs|gstatic|fonts\.googleapis/.test(req.url))) {
      const copy = res.clone();
      caches.open(APP_CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
});
