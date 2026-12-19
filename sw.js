/* Service worker : app utilisable hors ligne (coquille + données), tuiles de carte mises en cache. */
const VERSION = 'v2-2026-12-19';
const SHELL = 'shell-' + VERSION;
const TILES = 'tiles-v1';
const DATA = 'data-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png', 'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-shadow.png',
  'icons/icon-192.png', 'icons/icon-512.png',
  'data/spots.geojson', 'data/tides.json', 'data/zones.geojson', 'data/epaves.geojson', 'data/cables.geojson'];
const TILE_HOSTS = ['data.geopf.fr', 'tile.openstreetmap.org', 'services.data.shom.fr', 'tiles.openseamap.org'];
const MAX_TILES = 3000;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) for (const k of keys.slice(0, keys.length - MAX_TILES + 200)) await cache.delete(k);
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // coquille : cache d'abord, mise à jour en arrière-plan
    e.respondWith(caches.open(SHELL).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const r = await fetch(req); if (r.ok || r.type === 'opaque') { c.put(req, r.clone()); trim(c); } return r; }
      catch { return hit || Response.error(); }
    }));
    return;
  }
  if (url.hostname === 'wmts.marine.copernicus.eu') {   // image satellite du jour : réseau d'abord
    e.respondWith(fetch(req).then(r => { const cl = r.clone(); caches.open(DATA).then(c => c.put(req, cl)); return r; })
      .catch(() => caches.open(DATA).then(c => c.match(req)).then(r => r || Response.error())));
    return;
  }
  if (url.hostname.endsWith('open-meteo.com')) {
    e.respondWith(fetch(req).then(r => { const cl = r.clone(); caches.open(DATA).then(c => c.put(req, cl)); return r; })
      .catch(() => caches.open(DATA).then(c => c.match(req)).then(r => r || Response.error())));
  }
});
