/* Tâche de fond de l'app Android (Capacitor Background Runner) : alerte du week-end et alerte « ça passe au vert ».
 * Moteur QuickJS hors de l'affichage de l'app : pas de DOM, pas d'IndexedDB, pas d'Intl.
 * scripts/build-www.mjs place ce fichier après core.js dans www/runners/ (voir runners/amorce.js).
 * L'app envoie ses réglages par l'événement « config » (niveau, cible, favoris, visibilités récentes). */
const SITE = 'https://sephirock-dev.github.io/spots-chasse/';   // données publiques des spots, marées et courants
const CLARTE = 'https://raw.githubusercontent.com/sephirock-dev/spots-chasse/clarte/clarte.json';   // clarté satellite par spot

function kvGet(k) {
  try { const r = CapacitorKV.get(k); const v = r && typeof r === 'object' ? r.value : r; return v == null ? null : v; } catch (e) { return null; }
}

async function loadData(C, cfg) { // spots, marées, courants, météo et clarté satellite
  const [spots, tides, currents] = await Promise.all(['data/spots.geojson', 'data/tides.json', 'data/currents.json'].map(u => C.getJSON(SITE + u)));
  C.Tides.init(tides); C.Cur.init(currents);
  try { C.Gis.init(await C.getJSON(SITE + 'data/gisements.json')); } catch (e) { console.log('gisements indisponibles'); }   // zones de Saint-Jacques fermées : pas d'alerte
  try { C.Sat.init(await C.getJSON(CLARTE)); } catch (e) { console.log('clarté satellite indisponible'); }
  if (cfg.k) { C.Sat.k = cfg.k; C.Sat.kN = cfg.kN || 0; }
  const byId = new Map(), all = [];
  for (const f of spots.features) { f.properties.sector = C.sectorOf(f.properties.lat, f.properties.lon); C.Gis.tag(f.properties); byId.set(f.properties.id, f); all.push(f.properties); }
  await C.Wx.load(true);
  const favs = new Set(cfg.favs || []), level = cfg.level || 'debutant', type = cfg.type || 'fav';
  const favList = all.filter(p => favs.has(p.id));
  const cands = type === 'fav' && favList.length ? favList
    : all.filter(p => (type === 'fav' || p.type === type) && C.LV_ORDER.indexOf(p.level) <= C.LV_ORDER.indexOf(level));
  const edits = new Map((cfg.obs || []).map(e => [e.id, { id: e.id, history: e.history || [] }]));
  return { cands, level, ctx: { edits, byId } };
}

async function weekend(force, data) {
  const C = globalThis.Core;
  const cfg = JSON.parse(kvGet('config') || '{}');
  if (!force && !cfg.on) return 'alerte désactivée';
  const now = Date.now(), day = C.ymd(now), wd = new Date(C.midnight(day) + 12 * C.H).getUTCDay(), hour = (now - C.midnight(day)) / C.H;
  if (!force && !((wd === 4 && hour >= 17) || wd === 5 || (wd === 6 && hour < 9))) return 'hors du créneau jeudi 17h - samedi 9h';
  const key = C.weekendDays(now)[0];
  if (!force && kvGet('alertSent') === key) return 'déjà envoyée pour ce week-end';
  const d = data || await loadData(C, cfg);
  const sum = C.weekendSummary(d.cands, d.level, d.ctx, now);
  const n = C.notifWeekend(sum);
  // actionTypeId : contenu complet de l'alerte, rendu à l'app quand on touche la notification (fenêtre de détail)
  CapacitorNotifications.schedule([{ id: 4242, title: n.title, body: n.body, smallIcon: 'ic_stat_spots', autoCancel: true,
    actionTypeId: JSON.stringify(C.notifData('weekend', n, sum.reduce((a, d) => a.concat(d.top), []), now)) }]);
  if (!force) CapacitorKV.set('alertSent', key);
  return n.title + ' · ' + n.body;
}

// dès qu'un créneau favorable apparaît sur un favori dans les 4 jours : une notification par spot et par jour
async function green(force, data) {
  const C = globalThis.Core;
  const cfg = JSON.parse(kvGet('config') || '{}');
  if (!force && !cfg.green) return 'alerte « au vert » désactivée';
  const now = Date.now(), d = data || await loadData(C, cfg);
  const list = C.greenSlots(d.cands, d.level, d.ctx, now, 4);
  let sent = {};
  try { sent = JSON.parse(kvGet('greenSent') || '{}'); } catch (e) { sent = {}; }
  for (const k of Object.keys(sent)) if (sent[k] < now - 6 * 24 * C.H) delete sent[k];
  const fresh = force ? list : list.filter(g => !sent[g.key]);
  if (!fresh.length) { if (!force) CapacitorKV.set('greenSent', JSON.stringify(sent)); return force ? 'Aucun créneau favorable dans les 4 prochains jours.' : 'rien de nouveau'; }
  const n = C.notifGreen(fresh);
  CapacitorNotifications.schedule([{ id: 4243, title: n.title, body: n.body, smallIcon: 'ic_stat_spots', autoCancel: true,
    actionTypeId: JSON.stringify(C.notifData('green', n, fresh, now)) }]);
  if (!force) { for (const g of fresh) sent[g.key] = now; CapacitorKV.set('greenSent', JSON.stringify(sent)); }
  return n.title + ' · ' + n.body;
}

// tâche périodique (toutes les 6 h environ, quand Android le permet)
addEventListener('weekend', (resolve) => {
  (async () => {
    const C = globalThis.Core, cfg = JSON.parse(kvGet('config') || '{}');
    if (!cfg.on && !cfg.green) return 'alertes désactivées';
    const data = await loadData(C, cfg);
    const a = await weekend(false, data).catch(e => 'week-end : ' + (e && e.message || e));
    const b = await green(false, data).catch(e => 'au vert : ' + (e && e.message || e));
    return a + ' / ' + b;
  })().then(r => { console.log('alertes : ' + r); resolve(); }).catch(e => { console.error('alertes : ' + (e && e.message || e)); resolve(); });
});
// boutons de test des réglages
addEventListener('test', (resolve, reject, args) => {
  if (args && args.what === 'version') return resolve({ body: String(VERSION_ALERTES) });
  const what = args && args.what === 'green' ? green : weekend;
  what(true).then(body => resolve({ body })).catch(e => reject({ name: 'Erreur', message: String(e && e.message || e) }));
});
// réglages envoyés par l'app
addEventListener('config', (resolve, reject, args) => {
  try { CapacitorKV.set('config', JSON.stringify(args || {})); resolve({ ok: true }); } catch (e) { reject({ name: 'Erreur', message: String(e && e.message || e) }); }
});
