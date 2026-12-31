/* Service worker : app utilisable hors ligne (coquille + données), tuiles de carte mises en cache,
 * alerte du week-end et alerte « ça passe au vert » (synchronisation périodique). */
importScripts('core.js', 'version.js');
const VERSION = `v${self.APP_VERSION.n}-${self.APP_VERSION.date}`;   // version.js
const SHELL = 'shell-' + VERSION;
const TILES = 'tiles-v1';
const DATA = 'data-v1';
const DEPTH = 'depth-v1';
const OFFLINE = 'offline-v1';
const FILES = ['./', 'index.html', 'style.css', 'version.js', 'core.js', 'native.js', 'app.js', 'manifest.webmanifest',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png', 'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-shadow.png',
  'icons/icon-192.png', 'icons/icon-512.png',
  'data/spots.geojson', 'data/tides.json', 'data/currents.json', 'data/zones.geojson', 'data/epaves.geojson', 'data/cables.geojson',
  'data/depth/index.json', 'data/navigation.geojson', 'data/webcams.json', 'data/especes.json', 'data/famille.json', 'data/apied.json', 'data/gisements.json',
  'data/especes/sj.jpg', 'data/especes/coque.jpg', 'data/especes/palourde.jpg', 'data/especes/amande.jpg', 'data/especes/couteau.jpg', 'data/especes/moule.jpg', 'data/especes/huitre.jpg', 'data/especes/bigorneau.jpg', 'data/especes/patelle.jpg', 'data/especes/bouquet.jpg', 'data/especes/crevette_grise.jpg', 'data/especes/crabe_vert.jpg', 'data/especes/ormeau.jpg', 'data/especes/seiche.jpg', 'data/especes/poulpe.jpg', 'data/especes/homard.jpg', 'data/especes/tourteau.jpg', 'data/especes/araignee.jpg', 'data/especes/etrille.jpg', 'data/especes/bar.jpg', 'data/especes/lieu.jpg', 'data/especes/vieille.jpg', 'data/especes/dorade.jpg', 'data/especes/dorade_royale.jpg', 'data/especes/mulet.jpg', 'data/especes/congre.jpg', 'data/especes/plie.jpg', 'data/especes/sole.jpg', 'data/especes/turbot.jpg', 'data/especes/rouget.jpg', 'data/especes/vive.jpg', 'data/especes/meduse.jpg'];
const TILE_HOSTS = ['data.geopf.fr', 'tile.openstreetmap.org', 'services.data.shom.fr', 'tiles.openseamap.org'];
const MAX_TILES = 3000;
const noCors = new Set();   // serveurs de tuiles sans CORS : directement en mode opaque

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) for (const k of keys.slice(0, keys.length - MAX_TILES + 200)) await cache.delete(k);
}
const networkFirst = (req, name) => fetch(req).then(r => { const cl = r.clone(); caches.open(name).then(c => c.put(req, cl)).catch(() => { }); return r; })
  .catch(() => caches.open(name).then(c => c.match(req)).then(r => r || Response.error()));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.includes('/data/depth/') && url.pathname.endsWith('.png')) { // grilles de profondeur : gardées hors des mises à jour
      e.respondWith(caches.open(DEPTH).then(async c => {
        const hit = await c.match(req, { ignoreSearch: true });
        if (hit) return hit;
        const r = await fetch(req); if (r.ok) c.put(req, r.clone()).catch(() => { });
        return r;
      }));
      return;
    }
    // coquille : cache d'abord, mise à jour en arrière-plan
    e.respondWith(caches.open(SHELL).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()).catch(() => { }); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const hit = await caches.match(req.url, { ignoreVary: true });   // zones préparées hors ligne ou tuiles déjà vues
      if (hit) return hit;
      let r;
      if (!noCors.has(url.hostname)) {
        try { r = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); }   // réponse lisible : pas de surcoût de stockage
        catch { noCors.add(url.hostname); }
      }
      if (!r) { try { r = await fetch(req); } catch { return Response.error(); } }
      if (r.ok || r.type === 'opaque') caches.open(TILES).then(c => c.put(req.url, r.clone()).then(() => trim(c))).catch(() => { });
      return r;
    })());
    return;
  }
  if (url.hostname === 'wmts.marine.copernicus.eu' || url.hostname.endsWith('open-meteo.com')) { e.respondWith(networkFirst(req, DATA)); return; }
  if (url.hostname.startsWith('overpass')) { e.respondWith(fetch(req)); }
});

// ------------------------------------------------------------------ alerte du week-end
function idb(store, mode, fn) {
  return new Promise((res, rej) => {
    const r = indexedDB.open('spots-chasse', 1);
    r.onupgradeneeded = () => { for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots', 'photos']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: s === 'kv' ? 'k' : 'id' }); };
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction(store, mode), q = fn(t.objectStore(store));
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    };
  });
}
const kvGet = async k => (await idb('kv', 'readonly', s => s.get(k)))?.v;
const kvSet = (k, v) => idb('kv', 'readwrite', s => s.put({ k, v }));
async function jsonData(u) {
  const hit = await caches.match(u, { ignoreSearch: true });
  return (hit || await fetch(u)).json();
}
const CLARTE = 'https://raw.githubusercontent.com/sephirock-dev/spots-chasse/clarte/clarte.json';
async function loadAll(settings) {
  const C = self.Core;
  const [spots, tides, currents] = await Promise.all(['data/spots.geojson', 'data/tides.json', 'data/currents.json'].map(jsonData));
  C.Tides.init(tides); C.Cur.init(currents);
  try { C.Gis.init(await jsonData('data/gisements.json')); } catch { }
  try { C.Sat.init(await (await fetch(CLARTE)).json()); } catch { }
  const pairs = await kvGet('satPairs') || [];
  const r = pairs.map(x => x.visi / x.zsd).filter(x => x > 0 && isFinite(x)).sort((a, b) => a - b);
  if (r.length) { const n = r.length, med = n % 2 ? r[n >> 1] : (r[n / 2 - 1] + r[n / 2]) / 2; C.Sat.k = Math.max(0.2, Math.min(1.5, (1.2 + n * med) / (2 + n))); C.Sat.kN = n; }
  const byId = new Map(), all = [];
  for (const f of spots.features) { f.properties.sector = C.sectorOf(f.properties.lat, f.properties.lon); C.Gis.tag(f.properties); byId.set(f.properties.id, f); all.push(f.properties); }
  await C.Wx.load(true);
  const edits = new Map((await idb('edits', 'readonly', s => s.getAll())).map(e => [e.id, e]));
  const favs = new Set(await kvGet('favs') || []), level = settings.level || 'debutant', type = settings.alert?.type || 'fav';
  const favList = all.filter(p => favs.has(p.id));
  const cands = type === 'fav' && favList.length ? favList
    : all.filter(p => (type === 'fav' || p.type === type) && C.LV_ORDER.indexOf(p.level) <= C.LV_ORDER.indexOf(level));
  return { cands, level, ctx: { edits, byId } };
}
async function weekendCheck(force, data) {
  const C = self.Core, now = Date.now();
  const settings = await kvGet('settings') || {};
  if (!force && !settings.alert?.on) return;
  const day = C.ymd(now), wd = new Date(C.midnight(day) + 12 * C.H).getUTCDay(), hour = (now - C.midnight(day)) / C.H;
  if (!force && !((wd === 4 && hour >= 17) || wd === 5 || (wd === 6 && hour < 9))) return;
  const key = C.weekendDays(now)[0];
  if (!force && await kvGet('alertSent') === key) return;
  const d = data || await loadAll(settings);
  const sum = C.weekendSummary(d.cands, d.level, d.ctx, now);
  const n = { title: 'Ce week-end', body: C.summaryText(sum) };
  await self.registration.showNotification(n.title, { body: n.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'weekend',
    data: { go: 'v-conseil', notif: C.notifData('weekend', n, sum.reduce((a, x) => a.concat(x.top), []), now) } });
  if (!force) await kvSet('alertSent', key);
}
async function greenCheck(data) {
  const C = self.Core, now = Date.now();
  const settings = await kvGet('settings') || {};
  if (!settings.green?.on) return;
  const d = data || await loadAll(settings);
  const list = C.greenSlots(d.cands, d.level, d.ctx, now, 4);
  const sent = await kvGet('greenSent') || {};
  for (const k of Object.keys(sent)) if (sent[k] < now - 6 * 24 * C.H) delete sent[k];
  const fresh = list.filter(g => !sent[g.key]);
  if (fresh.length) {
    const n = { title: 'Ça passe au vert', body: C.greenText(fresh) };
    await self.registration.showNotification(n.title, { body: n.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'green',
      data: { go: 'v-conseil', notif: C.notifData('green', n, fresh, now) } });
    for (const g of fresh) sent[g.key] = now;
  }
  await kvSet('greenSent', sent);
}
async function periodic() {
  const settings = await kvGet('settings') || {};
  if (!settings.alert?.on && !settings.green?.on) return;
  const data = await loadAll(settings);
  await weekendCheck(false, data).catch(() => { });
  await greenCheck(data).catch(() => { });
}
self.addEventListener('periodicsync', e => { if (e.tag === 'weekend') e.waitUntil(periodic().catch(() => { })); });
self.addEventListener('message', e => { if (e.data?.cmd === 'weekend') e.waitUntil(weekendCheck(true).catch(() => { })); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const d = e.notification.data || {};   // d.notif : contenu complet, affiché dans une fenêtre de l'app
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { c.postMessage({ go: d.go || 'v-carte', notif: d.notif || null }); return c.focus(); }
    return self.clients.openWindow(d.notif ? './?notif=' + encodeURIComponent(JSON.stringify(d.notif)) : d.go === 'v-conseil' ? './#conseil' : './');
  }));
});
