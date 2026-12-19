/* Tâche de fond de l'app Android (Capacitor Background Runner) : alerte du week-end.
 * Moteur QuickJS hors de l'affichage de l'app : pas de DOM, pas d'IndexedDB, pas d'Intl.
 * scripts/build-www.mjs place ce fichier après core.js dans www/runners/weekend.js.
 * L'app envoie ses réglages par l'événement « config » (niveau, cible, favoris, visibilités récentes). */
const SITE = 'https://sephirock-dev.github.io/spots-chasse/';   // données publiques des spots, marées et courants

function kvGet(k) {
  try { const r = CapacitorKV.get(k); const v = r && typeof r === 'object' ? r.value : r; return v == null ? null : v; } catch (e) { return null; }
}

async function weekend(force) {
  const C = globalThis.Core;
  const cfg = JSON.parse(kvGet('config') || '{}');
  if (!force && !cfg.on) return 'alerte désactivée';
  const now = Date.now(), day = C.ymd(now), wd = new Date(C.midnight(day) + 12 * C.H).getUTCDay(), hour = (now - C.midnight(day)) / C.H;
  if (!force && !((wd === 4 && hour >= 17) || wd === 5 || (wd === 6 && hour < 9))) return 'hors du créneau jeudi 17h - samedi 9h';
  const key = C.weekendDays(now)[0];
  if (!force && kvGet('alertSent') === key) return 'déjà envoyée pour ce week-end';
  const [spots, tides, currents] = await Promise.all(['data/spots.geojson', 'data/tides.json', 'data/currents.json'].map(u => C.getJSON(SITE + u)));
  C.Tides.init(tides); C.Cur.init(currents);
  const byId = new Map(), all = [];
  for (const f of spots.features) { f.properties.sector = C.sectorOf(f.properties.lat, f.properties.lon); byId.set(f.properties.id, f); all.push(f.properties); }
  await C.Wx.load(true);
  const favs = new Set(cfg.favs || []), level = cfg.level || 'debutant', type = cfg.type || 'fav';
  const favList = all.filter(p => favs.has(p.id));
  const cands = type === 'fav' && favList.length ? favList
    : all.filter(p => (type === 'fav' || p.type === type) && C.LV_ORDER.indexOf(p.level) <= C.LV_ORDER.indexOf(level));
  const edits = new Map((cfg.obs || []).map(e => [e.id, { id: e.id, history: e.history || [] }]));
  const sum = C.weekendSummary(cands, level, { edits, byId }, now);
  const body = C.summaryText(sum);
  CapacitorNotifications.schedule([{ id: 4242, title: 'Ce week-end', body, largeBody: body, smallIcon: 'ic_stat_spots', autoCancel: true }]);
  if (!force) CapacitorKV.set('alertSent', key);
  return body;
}

// tâche périodique (toutes les 6 h environ, quand Android le permet)
addEventListener('weekend', (resolve) => {
  weekend(false).then(r => { console.log('week-end : ' + r); resolve(); }).catch(e => { console.error('week-end : ' + (e && e.message || e)); resolve(); });
});
// bouton « Voir le résumé maintenant » des réglages
addEventListener('test', (resolve, reject) => {
  weekend(true).then(body => resolve({ body })).catch(e => reject(String(e && e.message || e)));
});
// réglages envoyés par l'app
addEventListener('config', (resolve, reject, args) => {
  try { CapacitorKV.set('config', JSON.stringify(args || {})); resolve(); } catch (e) { reject(String(e)); }
});
