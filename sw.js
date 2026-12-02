// Offline fallback: always try the network first, fall back to the last copy that was fetched.
const CACHE = 'histosurg-v3';
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/scenes.js', 'assets/biopsy.jpg', 'assets/margin_white.jpg', 'assets/margin_fl.jpg', 'assets/margin_gain.png', 'assets/qr.png', 'assets/icon-180.png',
  'assets/pcle_healthy.jpg', 'assets/pcle_tumour.jpg', 'assets/pcle_necrosis.jpg', 'assets/icon-192.png', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 3500);
      const res = await fetch(e.request, { signal: ctl.signal }); clearTimeout(timer);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(e.request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
