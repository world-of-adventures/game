// Minimalny service worker: spełnia wymóg instalowalnej aplikacji (PWA).
// Strategia "najpierw sieć, w razie braku cache": gracz zawsze dostaje najnowszą wersję gry po wgraniu zmian.
const CACHE = 'woa-v49';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', (e) => {
    const req = e.request, url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== location.origin) return;        // kafelki map, Google, CDN: bez ingerencji
    e.respondWith(
        fetch(req).then((res) => {
            if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
            return res;
        }).catch(() => caches.match(req))
    );
});
