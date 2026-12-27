// Minimal offline cache: the app shell + Leaflet load with no network. Same-origin and unpkg are network-first (cache used only offline); everything else network-first. No tiles (OSM/CARTO/Apple MapKit bypass), no /car, no /send, no /mapkit_token.
const C = 'nacs-shell-v4', SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || u.hostname.endsWith('cartocdn.com') || u.hostname.endsWith('apple-mapkit.com') || u.hostname.endsWith('apple.com') || u.pathname.match(/\/(car|send|status|selftest|prices|terrain|mapkit_token)$/)) return;
  const shell = u.origin === location.origin || u.hostname === 'unpkg.com';
  e.respondWith(shell
    ? fetch(r).then(x => { if (x.ok) { const y = x.clone(); caches.open(C).then(c => c.put(r, y)); } return x; }).catch(() => caches.match(r, {ignoreSearch: true})) // network-first so a reload always shows the newest code; cache only when offline
    : fetch(r).catch(() => caches.match(r)));
});
