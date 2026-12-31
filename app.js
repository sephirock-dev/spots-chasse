/* Spots chasse – Cotentin (de Saint-Germain-sur-Ay à la baie des Veys)
 * Web app installable (PWA) : spots de chasse sous-marine / Saint-Jacques, carnet de prises,
 * sorties GPS, conseil météo + marée. Données perso stockées dans le téléphone (IndexedDB).
 */
'use strict';
(() => {
  // ------------------------------------------------------------------ utilitaires
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TZ = 'Europe/Paris';
  const H = 3600000;
  const fr1 = v => (v == null || isNaN(v)) ? '–' : (Math.round(v * 10) / 10).toLocaleString('fr-FR');
  const fmtTime = ms => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(ms).replace(':', 'h');
  const fmtDay = ms => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms).replace(/ 1 /, ' 1er ');
  const fmtDate = ms => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);
  const fmtDT = ms => `${fmtDate(ms)} ${fmtTime(ms)}`;
  const { tzOffset, ymd, midnight } = Core;   // heure de Paris (core.js)
  function localInputValue(ms) { // pour input datetime-local
    const d = new Date(ms + tzOffset(ms) * 60000);
    return d.toISOString().slice(0, 16);
  }
  function fromLocalInput(v) {
    const [d, t] = v.split('T');
    const [hh, mm] = (t || '00:00').split(':').map(Number);
    return midnight(d) + (hh * 60 + mm) * 60000;
  }
  function toast(msg, ms = 2800) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
  }
  const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function haversine(a, b) { // [lat, lon] -> m
    const R = 6371000, r = Math.PI / 180;
    const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function download(name, text, type = 'application/json') {
    if (Native.isNative) { Native.shareFile(name, text).then(() => toast('Fichier enregistré dans Documents/SpotsChasse')).catch(e => toast('Enregistrement impossible : ' + (e?.message || e))); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ------------------------------------------------------------------ stockage local (IndexedDB)
  const DB = (() => {
    let dbp;
    const STORES = ['kv', 'catches', 'outings', 'edits', 'myspots', 'photos'];
    function open() {
      if (dbp) return dbp;
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('spots-chasse', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: s === 'kv' ? 'k' : 'id' });
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return dbp;
    }
    const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const NOISE = /^(acc:|alertSent|backup|autoBackup|offline|depart|contact|filters|satPairs|greenSent)/;
    function changed(store, key) { if (store !== 'kv' || !NOISE.test(String(key))) setTimeout(() => window.dispatchEvent(new CustomEvent('spots-data', { detail: { store, key } })), 0); }
    async function run(store, mode, fn) {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(store, mode);
        let out;
        Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; });
        t.oncomplete = () => res(out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
    }
    return {
      STORES,
      all: s => run(s, 'readonly', o => req(o.getAll())),
      get: (s, id) => run(s, 'readonly', o => req(o.get(id))),
      put: (s, v) => run(s, 'readwrite', o => req(o.put(v))).then(r => { changed(s, s === 'kv' ? v.k : v.id); return r; }),
      del: (s, id) => run(s, 'readwrite', o => req(o.delete(id))).then(r => { changed(s, id); return r; }),
      clear: s => run(s, 'readwrite', o => req(o.clear())),
    };
  })();
  async function kvGet(k, def) { try { const r = await DB.get('kv', k); return r ? r.v : def; } catch { return def; } }
  const kvSet = (k, v) => DB.put('kv', { k, v });

  // ------------------------------------------------------------------ règles de pêche (modifiables)
  // Pêche de loisir dans la Manche. Périodes, quantités par jour et outils : arrêté préfectoral n°116/2026 du 30/6/2026, texte signé
  // relu le 26/12/2026 (annexe II ; `outils`, ou `outils_pied` pour les crustacés pris à la main en apnée : engins permis, sans le casier à seiche pour le poulpe, que l'annexe I réserve à la seiche).
  // Tailles : arrêté du 26/10/2012 modifié le 6/1/2026. Bar et lieu jaune (règles 2026), marquage (arrêté du 17/5/2011 modifié) : vérifiés le 21/12/2026.
  const RULES_CHECKED = '2026-12-26';
  const DEFAULT_RULES = [
    { id: 'sj', nom: 'Coquille Saint-Jacques', taille_min_cm: 11, quota_jour: 30, ouverture: '10-01', fermeture: '05-14', outils: 'couteau, croc, épuisette', note: 'Quota par pêcheur, pied et apnée cumulés. À rapporter entières : les décortiquer sur place est interdit.' },
    { id: 'ormeau', nom: 'Ormeau', taille_min_cm: 9, quota_jour: 12, ouverture: '09-16', fermeture: '04-30', outils: 'couteau, croc', note: 'À pied seulement, la tête hors de l\'eau, aux marées de coefficient 100 ou plus. Pêche sous-marine interdite.' },
    { id: 'homard', nom: 'Homard', taille_min_cm: 9, mesure: 'carapace', quota_jour: 2, marquage: true, outils_pied: 'balance, croc, épuisette, gaffe', note: 'En apnée : à la main, 2 par jour. À pied : 4 par jour.' },
    { id: 'tourteau', nom: 'Tourteau', taille_min_cm: 15, mesure: 'largeur', quota_jour: 10, outils_pied: 'balance, croc, épuisette, gaffe', note: 'En apnée : à la main uniquement.' },
    { id: 'araignee', nom: 'Araignée', taille_min_cm: 12, mesure: 'carapace', quota_jour: 20, outils_pied: 'balance, croc, épuisette, gaffe', note: 'En apnée : à la main uniquement.' },
    { id: 'etrille', nom: 'Étrille', taille_min_cm: 6.5, mesure: 'largeur', quota_jour: 40, outils_pied: 'balance, croc, épuisette', note: 'En apnée : à la main uniquement.' },
    { id: 'bar', nom: 'Bar', taille_min_cm: 42, quota_jour: 3, fermeture_debut: '02-01', fermeture_fin: '03-31', marquage: true, recfishing: true, note: 'Du 1er février au 31 mars, seul le pêcher-relâcher à la ligne est permis : aucun bar gardé.' },
    { id: 'lieu', nom: 'Lieu jaune', taille_min_cm: 42, quota_jour: 2, fermeture_debut: '01-01', fermeture_fin: '04-30', marquage: true, recfishing: true, note: 'Pêcher-relâcher interdit toute l\'année.' },
    { id: 'vieille', nom: 'Vieille', taille_min_cm: null, quota_jour: null, note: 'Pas de taille minimale légale.' },
    { id: 'dorade', nom: 'Dorade grise', taille_min_cm: 23, quota_jour: null },
    { id: 'dorade_royale', nom: 'Dorade royale', taille_min_cm: 23, quota_jour: null, marquage: true },
    { id: 'mulet', nom: 'Mulet', taille_min_cm: 30, quota_jour: null },
    { id: 'congre', nom: 'Congre', taille_min_cm: 60, quota_jour: null },
    { id: 'plie', nom: 'Plie (carrelet)', taille_min_cm: 27, quota_jour: null },
    { id: 'sole', nom: 'Sole', taille_min_cm: 25, quota_jour: null, marquage: true },
    { id: 'turbot', nom: 'Turbot', taille_min_cm: 30, quota_jour: null, note: 'Barbue : 30 cm aussi.' },
    { id: 'rouget', nom: 'Rouget barbet', taille_min_cm: 15, quota_jour: null },
    { id: 'seiche', nom: 'Seiche', taille_min_cm: null, quota_jour: null, outils: 'épuisette, fourche, ligne, piquot, casier à seiche (du 15 mars au 30 juin)', note: 'Consommation familiale. Pas de fusil-harpon : il est réservé aux poissons.' },
    { id: 'poulpe', nom: 'Poulpe', taille_min_cm: null, poids_min_g: 750, quota_jour: null, outils: 'croc, épuisette, fourche, ligne, piquot', note: 'Consommation familiale. Pas de fusil-harpon : il est réservé aux poissons.' },
    // pêche à pied
    { id: 'coque', nom: 'Coque', taille_min_cm: 2.7, quota_jour: 500, pied: true, outils: 'couteau, griffe à dents, pelle triangulaire, piquot, râteau', note: 'Baie des Veys : seulement quand le gisement est ouvert.' },
    { id: 'palourde', nom: 'Palourde', taille_min_cm: 4, quota_jour: 100, pied: true, outils: 'couteau, griffe à dents, pelle triangulaire, piquot, râteau', note: 'Palourdes européennes et japonaises comptées ensemble.' },
    { id: 'amande', nom: 'Amande de mer', taille_min_cm: null, quota_jour: 100, pied: true, outils: 'couteau, griffe à dents, pelle triangulaire, piquot', note: 'Le râteau n\'est pas permis pour elle.' },
    { id: 'couteau', nom: 'Couteau', taille_min_cm: 10, quota_jour: null, pied: true, outils: 'fourche, pelle triangulaire, piquot', note: 'Consommation familiale.' },
    { id: 'moule', nom: 'Moule', taille_min_cm: 4, quota_jour: null, quota_txt: '5 litres', pied: true, outils: 'couteau', note: 'Moulière de Barfleur fermée.' },
    { id: 'huitre', nom: 'Huître creuse', taille_min_cm: 5, quota_jour: 72, ouverture: '09-01', fermeture: '04-30', pied: true, outils: 'couteau, croc, détroqueur', note: 'Huître plate : 6 cm, 40 par jour, mêmes dates.' },
    { id: 'bigorneau', nom: 'Bigorneau', taille_min_cm: null, quota_jour: null, pied: true, note: 'L\'arrêté ne le cite pas : ni quantité ni outil prévus, donc à la main, pour la table familiale.' },
    { id: 'patelle', nom: 'Patelle', taille_min_cm: null, quota_jour: null, pied: true, note: 'L\'arrêté ne la cite pas : ni quantité ni outil prévus, donc à la main, pour la table familiale.' },
    { id: 'bouquet', nom: 'Bouquet', taille_min_cm: 5, quota_jour: null, quota_txt: '5 litres', ouverture: '07-01', fermeture: '02-28', pied: true, outils: 'épuisette ou autre filet sur cadre, balance, casier à bouquet', note: 'En juillet, les femelles qui portent des œufs sont à relâcher.' },
    { id: 'crevette_grise', nom: 'Crevette grise', taille_min_cm: 3, quota_jour: null, quota_txt: '5 litres', pied: true, outils: 'épuisette ou autre filet sur cadre' },
    { id: 'crabe_vert', nom: 'Crabe vert', taille_min_cm: null, quota_jour: 20, pied: true, outils: 'balance, croc, épuisette, gaffe' },
    { id: 'autre', nom: 'Autre', taille_min_cm: null, quota_jour: null },
  ];
  // règles enregistrées : celles d'avant la vérification sont remplacées, les espèces ajoutées à la main sont gardées
  function loadRules(saved, version) {
    if (!Array.isArray(saved) || !saved.length) return DEFAULT_RULES;
    const known = new Set(DEFAULT_RULES.map(r => r.id)), extra = saved.filter(r => r && r.id && !known.has(r.id));
    if (version !== RULES_CHECKED) return [...DEFAULT_RULES.filter(r => r.id !== 'autre'), ...extra, DEFAULT_RULES.find(r => r.id === 'autre')];
    const byId = new Map(saved.map(r => [r.id, r]));
    return [...DEFAULT_RULES.map(d => byId.has(d.id) ? { ...d, ...byId.get(d.id) } : d), ...extra];
  }
  const mmdd = ms => ymd(ms).slice(5);
  function inPeriod(md, a, b) { return a <= b ? (md >= a && md <= b) : (md >= a || md <= b); }
  function seasonState(rule, ms) {
    const md = mmdd(ms);
    if (rule.ouverture && rule.fermeture && !inPeriod(md, rule.ouverture, rule.fermeture)) return `fermée (ouverte du ${rule.ouverture.split('-').reverse().join('/')} au ${rule.fermeture.split('-').reverse().join('/')})`;
    if (rule.fermeture_debut && rule.fermeture_fin && inPeriod(md, rule.fermeture_debut, rule.fermeture_fin)) return `fermée du ${rule.fermeture_debut.split('-').reverse().join('/')} au ${rule.fermeture_fin.split('-').reverse().join('/')}`;
    return null;
  }

  // ------------------------------------------------------------------ état
  const S = {
    spots: [], byId: new Map(), edits: new Map(), myspots: [], catches: [], outings: [],
    settings: { level: 'debutant', base: 'ortho', overlays: ['spots', 'myspots', 'zones'] },
    rules: DEFAULT_RULES, filters: { types: new Set(['sj', 'homard', 'poisson']), shallow: false, levels: new Set(['debutant', 'intermediaire', 'confirme']), verified: false, favs: false, labels: 'visi' }, mapTime: null,
    current: null, watchId: null, wakeLock: null, zones: null, epaves: null, cables: null, favs: new Set(), catchIdx: new Map(),
  };
  const TYPE = { sj: { label: 'Saint-Jacques', color: '#e0a100' }, homard: { label: 'Homard', color: '#d9480f' }, poisson: { label: 'Poisson', color: '#1971c2' } };
  const LEVEL = { debutant: 'Débutant', intermediaire: 'Intermédiaire', confirme: 'Confirmé' };
  const LV_ORDER = ['debutant', 'intermediaire', 'confirme'];
  const BOTTOM_COL = { roche: '#7a5a3a', cailloutis: '#a08c78', gravier: '#d8b45a', sable: '#f1d98a', 'sable fin': '#f7ecc3', vase: '#8aa0a8', inconnu: '#cfd6db' };
  const DIRS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const DIRS8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const dirName = deg => DIRS16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

  // ------------------------------------------------------------------ cœur de calcul (core.js)
  const { Tides, Cur, SECTORS, sectorOf, Wx, openness, exposureText, currentText, VIS_CAT, visCat, visToIdx, ageText, LV, Sat, visTxt, edgeAt, verdict, dayLabel, GREEN, WX_DAYS } = Core;
  const CTX = { get edits() { return S.edits; }, get byId() { return S.byId; }, bonus: p => catchBonus(p) };
  const nearbyObs = (p, ms) => Core.nearbyObs(p, ms, CTX);
  const visiAt = (p, ms) => Core.visiAt(p, ms, CTX);
  const scoreAt = (spot, ms, level) => Core.scoreAt(spot, ms, level, CTX);

  // ------------------------------------------------------------------ carte
  // Tuiles mises en cache par la page (app Android) : cache d'abord (zones préparées, tuiles déjà vues), puis réseau.
  const CachedTiles = L.TileLayer.extend({
    createTile(coords, done) {
      const img = document.createElement('img');
      img.alt = ''; img.setAttribute('role', 'presentation');
      L.DomEvent.on(img, 'load', L.Util.bind(this._tileOnLoad, this, done, img));
      L.DomEvent.on(img, 'error', L.Util.bind(this._tileOnError, this, done, img));
      const url = this.getTileUrl(coords);
      tileObjectURL(url).then(u => {
        if (u) img.addEventListener('load', () => URL.revokeObjectURL(u), { once: true });
        img.src = u || url;
      });
      return img;
    },
  });
  let tilePuts = 0;
  async function tileObjectURL(url) {
    try {
      let r = await caches.match(url);
      if (!r) {
        r = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!r.ok) return null;
        const c = await caches.open('tiles-v1');
        c.put(url, r.clone()).then(async () => {
          if (++tilePuts % 200) return;
          const keys = await c.keys(); if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 2800)) await c.delete(k);
        }).catch(() => { });
      }
      const b = await r.blob();
      return b.size ? URL.createObjectURL(b) : null;
    } catch { return null; }
  }
  const baseTiles = (url, opts) => Native.isNative ? new CachedTiles(url, opts) : L.tileLayer(url, opts);
  let map, spotsLayer, mySpotsLayer, zonesLayer, epavesLayer, cablesLayer, tracksLayer, catchesLayer, accessLayer, posMarker, liveTrack;
  const BASES = {
    ortho: { name: 'Photo aérienne (IGN)', layer: () => baseTiles('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { maxZoom: 19, attribution: '© IGN' }) },
    osm: { name: 'Plan (OpenStreetMap)', layer: () => baseTiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© contributeurs OpenStreetMap' }) },
  };
  const OVERLAYS = {
    relief: { name: 'Relief du fond (Litto3D)', layer: () => L.tileLayer.wms('https://services.data.shom.fr/INSPIRE/wms/r', { layers: 'L3D_MAR_NHDF_2016_2018_PYR_3857_WMSR', format: 'image/png', transparent: true, version: '1.3.0', opacity: 0.85, maxZoom: 19, attribution: 'Litto3D © Shom' }) },
    ndf: { name: 'Natures de fond (Shom)', layer: () => L.tileLayer.wms('https://services.data.shom.fr/INSPIRE/wms/v', { layers: 'NDF_BDD_WLD_WGS84G_WMS', format: 'image/png', transparent: true, version: '1.3.0', opacity: 0.6, maxZoom: 19, attribution: 'Natures de fond © Shom' }) },
    secchi: { name: 'Transparence de l\'eau (satellite)', layer: () => secchiLayer() },
    seamark: { name: 'Balisage (OpenSeaMap)', layer: () => L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenSeaMap' }) },
    spots: { name: 'Spots', layer: () => spotsLayer },
    myspots: { name: 'Mes spots', layer: () => mySpotsLayer },
    zones: { name: 'Zones réglementées', layer: () => zonesLayer },
    nav: { name: 'Bande des 300 m et chenaux', layer: () => navLayer() },
    courants: { name: 'Courants de marée (flèches)', layer: () => curAnimLayer() },
    epaves: { name: 'Épaves et obstructions', layer: () => epavesLayer },
    cables: { name: 'Câbles sous-marins', layer: () => cablesLayer },
    tracks: { name: 'Mes sorties', layer: () => tracksLayer },
    catches: { name: 'Mes prises', layer: () => catchesLayer },
  };
  let SECCHI = 'OCEANCOLOUR_ATL_BGC_L3_NRT_009_111/cmems_obs-oc_atl_bgc-transp_nrt_l3-multi-1km_P1D_202311/ZSD'; // remplacé par la couche trouvée par la tâche GitHub
  const WMTS_CMEMS = 'https://wmts.marine.copernicus.eu/teroWmts';
  function secchiLayer() {
    const url = st => `${WMTS_CMEMS}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${encodeURIComponent(SECCHI)}&STYLE=${encodeURIComponent(st)}&TILEMATRIXSET=EPSG:3857&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png`;
    const l = L.tileLayer(url('cmap:viridis,range:0/10'), { maxNativeZoom: 10, maxZoom: 19, opacity: 0.75, attribution: 'E.U. Copernicus Marine Service' });
    let fallback = false;
    l.on('tileerror', () => { if (!fallback) { fallback = true; l.setUrl(url('cmap:viridis')); } });
    return l;
  }
  const live = {};
  function layerOf(key, def) { if (!live[key]) live[key] = def.layer(); return live[key]; }

  const spotFerme = p => !!p.gis && (!S.filters.species || S.filters.species.id === 'sj') && Core.Gis.state(p.gis, Date.now()).s === 'ferme';   // Saint-Jacques : gisement fermé en ce moment
  function gisHtml(p) {
    const g = p.gis ? Core.Gis.state(p.gis, Date.now()) : null;
    if (g?.s === 'ferme') return `<div class="card ferme-card" id="ferme-card"><b>Saint-Jacques : pêche fermée ici</b><br>${esc(nb(g.z.note))} Cela vaut à pied comme en apnée.</div>`;
    return g?.doute ? `<div class="card warn-card" id="ferme-card"><b>Ouverture à vérifier</b><br>${esc(nb(g.z.note))}</div>` : '';
  }
  function spotStyle(f) {
    const p = f.properties, ed = S.edits.get(p.id);
    if (spotFerme(p)) return { color: '#495057', weight: S.favs.has(p.id) ? 3 : 1.6, opacity: 0.9, fillColor: '#495057', fillOpacity: 0.2, dashArray: '3 5' };
    const op = { debutant: 0.38, intermediaire: 0.26, confirme: 0.14 }[p.level];
    const col = S.filters.species ? ESP_COL : TYPE[p.type].color;
    return {
      color: col, weight: S.favs.has(p.id) ? 3.5 : ed ? 3 : 1.6, opacity: 0.95, fillColor: col, fillOpacity: op,
      dashArray: !ed && p.bottom_conf === 'relief' ? '5 4' : null,
    };
  }
  const depthAt = (p, t) => { const h = Tides.height(p.port, t); return h == null ? null : p.sond_med + h; };
  // « Voir les spots » d'une fiche espèce : zones choisies par type ou par nature du fond (parts en %)
  const ESP_COL = '#0c8599';
  const share = (b, ks) => ks.reduce((a, k) => a + (b[k] || 0), 0);
  const FOND = {
    sable: { label: 'sable ou vase', long: 'fonds de sable ou de vase', test: b => share(b, ['sable', 'sable fin', 'vase']) >= 50 },
    sable_gravier: { label: 'sable ou gravier', long: 'fonds de sable ou de gravier', test: b => share(b, ['sable', 'sable fin', 'gravier']) >= 50 },
    mele: { label: 'roche et sable', long: 'fonds mêlés de roche et de sable', test: b => (b.roche || 0) >= 15 && (b.roche || 0) <= 85 && share(b, ['sable', 'sable fin', 'vase', 'gravier', 'cailloutis']) >= 15 },
  };
  const TYPE_SP = { sj: ['sable et gravier', 'zones à Saint-Jacques (sable et gravier)'], homard: ['roches à trous', 'roches à trous et failles'], poisson: ['roches et courants', 'roches, tombants et courants'] };
  function spSpec(sp) {   // libellés court (bouton de la barre) et long (message) du choix de zones
    if (sp.fond) return { label: FOND[sp.fond].label, long: FOND[sp.fond].long };
    if (sp.types.length > 1) return { label: 'roches', long: 'roches, trous et épaves' };
    return { label: TYPE_SP[sp.types[0]][0], long: TYPE_SP[sp.types[0]][1] };
  }
  const spMatch = (sp, p) => sp.fond ? FOND[sp.fond].test(p.bottom || {}) : sp.types.includes(p.type);
  function spotVisible(p) {
    const F = S.filters;
    if (F.species ? !spMatch(F.species.spots, p) : !F.types.has(p.type)) return false;
    if (!F.levels.has(p.level)) return false;
    if (F.verified && !S.edits.has(p.id)) return false;
    if (F.favs && !S.favs.has(p.id)) return false;
    if (F.shallow) { const d = depthAt(p, mapT()); if (d == null || d > 2) return false; }
    return true;
  }
  function refreshSpots() {
    const feats = S.spots.filter(f => spotVisible(f.properties));
    S.shown = feats;
    spotsLayer.clearLayers();
    spotsLayer.addData({ type: 'FeatureCollection', features: feats });
    renderLabels(); updateLegend();
  }

  // ------------------------------------------------------------------ heure affichée sur la carte (null = maintenant, suivi en direct)
  const Q15 = 15 * 60000, mapT = () => S.mapTime ?? Date.now();
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
  function whenTxt(t, live = S.mapTime == null) {
    if (live) return 'maintenant';
    const d = ymd(t), today = ymd(Date.now());
    const day = d === today ? '' : d === ymd(Date.now() + 24 * H) ? 'demain ' : `${Core.weekday(t).slice(0, 3)}. ${+d.slice(8)} `;
    return `${day}${fmtTime(t)}`;
  }
  let tbTimer = 0, tbRaf = 0, tbPending = null;
  function setMapTime(t, opt = {}) {
    S.mapTime = t == null ? null : Math.round(t / Q15) * Q15;
    if (S.mapTime != null && !opt.keep && Math.abs(S.mapTime - Date.now()) < 8 * 60000) S.mapTime = null; // l'heure de maintenant : suivi en direct
    drawTimeBar();
    if (CurAnim.layer) { CurAnim.t = mapT(); CurAnim.layer.draw(); }
    clearTimeout(tbTimer);
    const full = () => { if (S.filters.shallow) refreshSpots(); else { renderLabels(); updateLegend(); } };
    if (opt.light) { renderLabels(); updateLegend(); tbTimer = setTimeout(full, 350); } else full();
  }
  const TB = { open: false, strip: null, stripKey: '', drag: false };
  const CHEVRON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  function tbPort() { // port de marée le plus proche du centre de la carte
    const c = map ? map.getCenter() : { lat: 49.65, lng: -1.63 };
    let best = 'cherbourg', bd = 1e9;
    for (const [k, p] of Object.entries(Tides.ports || {})) { const d = (p.lat - c.lat) ** 2 + ((p.lon - c.lng) * 0.65) ** 2; if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function dayName(d) { return `${cap(Core.weekday(midnight(d) + 12 * H).slice(0, 3))}. ${+d.slice(8)}`; }
  function drawTimeBar() {
    if (!$('#tbar') || !Tides.ports) return;
    const t = mapT(), live = S.mapTime == null, day = ymd(t), port = tbPort();
    const h = Tides.height(port, t), h2 = Tides.height(port, t + 10 * 60000), coef = Tides.coefAt(t);
    const st = TB.strip?.days?.find(d => d.day === day);
    $('#tb-day').innerHTML = `<i class="vdot" style="background:${st ? st.v.color : '#ced4da'}"></i><span>${dayName(day)}</span>${CHEVRON}`;
    $('#tb-time').textContent = fmtTime(t);
    const up = h != null && h2 != null ? h2 > h : null;
    $('#tb-sub').textContent = [live ? 'maintenant' : null, coef ? `coef. ${coef}` : null, up == null ? null : up ? 'mer ↗' : 'mer ↘'].filter(Boolean).join(' · ');
    $('#tb-sub').title = up == null ? '' : up ? 'Marée montante' : 'Marée descendante';
    $('#tb-now').classList.toggle('hidden', live);
    drawTbTide();
    if (TB.open) renderTbPanel();
  }
  function tbRange(day) { const m = midnight(day); return TB.open ? [m, m + 24 * H] : [m + 6 * H, m + 22 * H]; }
  function drawTbTide() {
    const cv = $('#tb-tide'); if (!cv) return;
    const W = cv.clientWidth, Hh = TB.open ? 110 : 46, dpr = window.devicePixelRatio || 1;
    cv.style.height = Hh + 'px';
    if (!W) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
    const t = mapT(), day = ymd(t), [a, b] = tbRange(day), port = tbPort(), P = Tides.ports[port] || { lat: 49.65, lon: -1.63 };
    const top = TB.open ? 16 : 6, bot = Hh - 14;
    let lo = 99, hi = -99;
    for (let m = a; m <= b; m += 30 * 60000) { const v = Tides.height(port, m); if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (hi < lo) { lo = 0; hi = 7; }
    const mid = (lo + hi) / 2, span = Math.max(hi - lo, 3.5) + 0.4; // échelle du jour, sans trop grossir les mortes-eaux
    const X = ms => (ms - a) / (b - a) * W, Y = v => bot - clamp((v - (mid - span / 2)) / span, 0, 1) * (bot - top);
    const sun = Wx.sun(sectorOf(P.lat, P.lon), midnight(day)) || Core.sunTimes(P.lat, P.lon, midnight(day));
    g.fillStyle = '#e9eef2';
    if (sun) { if (sun.rise > a) g.fillRect(0, 0, X(sun.rise), bot); if (sun.set < b) g.fillRect(X(sun.set), 0, W - X(sun.set), bot); }
    const pts = [];
    for (let m = a; m <= b; m += 10 * 60000) { const v = Tides.height(port, m); if (v != null) pts.push([X(m), Y(v)]); }
    if (pts.length) {
      g.beginPath(); g.moveTo(pts[0][0], bot); pts.forEach(q => g.lineTo(q[0], q[1])); g.lineTo(pts[pts.length - 1][0], bot); g.closePath();
      g.fillStyle = 'rgba(20,92,130,.16)'; g.fill();
      g.beginPath(); pts.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.strokeStyle = '#145c82'; g.lineWidth = 2; g.stroke();
    }
    const tx = X(t);
    g.font = '700 11px system-ui, sans-serif'; g.lineJoin = 'round';
    for (const e of Tides.extremes(port, a, b)) {
      const x = X(e.t), y = Y(e.h);
      g.fillStyle = '#145c82'; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
      const txt = `${e.type} ${fmtTime(e.t)}`, w = g.measureText(txt).width, lx = clamp(x - w / 2, 2, W - w - 2);
      let ly = e.type === 'PM' ? y + 14 : y - 6;
      if (ly > bot - 1) ly = y - 6; if (ly < 11) ly = y + 14;
      if (Math.abs(tx - (lx + w / 2)) < w / 2 + 8) continue; // pas d'étiquette sous le curseur
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeText(txt, lx, ly); g.fillStyle = '#0b3954'; g.fillText(txt, lx, ly);
    }
    g.font = '11px system-ui, sans-serif'; g.fillStyle = '#5b6b76'; g.textBaseline = 'alphabetic';
    const step = TB.open ? 6 : 3, h0 = TB.open ? 0 : 6, h1 = TB.open ? 24 : 21;
    for (let hh = h0; hh <= h1; hh += step) {
      const x = X(midnight(day) + hh * H), txt = `${hh}h`, w = g.measureText(txt).width;
      g.fillText(txt, clamp(x - w / 2, 0, W - w), Hh - 2);
    }
    if (t >= a && t <= b) {
      const v = Tides.height(port, t);
      g.strokeStyle = '#0b3954'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(tx, 0); g.lineTo(tx, bot); g.stroke();
      if (v != null) { g.fillStyle = '#0b3954'; g.beginPath(); g.arc(tx, Y(v), TB.open ? 8 : 6, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
    }
    cv.setAttribute('aria-valuetext', `${dayName(day)} ${fmtTime(t)}`);
  }
  function tbFromPointer(e) {
    const cv = $('#tb-tide'), r = cv.getBoundingClientRect(), [a, b] = tbRange(ymd(mapT()));
    tbPending = a + clamp((e.clientX - r.left) / r.width, 0, 1) * (b - a);
    if (!tbRaf) tbRaf = requestAnimationFrame(() => { tbRaf = 0; if (tbPending != null) setMapTime(tbPending, { light: true, keep: true }); });
  }
  function tbTop(day) { // meilleur créneau d'un jour du panneau : sur les favoris, sinon sur les spots à l'écran
    const e = TB.strip?.days?.find(x => x.day === day);
    return e?.wx && e.top?.best.score >= 5 ? e.top : null;
  }
  function renderTbPanel() {
    $('#tbar').classList.toggle('open', TB.open);
    $('#tb-panel').classList.toggle('hidden', !TB.open);
    $('#tb-quick').classList.toggle('hidden', !TB.open);
    $('#tb-day').setAttribute('aria-expanded', String(TB.open));
    if (!TB.open) return;
    const sel = ymd(mapT()), st = TB.strip, now = Date.now();
    $('#tb-days').innerHTML = [...Array(WX_DAYS).keys()].map(k => ymd(now + k * 24 * H)).map(d => {
      const e = st?.days?.find(x => x.day === d), on = d === sel;
      const txt = e ? (e.wx && e.top ? Math.round(e.top.best.score) : '–') : (st ? '–' : '…');
      const col = e && e.v.key !== 'na' ? e.v.color : '#dee2e6', fg = !e || e.v.key === 'na' ? '#495057' : e.v.key === 'orange' ? '#1d1600' : '#fff';
      return `<button type="button" class="tday${on ? ' on' : ''}" data-day="${d}" aria-pressed="${on}"><span>${Core.weekday(midnight(d) + 12 * H).slice(0, 3)}.</span><b>${+d.slice(8)}</b><i style="background:${col};color:${fg}">${txt}</i></button>`;
    }).join('');
    const best = tbTop(sel);
    $('#tb-days-note').innerHTML = !st ? 'Calcul des notes…' : st.empty ? 'Pas de note : aucun spot affiché ici.'
      : `${best ? `Au mieux <b>${Math.round(best.best.score)}</b>, à <a href="#" data-spot="${esc(best.p.id)}">${esc(best.p.name)}</a>. ` : ''}Notes au meilleur moment du jour, pour ${st.favs ? 'vos favoris' : 'les spots à l\'écran'}.`;
    const port = tbPort(), m = midnight(sel);
    $('#tb-quick').innerHTML = (best ? `<button type="button" class="chip" data-t="${best.best.t}" aria-pressed="${Math.abs(mapT() - best.best.t) < Q15 / 2}">Meilleur · ${fmtTime(best.best.t)}</button>` : '')
      + Tides.extremes(port, m + 5 * H, m + 22 * H).map(e => `<button type="button" class="chip" data-t="${Math.round(e.t)}">${e.type === 'BM' ? 'Basse mer' : 'Pleine mer'} · ${fmtTime(e.t)}</button>`).join('');
  }
  function computeStrip(force) { // notes des 7 jours : favoris, sinon spots affichés à l'écran
    if (!Wx.data || !map) return;
    const favs = S.spots.map(f => f.properties).filter(p => S.favs.has(p.id));
    let cands = favs, isFav = true;
    if (!favs.length) {
      if (!force && !TB.open) return;
      isFav = false;
      const bb = map.getBounds();
      cands = (S.shown || []).map(f => f.properties).filter(p => bb.contains([p.lat, p.lon])).slice(0, 150);
    }
    const key = [Wx.at, Math.floor(Date.now() / (30 * 60000)), S.settings.level, cands.map(p => p.id).join(',')].join('|');   // demi-heure : aujourd'hui, un créneau passé ne compte plus
    if (TB.stripKey === key) return;
    TB.stripKey = key;
    TB.strip = cands.length ? { favs: isFav, days: Core.daysStrip(cands, S.settings.level, CTX, Date.now(), WX_DAYS) } : { favs: isFav, days: [], empty: true };
  }
  function initTimeBar() {
    const cv = $('#tb-tide');
    cv.addEventListener('pointerdown', e => { TB.drag = true; try { cv.setPointerCapture(e.pointerId); } catch { } tbFromPointer(e); });
    cv.addEventListener('pointermove', e => { if (TB.drag) tbFromPointer(e); });
    const end = () => { if (!TB.drag) return; TB.drag = false; setTimeout(() => setMapTime(mapT()), 0); };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('keydown', e => {
      const k = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (!k) return;
      e.preventDefault(); setMapTime(mapT() + k * Q15, { keep: true });
    });
    $('#tb-day').onclick = () => {
      TB.open = !TB.open; drawTimeBar(); renderTbPanel();
      if (TB.open && !TB.strip?.favs) setTimeout(() => { computeStrip(true); if (TB.open) { renderTbPanel(); drawTimeBar(); } }, 30);
    };
    $('#tb-now').onclick = () => setMapTime(null);
    $('#tb-panel').onclick = e => {
      const a = e.target.closest('[data-spot]');
      if (a) { e.preventDefault(); TB.open = false; drawTimeBar(); renderTbPanel(); goSpot(a.dataset.spot); return; }
      const b = e.target.closest('[data-day]'); if (!b) return;
      computeStrip(true);                             // la carte a pu bouger depuis l'ouverture du panneau
      const top = tbTop(b.dataset.day), t = mapT();   // meilleur moment du jour choisi ; sans prévision ni créneau : même heure que le jour affiché
      setMapTime(top ? top.best.t : midnight(b.dataset.day) + t - midnight(ymd(t)), { keep: true });
    };
    $('#tb-quick').onclick = e => {
      const b = e.target.closest('.chip'); if (!b) return;
      setMapTime(+b.dataset.t, { keep: true });
    };
    $('#btn-filters').onclick = () => filtersDialog();
    window.addEventListener('resize', () => drawTbTide());
    setInterval(() => { if (S.mapTime == null && document.visibilityState === 'visible') { drawTimeBar(); renderLabels(); updateLegend(); if (CurAnim.layer) { CurAnim.t = mapT(); CurAnim.layer.draw(); } } }, 60000);
    drawTimeBar();
  }

  // ------------------------------------------------------------------ étiquettes sur les zones (visibilité, profondeur, score)
  const LBL_ZOOM = 12, lblLayer = L.layerGroup(), LBL_W = { visi: 64, prof: 60, score: 48 };
  const depthCol = d => d <= 0.2 ? '#adb5bd' : d < 2 ? '#99e9f2' : d < 5 ? '#4dabf7' : d < 10 ? '#1c7ed6' : '#1864ab';
  function isDay(t) {
    const c = map ? map.getCenter() : { lat: 49.65, lng: -1.63 }, d = ymd(t);
    const sun = Wx.sun(sectorOf(c.lat, c.lng), midnight(d)) || Core.sunTimes(c.lat, c.lng, midnight(d));
    return !sun || (t >= sun.rise && t <= sun.set);
  }
  function labelOf(p, t, mode) {
    if (mode !== 'prof' && spotFerme(p)) return { txt: 'fermé', dot: '#e03131' };
    if (mode === 'visi') { const v = visiAt(p, t); return { txt: v.m >= 8 ? '8 m +' : `${fr1(Math.round(v.m * 2) / 2)} m`, dot: v.cat.color }; }
    if (mode === 'prof') { const d = depthAt(p, t); if (d == null) return null; return { txt: d <= 0.2 ? 'à sec' : `${fr1(Math.round(d * 2) / 2)} m`, dot: depthCol(d) }; }
    if (mode === 'score') { const r = scoreAt(p, t, S.settings.level); if (!r) return null; return { txt: String(Math.round(r.score)), dot: verdict(r.score).color }; }
    return null;
  }
  function renderLabels() {
    lblLayer.clearLayers();
    if (!map) return;
    if (!map.hasLayer(lblLayer)) lblLayer.addTo(map);
    const mode = S.filters.labels || 'visi', t = mapT();
    if (mode === 'none' || map.getZoom() < LBL_ZOOM || (mode === 'score' && !isDay(t))) return;
    const bb = map.getBounds().pad(0.1), pts = [];
    for (const f of S.shown || []) { const p = f.properties; if (bb.contains([p.lat, p.lon])) pts.push(p); }
    pts.sort((a, c) => (S.favs.has(c.id) - S.favs.has(a.id)) || ((c.area || 0) - (a.area || 0))); // favoris et grands spots d'abord
    const boxes = [], w = LBL_W[mode] || 60, hh = 22;
    for (const p of pts) {
      const c = map.latLngToContainerPoint([p.lat, p.lon]), bx = [c.x - w / 2, c.y - hh / 2, c.x + w / 2, c.y + hh / 2];
      if (boxes.some(o => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) continue; // pas d'étiquettes qui se chevauchent
      const l = labelOf(p, t, mode); if (!l) continue;
      boxes.push(bx);
      L.marker([p.lat, p.lon], { interactive: false, keyboard: false,
        icon: L.divIcon({ className: 'map-lbl', iconSize: null, html: `<span><i style="background:${l.dot}"></i>${l.txt}</span>` }) }).addTo(lblLayer);
      if (boxes.length >= 150) break;
    }
  }
  function updateLegend() {
    const lg = $('#legend-count'); if (!lg) return;
    const mode = S.filters.labels || 'visi', n = (S.shown || []).length, t = mapT();
    if (mode === 'none') { lg.textContent = `${n} spots affichés`; lg.classList.remove('two', 'lgd'); return; }
    const dots = arr => arr.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('');
    const head = { visi: 'Visibilité', prof: 'Profondeur', score: 'Score' }[mode];
    const night = mode === 'score' && !isDay(t), zoom = map && map.getZoom() < LBL_ZOOM;
    const leg = mode === 'visi' ? dots(VIS_CAT.map((c, i) => [c.color, ['> 5 m', '3–5', '1,5–3', '< 1,5'][i]]))
      : mode === 'prof' ? dots([['#99e9f2', '< 2 m'], ['#4dabf7', '2–5'], ['#1c7ed6', '5–10'], ['#1864ab', '> 10']])
      : dots([['#2b8a3e', '≥ 50'], ['#f59f00', '30–50'], ['#e03131', '< 30']]);
    lg.innerHTML = `<b>${head} ${esc(whenTxt(t))}</b>${night ? ' · de jour seulement' : zoom ? ' · zoomez pour voir les valeurs' : ''}<br>${leg}`;
    lg.classList.add('two', 'lgd');
  }

  // ------------------------------------------------------------------ filtres
  function filterCount() { const F = S.filters; return (F.levels.size < LV_ORDER.length ? 1 : 0) + (F.favs ? 1 : 0) + (F.verified ? 1 : 0) + (F.shallow ? 1 : 0); }
  function buildFilters() {
    const t = $('#f-type');
    t.innerHTML = Object.entries(TYPE).map(([k, v]) => `<button class="chip tchip" data-type="${k}" aria-pressed="${S.filters.types.has(k)}" type="button"><span class="dot" style="background:${v.color}"></span>${k === 'sj' ? 'St-Jacques' : v.label}</button>`).join('');
    if (S.filters.species) {   // mode espèce : un seul bouton, qui ramène aux types
      const sp = S.filters.species;
      t.innerHTML = `<button class="chip schip" data-act="sp-off" type="button" title="Revenir aux types de zones"><span class="dot" style="background:${ESP_COL}"></span>${esc(sp.nom)} · ${esc(spSpec(sp.spots).label)} <span class="x" aria-label="Fermer">✕</span></button>`;
    }
    t.onclick = e => {
      const b = e.target.closest('.chip'); if (!b) return;
      const F = S.filters;
      if (b.dataset.act === 'sp-off') { F.species = null; buildFilters(); refreshSpots(); return; }
      F.types.has(b.dataset.type) ? F.types.delete(b.dataset.type) : F.types.add(b.dataset.type);
      buildFilters(); refreshSpots(); saveFilters();
    };
    const n = filterCount(), bd = $('#f-badge');
    if (bd) { bd.textContent = n; bd.classList.toggle('hidden', !n); }
    $('#btn-filters')?.setAttribute('aria-label', `Filtres et étiquettes${n ? `, ${n} filtre${n > 1 ? 's' : ''} actif${n > 1 ? 's' : ''}` : ''}`);
  }
  function saveFilters() {
    const F = S.filters;
    kvSet('filters', { types: [...F.types], levels: [...F.levels], shallow: F.shallow, verified: F.verified, favs: !!F.favs, labels: F.labels || 'visi' }).catch(() => { });
  }
  const LBL_HELP = { visi: "Visibilité estimée en mètres, à l'heure affichée.", prof: "Profondeur au milieu du spot (sonde + marée), à l'heure affichée.",
    score: "Note du Conseil pour votre niveau, à l'heure affichée (de jour seulement).", none: 'Pas d\'étiquette : seulement les zones.' };
  function filtersDialog() {
    const F = S.filters;
    const sw = (k, label, sub) => `<label class="swrow"><span>${label}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span><input type="checkbox" role="switch" data-f="${k}"${F[k] ? ' checked' : ''}></label>`;
    openModal(`<div class="fs-head"><h2>Filtres et étiquettes</h2><button class="btn link" id="fs-reset" type="button">Réinitialiser</button></div>
      <h3>Niveau</h3><div class="seg3">${LV_ORDER.map(k => `<button type="button" class="chip" data-level="${k}" aria-pressed="${F.levels.has(k)}">${LEVEL[k]}</button>`).join('')}</div>
      <h3>Afficher seulement</h3>${sw('favs', '★ Mes favoris')}${sw('verified', 'Spots vérifiés', 'avec vos observations')}${sw('shallow', 'Faible profondeur', "moins de 2 m à l'heure affichée")}
      <h3>Étiquettes sur les zones</h3>
      <div class="segm" role="radiogroup" aria-label="Étiquettes sur les zones">${[['visi', 'Visibilité'], ['prof', 'Profondeur'], ['score', 'Score'], ['none', 'Aucune']].map(([k, l]) => `<button type="button" role="radio" data-lbl="${k}" aria-checked="${(F.labels || 'visi') === k}">${l}</button>`).join('')}</div>
      <p class="small muted" id="fs-help"></p>
      <div class="actions"><button class="btn primary" data-close type="button" id="fs-ok">OK</button></div>`, box => {
      const sync = () => {
        refreshSpots(); saveFilters(); buildFilters();
        $('#fs-ok', box).textContent = `Afficher ${(S.shown || []).length} spots`;
        $('#fs-help', box).textContent = LBL_HELP[F.labels || 'visi'];
      };
      const base = box.onclick;
      box.onclick = e => {
        base?.(e);
        const lv = e.target.closest('[data-level]'), lb = e.target.closest('[data-lbl]');
        if (lv) { const k = lv.dataset.level; F.levels.has(k) ? F.levels.delete(k) : F.levels.add(k); lv.setAttribute('aria-pressed', String(F.levels.has(k))); sync(); }
        if (lb) { F.labels = lb.dataset.lbl; $$('[data-lbl]', box).forEach(x => x.setAttribute('aria-checked', String(x === lb))); sync(); }
      };
      box.onchange = e => { const k = e.target.dataset?.f; if (k) { F[k] = e.target.checked; sync(); } };
      $('#fs-reset', box).onclick = () => {
        F.types = new Set(Object.keys(TYPE)); F.levels = new Set(LV_ORDER); F.favs = F.verified = F.shallow = false; F.labels = 'visi'; F.species = null;
        refreshSpots(); saveFilters(); buildFilters(); filtersDialog();
      };
      sync();
    });
  }

  function initMap() {
    map = L.map('map', { zoomControl: false, preferCanvas: true, tapHold: true });
    L.Popup.mergeOptions({ autoPanPaddingTopLeft: L.point(10, 170) });   // une bulle ne s'ouvre pas sous la barre de marée
    let view = null;
    try { view = JSON.parse(localStorage.getItem('view') || 'null'); } catch { }
    if (view) map.setView([view.lat, view.lng], view.z); else map.fitBounds([[49.53, -1.98], [49.75, -1.20]]);
    map.on('moveend', () => { try { const c = map.getCenter(); localStorage.setItem('view', JSON.stringify({ lat: c.lat, lng: c.lng, z: map.getZoom() })); } catch { } });
    map.on('moveend', () => { renderLabels(); updateLegend(); drawTimeBar(); });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
    spotsLayer = L.geoJSON(null, {
      style: spotStyle,
      onEachFeature: (f, layer) => layer.on('click', e => { L.DomEvent.stopPropagation(e); openSpot(f.properties.id); }),
    });
    mySpotsLayer = L.layerGroup();
    zonesLayer = L.geoJSON(null, {
      style: f => f.properties.kind === 'averifier' ? { color: '#c92a2a', weight: 2.5, dashArray: '3 9', fill: false } : ({ color: f.properties.kind === 'interdit' || f.properties.kind === 'culture' ? '#c92a2a' : '#9c36b5', weight: 1.5, dashArray: f.properties.kind === 'info' ? '6 6' : null, fillOpacity: f.properties.kind === 'info' ? 0.03 : 0.18 }),
      pointToLayer: (f, ll) => f.properties.kind === 'averifier' ? L.marker(ll, { icon: L.divIcon({ className: 'zone-q', html: '?', iconSize: [30, 30] }), title: f.properties.label })
        : L.circleMarker(ll, { radius: 7, color: '#c92a2a', fillOpacity: 0.4 }),
      onEachFeature: (f, layer) => layer.bindPopup(`<b>${esc(f.properties.label)}</b>${f.properties.info ? `<br>${esc(f.properties.info)}` : ''}`),
    });
    epavesLayer = L.geoJSON(null, {
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 5, color: f.properties.wreck ? '#212529' : '#868e96', weight: 2, fillColor: '#fff', fillOpacity: 0.9 }),
      onEachFeature: (f, layer) => { const p = f.properties; layer.bindPopup(`<b>${esc(p.nom || (p.wreck ? 'Épave' : 'Obstruction'))}</b><br>${esc(p.type)}${p.brassiage != null ? `<br>Brassiage : ${fr1(p.brassiage)} m (sous le zéro)` : ''}`); },
    });
    cablesLayer = L.geoJSON(null, { style: { color: '#ae3ec9', weight: 2, dashArray: '2 6' }, onEachFeature: (f, l) => l.bindPopup('Câble ou conduite sous-marine : ne pas mouiller') });
    tracksLayer = L.layerGroup();
    catchesLayer = L.layerGroup();
    accessLayer = L.layerGroup().addTo(map);
    applyLayers();
    map.on('click', e => {
      if (Route.active) return Route.add(e.latlng);
      if (!$('#sheet').classList.contains('hidden')) return closeSheet();
      depthPopup(e.latlng);
    });
    map.on('contextmenu', e => newSpotDialog(e.latlng));
    $('#btn-loc').onclick = locate;
    $('#btn-layers').onclick = layersDialog;
  }
  function applyLayers() {
    for (const [k, d] of Object.entries(BASES)) { const l = layerOf('b_' + k, d); if (k === S.settings.base) { if (!map.hasLayer(l)) l.addTo(map); } else map.removeLayer(l); }
    for (const [k, d] of Object.entries(OVERLAYS)) {
      const l = layerOf(k, d);
      if (S.settings.overlays.includes(k)) { if (!map.hasLayer(l)) l.addTo(map); } else map.removeLayer(l);
    }
    if (map.hasLayer(spotsLayer)) spotsLayer.bringToFront?.();
  }
  function layersDialog() {
    openModal(`<h2>Couches</h2>
      <h3>Fond de carte</h3>
      <div class="checks">${Object.entries(BASES).map(([k, d]) => `<label><input type="radio" name="base" value="${k}" ${S.settings.base === k ? 'checked' : ''}> ${d.name}</label>`).join('')}</div>
      <h3>Couches</h3>
      <div class="checks">${Object.entries(OVERLAYS).map(([k, d]) => `<label><input type="checkbox" name="ov" value="${k}" ${S.settings.overlays.includes(k) ? 'checked' : ''}> ${d.name}</label>`).join('')}</div>
      <p class="small"><b>Courants</b> : chaque flèche montre où va l'eau à l'heure choisie en haut de la carte (faites glisser la courbe de marée pour les voir tourner), sa couleur la force : ${CUR_KEY}. Vitesse en nœuds en zoomant. Atlas Shom, maille 2 km : près des pointes, le courant peut être bien plus fort.</p>
      <p class="muted small">Le relief Litto3D (Shom, lidar 2016-2018) montre très bien la roche (texture rugueuse) et le sable (lisse). La transparence satellite (Copernicus, maille 1 km) est l'image de la veille, souvent masquée par les nuages : jaune = eau claire, violet = eau trouble. Couches en ligne seulement.</p>
      <div class="actions"><button class="btn primary" data-close type="button">OK</button></div>`, box => {
      box.addEventListener('change', () => {
        S.settings.base = $('input[name=base]:checked', box).value;
        S.settings.overlays = $$('input[name=ov]:checked', box).map(i => i.value);
        applyLayers(); kvSet('settings', S.settings);
      });
    });
  }
  function locate() {
    if (!navigator.geolocation) return toast('Géolocalisation indisponible');
    navigator.geolocation.getCurrentPosition(p => {
      const ll = [p.coords.latitude, p.coords.longitude];
      if (!posMarker) posMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="my-pos"></div>', iconSize: [18, 18] }), interactive: false }).addTo(map);
      else posMarker.setLatLng(ll);
      map.setView(ll, Math.max(map.getZoom(), 14));
    }, e => toast('Position introuvable : ' + e.message), { enableHighAccuracy: true, timeout: 15000 });
  }

  // ------------------------------------------------------------------ fiche spot
  // cantonnements à crustacés aux limites introuvables ou imprécises : spots marqués par pipeline/cantonnements.py
  const CANTON_LARGE = (lieu, date) => `Un cantonnement à crustacés existe au large de ${lieu} (arrêté du ${date}, toujours applicable). La pêche sous-marine y est interdite. Ses limites restent introuvables en ligne : ce spot est peut-être dedans.`;
  const CANTON = {
    cosqueville: CANTON_LARGE('Cosqueville', '18 mai 1965'), quineville: CANTON_LARGE('Quinéville', '5 février 1980'),
    dielette: 'Un cantonnement à crustacés entoure la centrale de Flamanville, jusqu\'à la bouée cardinale ouest (arrêté du 16 novembre 1999). La pêche sous-marine y est interdite d\'après la FNPSA. Ses limites près de la côte sont imprécises : ce spot est peut-être dedans.',
  };
  function cantonHtml(p) {
    const c = CANTON[p.canton]; if (!c) return '';
    return `<div class="card warn-card" id="canton-card"><b>À vérifier avant d'y aller</b><br>${esc(c)} Limites à demander à la DDTM de la Manche : <a href="tel:+33250791500">02&nbsp;50&nbsp;79&nbsp;15&nbsp;00</a>.</div>`;
  }
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#v-carte').classList.remove('sheet-open'); accessLayer?.clearLayers(); }
  function openSheet(html) {
    const sh = $('#sheet'); $('.sheet-body', sh).innerHTML = html; sh.classList.remove('hidden'); sh.scrollTop = 0;
    $('#v-carte').classList.add('sheet-open');
    $('.sheet-close', sh).onclick = closeSheet;
  }
  function bottomBar(bottom) {
    const ent = Object.entries(bottom).sort((a, b) => b[1] - a[1]);
    return `<div class="bar">${ent.map(([k, v]) => `<span title="${esc(k)}" style="width:${v}%;background:${BOTTOM_COL[k] || '#ccc'}"></span>`).join('')}</div>
      <div class="small muted">${ent.map(([k, v]) => `${esc(k)} ${v} %`).join(' · ')}</div>`;
  }
  function depthNowHtml(p) {
    const now = Date.now();
    const th = Tides.height(p.port, now);
    if (th == null) return '<p class="muted small">Prédictions de marée hors période.</p>';
    const low = Tides.nextLow(p.port, now);
    const coef = low ? Tides.coefLow(low.t) : null;
    return `<div class="card"><b>Maintenant (${fmtTime(now)})</b> : hauteur d'eau ${fr1(th)} m → profondeur ≈ <b>${fr1(p.sond_med + th)} m</b> (${fr1(Math.max(0, p.sond_p10 + th))} à ${fr1(p.sond_p90 + th)} m)
      ${low ? `<br><b>Basse mer ${fmtTime(low.t)}</b> (${fmtDay(low.t)}) : ${fr1(low.h)} m${coef ? `, coef. ≈ ${coef}` : ''} → profondeur ≈ <b>${fr1(p.sond_med + low.h)} m</b>` : ''}
      <div class="small muted">Marée : ${esc(Tides.ports[p.port]?.name || p.port)} (estimation).</div></div>`;
  }
  function openSpot(id) {
    const f = S.byId.get(id); if (!f) return;
    const p = f.properties, ed = S.edits.get(id);
    const typeTag = `<span class="tag ${p.type}">${TYPE[p.type].label}</span>`;
    const lvl = `<span class="tag">${LEVEL[p.level]}</span>`;
    const conf = ed ? `<span class="tag ok">Vérifié le ${fmtDate(ed.last.date)}</span>` : p.bottom_conf === 'relief' ? '<span class="tag warn">Fond déduit du relief, à vérifier</span>' : '<span class="tag">Fond d\'après la carte Shom</span>';
    const cur = p.vmax >= 3 ? '<span class="tag bad">Courant fort</span>' : p.vmax >= 2 ? '<span class="tag warn">Courant marqué</span>' : '';
    const navTag = p.chenal_m === 0 ? '<span class="tag bad">Chenal / port</span>' : p.chenal_m < 300 ? '<span class="tag warn">Près d\'un chenal</span>'
      : p.edge && p.edge[0] > 300 ? '<span class="tag warn">Hors bande des 300 m</span>' : '';
    const why = { sj: 'Fond meuble (sable, gravier) peu accidenté : habitat de la coquille Saint-Jacques.', homard: 'Fond rocheux et accidenté : failles et trous à crustacés.', poisson: 'Roche avec relief marqué (tombants, têtes) : poste à poissons.' }[p.type];
    const edHtml = ed ? `<div class="card"><b>Mes observations</b> (${fmtDate(ed.last.date)})<br>
        ${ed.last.fond ? `Fond observé : <b>${esc(ed.last.fond)}</b><br>` : ''}
        ${(ed.last.vus || []).length ? `Vu : ${ed.last.vus.map(v => esc(VUS[v] || v)).join(', ')}<br>` : ''}
        ${ed.last.visi ? `Visibilité : ${fr1(ed.last.visi)} m<br>` : ''}${ed.last.prof ? `Profondeur relevée : ${fr1(ed.last.prof)} m<br>` : ''}
        ${ed.last.courant ? `Courant ressenti : ${esc(ed.last.courant)}<br>` : ''}${ed.last.note ? esc(ed.last.note) : ''}
        ${ed.history.length > 1 ? `<div class="small muted">${ed.history.length} observations enregistrées</div>` : ''}</div>` : '';
    openSheet(`<h2>${esc(p.name)}</h2>
      <div>${typeTag}${lvl}${conf}${cur}${navTag}</div>
      ${gisHtml(p)}
      ${cantonHtml(p)}
      ${atTimeHtml(p)}
      <p class="small">${why}</p>
      ${depthNowHtml(p)}
      <div class="card" id="cur-card"></div>
      <div class="card" id="visi-card"><b>Visibilité estimée</b> : calcul…</div>
      ${navHtml(p)}
      <div class="card" id="acc-card"><b>Accès depuis la terre</b> : recherche…</div>
      ${webcamHtml(p)}
      <dl class="kv">
        <dt>Sonde</dt><dd>médiane ${fr1(p.sond_med)} m, de ${fr1(p.sond_min)} à ${fr1(p.sond_max)} m sous le zéro</dd>
        <dt>Fond</dt><dd>${bottomBar(p.bottom)}</dd>
        <dt>Relief</dt><dd>${Math.round(p.rough * 100)} % de zones rugueuses, pente ${fr1(p.slope)}°</dd>
        <dt>Courant max</dt><dd>${currentText(p.vmax)}</dd>
        <dt>Exposition</dt><dd>${exposureText(p)}</dd>
        <dt>Rivage</dt><dd>à ≈ ${p.shore_m} m à pleine mer${p.edge ? `, ${p.edge[0]} m à basse mer` : ''}</dd>
        <dt>Surface</dt><dd>${(p.area / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ha</dd>
      </dl>
      ${edHtml}
      <div class="actions">
        <button class="btn primary" data-act="depart" type="button">Je pars ici</button>
        <button class="btn" data-act="fav" type="button">${S.favs.has(id) ? '★ Favori' : '☆ Favori'}</button>
        <button class="btn" data-act="obs" type="button">Après plongée : mettre à jour</button>
        <button class="btn" data-act="catch" type="button">Ajouter une prise ici</button>
        <button class="btn" data-act="offline" type="button">Préparer hors ligne</button>
        <a class="btn" id="itin" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}" target="_blank" rel="noopener">Itinéraire</a>
      </div>
      <p class="small muted">Zones générées automatiquement à partir des données Shom : à confirmer sur place. Respectez la réglementation locale.</p>`);
    fillCurCard(p);
    fillVisiCard(p);
    fillAccess(p);
    $('#sheet').onclick = async e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'obs') obsDialog(id);
      if (a.dataset.act === 'catch') catchDialog({ spot: id });
      if (a.dataset.act === 'depart') departDialog({ name: p.name, lat: p.lat, lon: p.lon });
      if (a.dataset.act === 'offline') prepareOffline({ lat: p.lat, lon: p.lon, label: p.name, spot: p });
      if (a.dataset.act === 'fav') {
        S.favs.has(id) ? S.favs.delete(id) : S.favs.add(id);
        await kvSet('favs', [...S.favs]);
        a.textContent = S.favs.has(id) ? '★ Favori' : '☆ Favori';
        refreshSpots(); toast(S.favs.has(id) ? 'Ajouté aux favoris' : 'Retiré des favoris');
      }
    };
  }

  let visiToken = 0;
  async function fillVisiCard(p) {
    const token = ++visiToken;
    let wxErr = false;
    try { await Wx.load(); } catch { wxErr = true; }
    const el = $('#visi-card'); if (!el || token !== visiToken) return;
    const now = Date.now(), v = visiAt(p, now);
    const later = [1, 2].map(k => { const v2 = visiAt(p, midnight(ymd(now + k * 24 * H)) + 10 * H); return `${k === 1 ? 'demain' : 'après-demain'} <span style="color:${v2.cat.color}">●</span> ${v2.cat.label} (${visTxt(v2.m)})`; });
    el.innerHTML = `<b>Visibilité estimée : <span style="color:${v.cat.color}">${v.cat.label}</span>, ${visTxt(v.m)}</b> <span class="small muted">(maintenant)</span>
      <br><span class="small">À 10h : ${later.join(' · ')}</span>
      ${v.factors.length ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${v.factors.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      ${wxErr && !Wx.data ? '<div class="small muted">Météo indisponible : estimation à partir de la marée, de la saison et de vos observations seulement.</div>' : ''}
      <div class="small" id="secchi-line">${satLine(p, now)}</div>
      <div class="small muted">Estimation, pas une mesure. Notez la visibilité après chaque plongée : elle corrige l'estimation (spots voisins compris) et cale la valeur satellite sur ce que vous voyez vraiment.</div>`;
  }
  function satLine(p, ms) {
    if (!Sat.data) return 'Satellite : données pas encore reçues (réseau).';
    const r = Sat.reading(p, ms);
    if (!r) return 'Satellite : pas de mesure exploitable ces derniers jours (nuages).';
    return `Satellite (Copernicus, maille ${r.res >= 4 ? '4 km' : '1 km'}) : eau claire jusqu'à <b>${fr1(r.zsd)} m</b> de profondeur (disque de Secchi) le ${fmtDate(r.t).slice(0, 5)}${r.dist >= 500 ? `, mesure à ${fr1(r.dist / 1000)} km du spot` : ''}.
      À l'horizontale, un plongeur voit en général moins loin : l'app compte ${fr1(Sat.k)} × cette valeur${Sat.kN ? `, d'après ${Sat.kN} de vos relevés` : ' (valeur par défaut, calée ensuite sur vos relevés)'}. Dans les petits fonds, le fond peut fausser la mesure.`;
  }

  // ------------------------------------------------------------------ clarté satellite (clarte.json publié chaque jour par GitHub)
  const CLARTE_URL = 'https://raw.githubusercontent.com/sephirock-dev/spots-chasse/clarte/clarte.json';
  async function loadClarte() {
    let j = null;
    try {
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(CLARTE_URL, { cache: 'no-cache', signal: ctl.signal }); clearTimeout(tm);
      if (r.ok) { j = await r.json(); try { localStorage.setItem('clarte', JSON.stringify(j)); } catch { } }
    } catch { }
    if (!j) { try { j = JSON.parse(localStorage.getItem('clarte') || 'null'); } catch { } }
    if (!j) return;
    Sat.init(j);
    if (j.overlay && j.overlay !== SECCHI) {
      SECCHI = j.overlay;
      if (live.secchi) { map.removeLayer(live.secchi); delete live.secchi; applyLayers(); }
    }
    await updateSatPairs();
    renderLabels(); updateLegend();
  }
  async function updateSatPairs() { // couples (visibilité notée, valeur satellite du jour) : calent le rapport visibilité / Secchi
    if (!Sat.data) return;
    const pairs = await kvGet('satPairs', []), seen = new Set(pairs.map(x => x.id + '@' + x.date));
    let add = 0;
    for (const [id, e] of S.edits) {
      const f = S.byId.get(id); if (!f) continue;
      for (const o of e.history || []) {
        if (o.visi == null || seen.has(id + '@' + o.date)) continue;
        const r = Sat.reading(f.properties, o.date);
        if (!r || r.gapfree || Math.abs(o.date - r.t) > 30 * H) continue;
        pairs.push({ id, date: o.date, visi: o.visi, zsd: r.zsd }); seen.add(id + '@' + o.date); add++;
      }
    }
    if (add) await kvSet('satPairs', pairs.slice(-200));
    satCalib(pairs);
  }
  function satCalib(pairs) {
    const r = pairs.map(x => x.visi / x.zsd).filter(x => x > 0 && isFinite(x)).sort((a, b) => a - b), n = r.length;
    if (!n) { Sat.k = 0.6; Sat.kN = 0; return; }
    const med = n % 2 ? r[n >> 1] : (r[n / 2 - 1] + r[n / 2]) / 2;
    Sat.k = clamp((2 * 0.6 + n * med) / (2 + n), 0.2, 1.5); Sat.kN = n;
  }

  function atTimeHtml(p) { // conditions à l'heure choisie sur la carte (si ce n'est pas maintenant)
    if (S.mapTime == null) return '';
    const t = S.mapTime, d = depthAt(p, t), v = visiAt(p, t), c = Cur.at(p, t), sc = isDay(t) ? scoreAt(p, t, S.settings.level) : null, e = edgeAt(p, t), parts = [];
    if (d != null) parts.push(`profondeur ${d <= 0.2 ? 'à sec' : `≈ ${fr1(d)} m`}`);
    if (c) parts.push(`courant ${fr1(c.kn)} nd vers ${Core.dirName(c.dir)}`);
    parts.push(`visibilité ${visTxt(v.m)}`);
    if (sc) parts.push(`score ${Math.round(sc.score)}/100`);
    if (e != null && e > 300) parts.push('hors bande des 300 m');
    return `<div class="card attime"><b>À l'heure affichée : ${esc(whenTxt(t))}</b><br><span class="small">${parts.join(' · ')}</span></div>`;
  }

  // ------------------------------------------------------------------ bande des 300 m et chenaux
  function navHtml(p) {
    const e = edgeAt(p, Date.now()), lines = [];
    if (p.chenal_m === 0) lines.push('<b style="color:#c92a2a">Dans un chenal ou une zone portuaire</b> : passage de bateaux. La plongée y est en général interdite : renseignez-vous auprès de la capitainerie.');
    else if (p.chenal_m < 300) lines.push(`<b>Chenal ou entrée de port à ≈ ${p.chenal_m} m</b> : passage de bateaux, soyez bien visible.`);
    if (e != null) lines.push(e > 300 ? `<b>Hors de la bande des 300 m</b> en ce moment (≈ ${e} m du bord de l'eau) : les bateaux n'ont pas à y ralentir. Bouée bien visible avec pavillon, restez près d'elle.`
      : `Dans la bande des 300 m en ce moment (≈ ${e} m du bord de l'eau) : vitesse des bateaux limitée à 5 nœuds.`);
    if (p.edge) lines.push(`<span class="small muted">La bande se compte depuis le bord de l'eau : ici ≈ ${p.edge[0]} m à basse mer de vives-eaux, ${p.shore_m} m à pleine mer.</span>`);
    return `<div class="card" id="nav-card"><b>Navigation</b><br>${lines.join('<br>')}</div>`;
  }
  function navLayer() {
    const g = L.layerGroup();
    g.on('add', async () => {
      if (g._loaded) return; g._loaded = true;
      try {
        const j = await fetch('data/navigation.geojson').then(r => r.json());
        const ST = { b300pm: { color: '#d6336c', weight: 3, opacity: 0.95 }, b300bm: { color: '#0ca678', weight: 3, opacity: 0.95, dashArray: '9 7' },
          chenal: { color: '#5f3dc4', weight: 1.5, fillColor: '#5f3dc4', fillOpacity: 0.28 }, port: { color: '#343a40', weight: 1, fillColor: '#868e96', fillOpacity: 0.22 } };
        L.geoJSON(j, {
          style: f => ST[f.properties.kind] || {},
          pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 4, color: '#fff', weight: 1, fillColor: f.properties.side === 'rouge' ? '#e03131' : '#2b8a3e', fillOpacity: 1 }),
          onEachFeature: (f, l) => l.bindPopup(navPopup(f.properties)),
        }).addTo(g);
      } catch { g._loaded = false; toast('Bande des 300 m : données indisponibles'); }
    });
    return g;
  }
  function navPopup(pr) {
    if (pr.kind === 'b300pm') return '<b>Limite des 300 m à pleine mer</b><br>La bande des 300 m se compte depuis le bord de l\'eau : à marée basse, elle s\'étend jusqu\'au trait vert en tirets. Dans la bande, les bateaux sont limités à 5 nœuds ; au-delà, rien ne les oblige à ralentir.';
    if (pr.kind === 'b300bm') return '<b>Limite des 300 m à basse mer de vives-eaux</b><br>Mesurée depuis le bord de l\'eau quand la mer est à 1 m au-dessus du zéro des cartes (estran Litto3D). Au-delà de ce trait, vous êtes hors de la bande, quelle que soit la marée.';
    if (pr.kind === 'chenal') return '<b>Chenal ou entrée de port</b><br>Repéré par le balisage latéral du Shom. Passage de bateaux : n\'y plongez pas, la plongée et la pêche y sont souvent interdites (capitainerie).';
    if (pr.kind === 'port') return '<b>Zone portuaire de Cherbourg</b><br>Navigation réglementée (Instructions nautiques). Plongée interdite sans autorisation.';
    if (pr.kind === 'marque') return `<b>${pr.type === 'bouée' ? 'Bouée' : 'Balise'} latérale ${pr.side === 'rouge' ? 'bâbord (rouge)' : 'tribord (verte)'}</b>${pr.name ? '<br>' + esc(pr.name) : ''}`;
    return '';
  }

  // ------------------------------------------------------------------ webcams
  function webcamHtml(p) {
    const list = (S.webcams || []).map(w => ({ ...w, d: haversine([p.lat, p.lon], [w.lat, w.lon]) })).filter(w => w.d < 25000).sort((a, b) => a.d - b.d).slice(0, 3);
    if (!list.length) return '';
    return `<div class="card"><b>Webcams proches</b> <span class="small muted">(sites externes)</span><br>${list.map(w => `<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.name)}</a> <span class="small muted">· ${fr1(w.d / 1000)} km${w.note ? ' · ' + esc(w.note) : ''}</span>`).join('<br>')}
      <div class="small muted">Pour juger l'état de la mer (houle, vent, couleur de l'eau) avant de partir.</div></div>`;
  }

  // ------------------------------------------------------------------ courants animés (atlas Shom)
  const CurAnim = { t: null, layer: null };
  const curColor = kn => kn < 0.5 ? '#3bc9db' : kn < 1.5 ? '#1c7ed6' : kn < 3 ? '#f59f00' : '#e03131';
  function curAnimLayer() {
    const Lyr = L.Layer.extend({
      onAdd(m) {
        this._c = L.DomUtil.create('canvas', 'cur-canvas leaflet-zoom-hide');
        m.getPanes().overlayPane.appendChild(this._c);
        m.on('moveend zoomend resize', this._reset, this);
        CurAnim.layer = this; CurAnim.t = mapT();
        this._reset();
      },
      onRemove(m) { this._c.remove(); m.off('moveend zoomend resize', this._reset, this); CurAnim.layer = null; },
      _reset() {
        const m = this._map, sz = m.getSize(), dpr = window.devicePixelRatio || 1;
        L.DomUtil.setPosition(this._c, m.containerPointToLayerPoint([0, 0]));
        this._c.width = sz.x * dpr; this._c.height = sz.y * dpr; this._c.style.width = sz.x + 'px'; this._c.style.height = sz.y + 'px';
        this.draw();
      },
      draw() {
        const c = this._c, m = this._map; if (!c || !m) return;
        const g = c.getContext('2d'), dpr = window.devicePixelRatio || 1, W = c.width / dpr, Hh = c.height / dpr;
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
        const fr = Cur.ready ? Cur.frame(CurAnim.t) : null;
        if (!fr) return;
        const scale = clamp(10 * Math.pow(2, (m.getZoom() - 10) * 0.6), 6, 40); // pixels par nœud (racine)
        g.lineCap = 'round'; g.lineJoin = 'round';
        for (let k = 0; k < Cur.np; k++) {
          const kn = fr.kn[k]; if (kn < 0.05) continue;
          const pt = m.latLngToContainerPoint(Cur.pts[k]);
          if (pt.x < -30 || pt.y < -30 || pt.x > W + 30 || pt.y > Hh + 30) continue;
          const a = fr.dir[k] * Math.PI / 180, len = clamp(scale * Math.sqrt(kn) * 1.6, 6, 70);
          const dx = Math.sin(a) * len, dy = -Math.cos(a) * len, x0 = pt.x - dx / 2, y0 = pt.y - dy / 2, x1 = pt.x + dx / 2, y1 = pt.y + dy / 2;
          const col = curColor(kn), hw = Math.max(4, len * 0.28);
          g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
          g.strokeStyle = col; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
          g.fillStyle = col; g.beginPath(); g.moveTo(x1, y1);
          g.lineTo(x1 - hw * Math.sin(a - 0.45), y1 + hw * Math.cos(a - 0.45));
          g.lineTo(x1 - hw * Math.sin(a + 0.45), y1 + hw * Math.cos(a + 0.45)); g.closePath(); g.fill();
          if (m.getZoom() >= 12) { g.font = '600 11px system-ui, sans-serif'; g.fillStyle = '#212529'; g.fillText(fr1(kn), pt.x + 6, pt.y - 6); }
        }
      },
    });
    return new Lyr();
  }
  const CUR_KEY = `<span class="legend-cur">${[[0.2, '&lt; 0,5 nd'], [1, '0,5–1,5'], [2, '1,5–3'], [4, '&gt; 3']].map(([k, t]) => `<i style="background:${curColor(k)}"></i>${t}`).join(' ')}</span>`;

  // ------------------------------------------------------------------ compte-rendu de sortie
  const VIS_CHIPS = [{ label: '< 1,5 m', v: 1 }, { label: '1,5 à 3 m', v: 2.2 }, { label: '3 à 5 m', v: 4 }, { label: '> 5 m', v: 6 }];
  function spotTimes(o) { // temps passé dans chaque spot traversé par la trace
    const tr = o.track || [], ids = o.spots || [], acc = new Map();
    if (tr.length < 2 || !ids.length) return [];
    const feats = ids.map(id => S.byId.get(id)).filter(Boolean);
    const step = Math.max(1, Math.floor(tr.length / 600)), timed = tr.every(p => p[2]);
    for (let i = step; i < tr.length; i += step) {
      const [la, lo, t] = tr[i];
      const dt = timed ? clamp(t - tr[i - step][2], 0, 5 * 60000) : 60000;
      for (const f of feats) {
        const p = f.properties;
        if (Math.abs(p.lat - la) > 0.006 || Math.abs(p.lon - lo) > 0.009 || !pointInFeature([lo, la], f.geometry)) continue;
        const a = acc.get(p.id) || { id: p.id, ms: 0, t0: t || o.start, t1: t || o.start }; a.ms += dt; if (t) a.t1 = t; acc.set(p.id, a);
        break;
      }
    }
    return [...acc.values()].sort((a, b) => b.ms - a.ms);
  }
  function reportDialog(o) {
    const times = spotTimes(o).slice(0, 4);
    const n = S.catches.filter(c => c.outing === o.id || (c.date >= o.start && c.date <= (o.end || o.start) + 2 * H)).reduce((a, c) => a + (c.count || 1), 0);
    const chips = (k, arr) => `<div class="chipset" data-k="${k}">${arr.map(c => `<button type="button" class="chip" aria-pressed="false" data-v="${esc(c.v)}">${esc(c.label)}</button>`).join('')}</div>`;
    openModal(`<h2>Compte-rendu de sortie</h2>
      <p class="small">${esc(fmtDay(o.start))} · ${fmtTime(o.start)}–${fmtTime(o.end || o.start)} (${fmtDur((o.end || o.start) - o.start)}) · ${fr1((o.dist || 0) / 1000)} km · ${n} prise${n > 1 ? 's' : ''}</p>
      ${times.length ? `<p class="small muted">Deux touches par spot suffisent : vos réponses corrigent la visibilité estimée, marquent le spot comme vérifié et calent la mesure satellite.</p>` + times.map(t => `<div class="card rep" data-id="${esc(t.id)}">
        <b>${esc(spotName(t.id))}</b> <span class="small muted">· ${fmtDur(t.ms)} sur le spot</span>
        <div class="small">Visibilité</div>${chips('visi', VIS_CHIPS)}
        <div class="small">Fond</div>${chips('fond', FONDS.map(f => ({ label: f, v: f })))}
        <div class="small">Courant</div>${chips('courant', ['faible', 'moyen', 'fort'].map(c => ({ label: c, v: c })))}</div>`).join('')
      : '<p class="small">La trace ne traverse aucun spot de l\'app : notez vos impressions ci-dessous.</p>'}
      <label class="field">Note de la sortie <textarea id="rp-note" rows="2" style="font-family:inherit;font-size:16px;min-height:60px">${esc(o.note || '')}</textarea></label>
      <div class="actions"><button class="btn primary" id="rp-save" type="button">Enregistrer</button><button class="btn" data-close type="button">Plus tard</button></div>`, box => {
      box.addEventListener('click', e => {
        const b = e.target.closest('.chipset .chip'); if (!b) return;
        const on = b.getAttribute('aria-pressed') !== 'true';
        b.parentElement.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      $('#rp-save', box).onclick = async () => {
        let k = 0;
        for (const el of $$('.rep', box)) {
          const get = key => el.querySelector(`.chipset[data-k=${key}] .chip[aria-pressed=true]`)?.dataset.v;
          const visi = get('visi'), fond = get('fond'), cour = get('courant');
          if (!visi && !fond && !cour) continue;
          const t = times.find(x => x.id === el.dataset.id);
          const ob = { date: Math.round((t.t0 + t.t1) / 2), fond: fond || null, vus: [], visi: visi ? +visi : null, prof: null, courant: cour || null, note: 'Compte-rendu de sortie', outing: o.id };
          const prev = S.edits.get(t.id) || { id: t.id, history: [] };
          prev.history = prev.history.filter(h => h.outing !== o.id);
          prev.history.push(ob); prev.history.sort((a, b) => a.date - b.date); prev.last = prev.history[prev.history.length - 1];
          await DB.put('edits', prev); S.edits.set(t.id, prev); k++;
        }
        o.note = $('#rp-note', box).value.trim(); o.report = Date.now();
        await DB.put('outings', o);
        closeModal(); refreshSpots(); renderSorties(); updateSatPairs().catch(() => { });
        toast(k ? `Compte-rendu enregistré : ${k} spot${k > 1 ? 's' : ''} mis à jour` : 'Compte-rendu enregistré');
      };
    });
  }

  // ------------------------------------------------------------------ quoi chasser ce mois-ci
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  // présence près des côtes du Cotentin, de janvier à décembre : 0 rare, 1 possible, 2 bonne période, 3 pleine saison
  const CAL = {
    sj: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], homard: [1, 1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1], tourteau: [1, 1, 1, 2, 2, 3, 3, 3, 3, 3, 2, 1],
    araignee: [0, 0, 1, 2, 3, 3, 3, 3, 2, 1, 1, 0], etrille: [2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 2], bar: [1, 1, 1, 2, 3, 3, 3, 3, 3, 3, 2, 1],
    lieu: [1, 1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1], vieille: [1, 1, 1, 2, 3, 3, 3, 3, 3, 2, 2, 1], dorade: [0, 0, 0, 1, 2, 3, 3, 3, 3, 2, 1, 0],
    mulet: [1, 1, 1, 2, 2, 3, 3, 3, 3, 3, 2, 1], seiche: [0, 0, 1, 3, 3, 3, 2, 1, 1, 1, 0, 0],
    ormeau: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], dorade_royale: [0, 0, 0, 0, 1, 1, 2, 3, 3, 2, 1, 0], congre: [2, 2, 2, 2, 2, 3, 3, 3, 3, 2, 2, 2],
    plie: [1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1, 1], sole: [1, 1, 1, 2, 2, 3, 3, 3, 2, 2, 1, 1], turbot: [0, 0, 0, 1, 2, 3, 3, 3, 2, 1, 0, 0],
    rouget: [0, 0, 0, 0, 1, 2, 3, 3, 3, 2, 1, 0],
    coque: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], palourde: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], amande: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], couteau: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
    moule: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], huitre: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], bigorneau: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], patelle: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
    bouquet: [1, 0, 0, 1, 2, 2, 3, 3, 3, 3, 2, 1], crevette_grise: [0, 0, 1, 2, 3, 3, 3, 3, 3, 2, 1, 0], crabe_vert: [1, 1, 1, 2, 3, 3, 3, 3, 3, 3, 2, 1],
  };
  const CAL_NOTE = {
    sj: 'Sédentaire : présente toute l\'année, pêche limitée à la saison d\'ouverture.',
    homard: 'Plus actif et plus près du bord quand l\'eau se réchauffe ; l\'hiver, plus profond et terré.',
    tourteau: 'Se rapproche des côtes en été et en automne.',
    araignee: 'Arrive près des côtes au printemps (mue, reproduction), repart vers le large à l\'automne.',
    etrille: 'Toute l\'année dans les roches et les algues ; belle saison de la fin de l\'été à l\'automne.',
    bar: 'Remonte le long des côtes au printemps, très présent de mai à octobre.',
    lieu: 'Sur les roches et les épaves, de la fin du printemps à l\'automne.',
    vieille: 'Poisson de roche sédentaire, facile à approcher l\'été.',
    dorade: 'Arrive au printemps (nids sur le gravier), repart à l\'automne.',
    mulet: 'Près des côtes et des ports de la fin du printemps à l\'automne.',
    seiche: 'Vient pondre près des côtes d\'avril à juin.',
    ormeau: 'Sédentaire sous les blocs du bas de l\'estran : seulement aux grandes marées, pendant la saison d\'ouverture.',
    dorade_royale: 'Visiteuse de l\'été et de l\'automne, moins fréquente au nord du Cotentin.',
    congre: 'Sédentaire dans les trous et les épaves, toute l\'année.',
    plie: 'Sur le sable des baies, plus près du bord à la belle saison.',
    sole: 'Sur le sable, surtout active la nuit ; plus près du bord l\'été.',
    turbot: 'Sur les bancs de sable et de gravier, près des côtes en été.',
    rouget: 'Arrive avec l\'eau chaude, de l\'été à l\'automne.',
  };
  const CAL_TARGET = { sj: ['sj', 'plie', 'sole', 'turbot'], homard: ['homard', 'tourteau', 'araignee', 'etrille', 'congre'], poisson: ['bar', 'lieu', 'vieille', 'dorade', 'dorade_royale', 'mulet', 'rouget', 'seiche'] };
  const LV_TXT = ['rare', 'possible', 'bonne période', 'pleine saison'];
  function myCatchMonth(id, mo) { return S.catches.filter(c => c.species === id && +ymd(c.date).slice(5, 7) - 1 === mo).reduce((a, c) => a + (c.count || 1), 0); }
  function seasonHtml(type, dayStr) {
    const ms = midnight(dayStr) + 12 * H, mo = +dayStr.slice(5, 7) - 1;
    const rows = (CAL_TARGET[type] || []).map(id => ({ id, r: ruleOf(id), lv: CAL[id]?.[mo] ?? 0, closed: seasonState(ruleOf(id), ms), mine: myCatchMonth(id, mo) }))
      .sort((a, b) => (!!a.closed - !!b.closed) || b.lv - a.lv);
    return `<b>À chercher en ${MOIS[mo]}</b> · <a href="#" data-act="cal" class="small">calendrier de l'année</a>
      <ul class="season">${rows.map(x => `<li><span class="lv lv${x.closed ? 'x' : x.lv}"></span><a href="#" data-esp="${esc(x.id)}"><b>${esc(x.r.nom)}</b></a>
        ${x.closed ? `<span class="tag bad">Pêche ${esc(x.closed)}</span>` : `<span class="small">${LV_TXT[x.lv]}</span>`}
        ${x.r.taille_min_cm ? `<span class="small muted"> · maille ${fr1(x.r.taille_min_cm)} cm${x.r.mesure ? ' (' + esc(x.r.mesure) + ')' : ''}</span>` : ''}${x.r.quota_jour ? `<span class="small muted"> · ${x.r.quota_jour} par jour</span>` : ''}
        ${x.mine ? `<span class="small" style="color:#2b8a3e"> · vos prises en ${MOIS[mo]} : ${x.mine}</span>` : ''}
        <br><span class="small muted">${esc(CAL_NOTE[x.id] || '')}</span></li>`).join('')}</ul>
      <div class="small muted">Tendances générales pour le Cotentin, à confirmer par vos sorties. Tailles, quotas et périodes : réglages (à vérifier auprès de la DDTM).</div>`;
  }
  function calendarDialog() {
    const year = +ymd(Date.now()).slice(0, 4);
    const ids = [...new Set([...Object.values(CAL_TARGET).flat(), ...S.rules.map(r => r.id)])].filter(id => CAL[id]);
    openModal(`<h2>Calendrier de l'année</h2>
      <div class="calwrap"><table class="cal"><thead><tr><th></th>${MOIS.map(m => `<th>${m[0].toUpperCase()}</th>`).join('')}</tr></thead><tbody>
      ${ids.map((id, i) => `${ruleOf(id).pied && !(i && ruleOf(ids[i - 1]).pied) ? '<tr><th colspan="13" class="cal-sep">À pied</th></tr>' : ''}<tr><th><a href="#" data-esp="${esc(id)}">${esc(ruleOf(id).nom)}</a></th>${CAL[id].map((lv, mo) => {
        const closed = seasonState(ruleOf(id), Date.UTC(year, mo, 15, 12));
        return `<td class="lv${closed ? 'x' : lv}" title="${esc(closed ? 'fermée' : LV_TXT[lv])}"></td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="small"><span class="lv lv3"></span> pleine saison <span class="lv lv2"></span> bonne période <span class="lv lv1"></span> possible <span class="lv lv0"></span> rare <span class="lv lvx"></span> pêche fermée (d'après vos règles)</p>
      <p class="small muted">Présence près des côtes du Cotentin : tendances générales, variables selon l'année et la température de l'eau.</p>
      <div class="actions"><button class="btn primary" data-close type="button">Fermer</button></div>`);
  }

  // ------------------------------------------------------------------ espèces : fiches (reconnaître, réglementation, où et quand, vos prises)
  const Esp = { data: null, q: '', mode: 'tout' };   // mode : tout, apnee ou pied
  const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  async function loadEspeces() {
    if (!Esp.data) Esp.data = await fetch('data/especes.json').then(r => r.json());
    return Esp.data;
  }
  const md = s => s.split('-').reverse().join('/');
  function ruleLines(r, ms) {   // lignes de réglementation d'une espèce, avec l'état du jour
    if (!r || r.id === 'autre') return [];
    const out = [], closed = seasonState(r, ms);
    out.push(closed ? `<span class="tag bad">Fermée aujourd'hui</span> ${esc(closed.replace(/^fermée /, ''))}`
      : `<span class="tag ok">Ouverte aujourd'hui</span>${r.ouverture ? ` du ${md(r.ouverture)} au ${md(r.fermeture)}` : r.fermeture_debut ? ` (fermée du ${md(r.fermeture_debut)} au ${md(r.fermeture_fin)})` : ''}`);
    out.push(r.taille_min_cm ? `Taille minimale : <b>${fr1(r.taille_min_cm)} cm</b>` : r.poids_min_g ? `Poids minimal : <b>${r.poids_min_g} g</b>` : 'Pas de taille minimale légale');
    if (r.quota_jour || r.quota_txt) out.push(`Au plus <b>${esc(r.quota_txt || r.quota_jour)}</b> par pêcheur et par jour`);
    if (r.outils || r.outils_pied) out.push(`Outils permis${r.outils ? '' : ' à pied'} : ${esc(r.outils || r.outils_pied)}`);
    if (r.marquage) out.push('Marquage obligatoire : bas de la nageoire caudale coupé, dès le retour au rivage');
    if (r.recfishing) out.push('Enregistrement et déclaration sous 24 h sur l\'appli RecFishing');
    if (r.note) out.push(esc(r.note).replace(/ ([:;])/g, '\u00a0$1'));   // la ponctuation ne passe pas seule à la ligne
    return out;
  }
  function espStatus(r, ms, coef = '') {   // résumé court pour la liste
    if (!r || r.id === 'autre') return '';
    const closed = seasonState(r, ms);
    return closed ? `<span class="tag bad">Fermée</span>${coef}` : `<span class="tag ok">Ouverte</span>${coef}${r.taille_min_cm ? ` <span class="small">${fr1(r.taille_min_cm)} cm</span>` : r.poids_min_g ? ` <span class="small">${r.poids_min_g} g</span>` : ''}${r.quota_jour || r.quota_txt ? ` <span class="small muted">·\u00a0${esc(r.quota_txt || r.quota_jour)}/jour</span>` : ''}`;
  }
  async function renderEspeces() {
    const d = await loadEspeces(), now = Date.now(), mo = +ymd(now).slice(5, 7) - 1, q = norm(Esp.q);
    const autre = { apnee: 'pied', pied: 'apnee' }[Esp.mode];   // « En apnée » écarte ce qui ne se prend qu'à pied, et l'inverse
    const list = d.especes.filter(e => e.mode !== autre && (!q || norm(e.nom + ' ' + e.latin).includes(q)));
    $$('#e-mode .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === Esp.mode)));
    $('#e-list').innerHTML = d.groupes.map(([g, label]) => {
      const items = list.filter(e => e.groupe === g);
      if (!items.length) return '';
      return `<h3>${esc(label)}</h3>` + items.map(e => {
        const r = S.rules.find(x => x.id === e.id), lv = CAL[e.id]?.[mo];
        return `<button class="esp" data-esp="${e.id}" type="button">
          <img src="data/especes/${e.id}.jpg" alt="" loading="lazy" width="96" height="72">
          <span class="esp-t"><b>${esc(e.nom)}</b> <i class="small muted">${esc(e.latin)}</i><br>
          ${e.groupe === 'danger' ? '<span class="tag bad">À éviter</span>' : espStatus(r, now, Core.COEF[e.id] && (Esp.mode === 'pied' || e.mode === 'pied') ? `<span class="tag coef">${coefTxt(Core.COEF[e.id])}</span>` : '')}
          ${lv != null && e.groupe !== 'danger' && (lv < 3 || Esp.mode !== 'pied') ? `<span class="small muted"> · ${MOIS[mo]} : ${LV_TXT[lv]}</span>` : ''}</span></button>`;
      }).join('');
    }).join('') || '<p class="muted">Aucune espèce ne correspond.</p>';
    $('#e-rules').innerHTML = `<summary><b>Règles de la chasse sous-marine</b> <span class="small muted">· vérifiées le ${md(d.verifie)}</span></summary>
      <ul class="small">${d.general.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="small muted">Sources : ${d.sources.map(esc).join(' ; ')}. Les règles changent chaque année : à revérifier en janvier, et en cas de doute auprès de la DDTM de la Manche.</p>`;
    $('#e-rules-pied').innerHTML = `<summary><b>Règles de la pêche à pied</b> <span class="small muted">· vérifiées le ${md(d.verifie_pied)}</span></summary>
      <ul class="small">${d.general_pied.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${santeLiens()}
      <p class="small muted">Sources : ${d.sources_pied.map(esc).join(' ; ')}.</p>`;
    coefDetails($('#e-coef')); $('#e-coef').classList.toggle('hidden', Esp.mode === 'apnee');
    $('#e-rules').classList.toggle('hidden', Esp.mode === 'pied'); $('#e-rules-pied').classList.toggle('hidden', Esp.mode === 'apnee');
  }
  const santeLiens = () => `<p class="small links"><a href="${FAM_LIENS.atlas}" target="_blank" rel="noopener">Atlas sanitaire (A, B, C)</a> <a href="${FAM_LIENS.interdits}" target="_blank" rel="noopener">Interdictions du moment</a></p>`;
  // avant de manger un coquillage : où c'est interdit, et ce que veut dire le classement de la zone
  function santeCard(e) {
    if (!e.sante) return '';
    return `<div class="card warn-card"><b>Avant d'en manger</b><ul>
      <li>Interdit toute l'année dans les ports, les havres, la rade de Cherbourg et à l'embouchure de la Saire et de la Sinope.</li>
      ${e.sante === 'filtreur' ? '<li>Ce coquillage filtre l\'eau et garde ce qui la pollue. Zone classée A ou B : permis, bien cuit. Zone C : interdit. Zone non classée : aucune garantie, on relâche.</li>' : ''}
      <li>Pour les enfants, toujours bien cuit. Après de fortes pluies, on ne ramasse rien.</li></ul>${santeLiens()}</div>`;
  }
  function myCatchesOf(id) {
    const cs = S.catches.filter(c => c.species === id);
    if (!cs.length) return '';
    const n = cs.reduce((a, c) => a + (c.count || 1), 0), big = cs.reduce((m, c) => Math.max(m, c.size || 0), 0);
    const by = (key) => { const m = new Map(); cs.forEach(c => { const k = key(c); if (k != null) m.set(k, (m.get(k) || 0) + (c.count || 1)); }); return [...m].sort((a, b) => b[1] - a[1]); };
    const spots = by(c => c.spot).slice(0, 3).map(([k, v]) => `${esc(spotName(k))} (${v})`), months = by(c => +ymd(c.date).slice(5, 7) - 1).slice(0, 3).map(([k, v]) => `${MOIS[k]} (${v})`);
    return `<div class="card"><b>Vos prises</b><br>${n} au total${big ? ` · la plus grande : ${fr1(big)} cm` : ''}
      ${spots.length ? `<br><span class="small">Meilleurs spots : ${spots.join(', ')}</span>` : ''}${months.length ? `<br><span class="small">Meilleurs mois : ${months.join(', ')}</span>` : ''}</div>`;
  }
  function coefFiche(e, r, now) { // coefficient nécessaire à pied, et prochaine date (Saint-Jacques et huîtres : bouton « Jours à pied »)
    const c = Core.COEF[e.id]; if (!c) return '';
    const n = c[0] && e.id !== 'sj' && e.id !== 'huitre' ? Core.coefNext(c[0], now, t => !seasonState(r || {}, t)) : null, mieux = c[1] ? `, mieux à partir de ${c[1]}` : '';
    return `<li><b>${e.mode === 'deux' ? 'Marée, à pied' : 'Marée'}</b>\u00a0: ${c[0] ? `coefficient ${c[0]} et plus${mieux}` : `toutes les basses mers${mieux}`}.${n ? ` Prochaine date, de jour : ${esc(fmtDay(n.t))} (coef. ${n.coef}).` : ''}</li>`;
  }
  async function especeDialog(id, back) {   // back : fenêtre à rouvrir en quittant la fiche (la plage d'où l'on vient)
    const d = await loadEspeces(), e = d.especes.find(x => x.id === id); if (!e) return;
    const r = S.rules.find(x => x.id === id), now = Date.now(), mo = +ymd(now).slice(5, 7) - 1, cal = CAL[id];
    const li = a => a?.length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
    const danger = e.groupe === 'danger', ph = e.photo;
    openModal(`<div class="esp-fiche">
      ${back ? '<button class="btn link esp-back" data-act="back" type="button">‹ Retour à la plage</button>' : ''}<figure><img src="data/especes/${e.id}.jpg" alt="${esc(e.nom)}">
        ${ph ? `<figcaption>Photo : ${esc(ph.auteur)} · ${esc(ph.licence)} · <a href="${esc(ph.page)}" target="_blank" rel="noopener">Wikimedia Commons</a></figcaption>` : ''}</figure>
      <h2>${esc(e.nom)} <i class="small muted">${esc(e.latin)}</i></h2>
      ${danger ? `<div class="card warn-card"><b>En cas de piqûre</b><br>${esc(e.conseil)}</div>` : ''}
      ${!danger && r ? `<div class="card"><b>Réglementation</b><ul class="rl">${ruleLines(r, now).map(x => `<li>${x}</li>`).join('')}</ul>
        ${e.mesure && r.taille_min_cm ? `<div class="small">Mesure : ${esc(e.mesure)}</div>` : ''}
        <div class="small muted">Vérifiée le ${md(e.verifie || d.verifie)} pour la Manche · modifiable dans Réglages.</div></div>` : ''}
      ${santeCard(e)}
      <div class="card"><b>Reconnaître</b>${li(e.reconnaitre)}${e.confusions ? `<div class="small"><b>Ne pas confondre :</b> ${esc(e.confusions)}</div>` : ''}</div>
      <div class="card"><b>Où et quand</b><ul>${coefFiche(e, r, now)}<li>${esc(e.habitat)}</li><li>${esc(e.profondeur)}</li><li>${esc(e.moment)}</li></ul>
        ${cal && !danger ? `<div class="mbar">${cal.map((lv, m) => `<span class="lv${seasonState(r || {}, Date.UTC(+ymd(now).slice(0, 4), m, 15, 12)) ? 'x' : lv}${m === mo ? ' now' : ''}" title="${MOIS[m]}">${MOIS[m][0].toUpperCase()}</span>`).join('')}</div>
        <div class="small muted">Présence près des côtes du Cotentin, mois par mois (rouge : pêche fermée).</div>` : ''}</div>
      ${e.ou ? `<div class="card"><b>Dans le Cotentin</b><br>${esc(e.ou)}</div>` : ''}
      ${id === 'sj' ? `<div class="card"><b>Zones ouvertes ou fermées</b>${piedEtat()}</div>` : ''}
      ${e.technique ? `<div class="card"><b>Technique</b><br>${esc(e.technique)}</div>` : ''}
      ${e.apnee ? `<div class="card"><b>En apnée</b>${li(e.apnee)}</div>` : ''}
      ${!danger && e.conseil ? `<div class="card"><b>Conseil</b><br>${esc(e.conseil)}</div>` : ''}
      ${danger ? '' : myCatchesOf(id)}
      <div class="links small">${e.doris ? `<a href="${esc(e.doris)}" target="_blank" rel="noopener">Fiche DORIS</a>` : ''}${e.wikipedia ? `<a href="${esc(e.wikipedia)}" target="_blank" rel="noopener">Wikipédia</a>` : ''}</div>
      <div class="actions">${e.spots ? '<button class="btn" data-act="spots" type="button">Voir les spots</button>' : ''}${id === 'sj' || id === 'huitre' ? '<button class="btn" data-act="apied" type="button">Jours à pied</button>' : ''}${!danger && r ? '<button class="btn" data-act="prise" type="button">Ajouter une prise</button>' : ''}<button class="btn primary" data-close type="button">Fermer</button></div>
    </div>`, box => {
      box.addEventListener('click', ev => {
        const b = ev.target.closest('button[data-act]'); if (!b) return;
        if (b.dataset.act === 'back') return back();
        if (b.dataset.act === 'prise') return catchDialog({ species: id });
        if (b.dataset.act === 'apied') { closeModal(); return openPied(); }
        if (b.dataset.act === 'spots') {
          closeModal(); S.filters.species = { id: e.id, nom: e.nom.replace(/ \(.*\)$/, ''), spots: e.spots }; S.filters.favs = false;
          buildFilters(); refreshSpots(); showView('v-carte');
          const all = S.spots.filter(f => spotVisible(f.properties)), inView = all.filter(f => map.getBounds().contains([f.properties.lat, f.properties.lon]));
          if (all.length && !inView.length) map.fitBounds(L.latLngBounds(all.map(f => [f.properties.lat, f.properties.lon])), { paddingTopLeft: [20, 170], paddingBottomRight: [20, 40] });
          toast(`${e.nom} : ${all.length} spots sur ${spSpec(e.spots).long}. Touchez ✕ en haut pour revenir aux types.`, 6000);
        }
      });
    });
    modalBack = back || null;
  }
  // un nom d'espèce cliquable n'importe où (data-esp) ouvre sa fiche
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-esp]'); if (!el) return;
    ev.preventDefault();
    const f = el.closest('.fam-fiche');
    especeDialog(el.dataset.esp, f ? () => lieuDialog(f.dataset.id, +f.dataset.t || undefined) : null);
  });

  // ------------------------------------------------------------------ bandeau 7 jours et alerte « ça passe au vert »
  function stripCands() {
    const lvl = S.settings.level, type = $('#c-type')?.value || 'sj';
    const favs = S.spots.map(f => f.properties).filter(p => S.favs.has(p.id));
    if (favs.length) return { cands: favs, favs: true };
    return { cands: S.spots.map(f => f.properties).filter(p => p.type === type && LV_ORDER.indexOf(p.level) <= LV_ORDER.indexOf(lvl)), favs: false };
  }
  function renderStrip() {
    const el = $('#c-strip'); if (!el) return;
    if (!Wx.data) { el.classList.add('hidden'); return; }
    const { cands, favs } = stripCands(), lvl = S.settings.level;
    const days = Core.daysStrip(cands, lvl, CTX, Date.now(), WX_DAYS);
    const next = days.find(d => d.v.key === 'vert');
    el.classList.remove('hidden');
    el.innerHTML = `<b>7 jours ${favs ? 'sur vos favoris' : `· ${esc($('#c-type').selectedOptions[0]?.textContent || '')}`}</b>
      <div class="strip">${days.map(d => `<button type="button" class="sday ${d.v.key}" data-day="${d.day}" title="${esc(d.v.label)}">
        <span class="d">${esc(Core.weekday(midnight(d.day) + 12 * H).slice(0, 3))} ${+d.day.slice(8)}</span>
        <span class="v" style="background:${d.v.color}">${d.top && d.wx ? Math.round(d.top.best.score) : '–'}</span></button>`).join('')}</div>
      <div class="small">${next ? `Prochain bon créneau : <b>${esc(dayLabel(next.top.best.t))} à ${fmtTime(next.top.best.t)}</b>, ${esc(next.top.p.name)} (visibilité ${visTxt(next.top.best.vis.m)})`
        : 'Pas de créneau favorable dans les 7 jours pour votre niveau.'}</div>`;
    el.onclick = e => { const b = e.target.closest('.sday'); if (!b) return; $('#c-day').value = b.dataset.day; runConseil(); };
  }
  function alertCands() { // mêmes spots que la tâche de fond : les favoris, sinon le choix « Spots à suivre »
    const lvl = S.settings.level, type = S.settings.alert?.type || 'fav';
    const favs = S.spots.map(f => f.properties).filter(p => S.favs.has(p.id));
    return type === 'fav' && favs.length ? favs
      : S.spots.map(f => f.properties).filter(p => (type === 'fav' || p.type === type) && LV_ORDER.indexOf(p.level) <= LV_ORDER.indexOf(lvl));
  }
  function greenCompute() { return Core.greenSlots(alertCands(), S.settings.level, CTX, Date.now(), 4); }

  // ------------------------------------------------------------------ observations après plongée
  // ------------------------------------------------------------------ observations après plongée
  const VUS = { sj: 'Saint-Jacques', homard: 'homard', tourteau: 'tourteau', araignee: 'araignée', etrille: 'étrille', bar: 'bar', lieu: 'lieu', vieille: 'vieille', poissons: 'autres poissons' };
  const FONDS = ['roche', 'sable', 'gravier', 'roche et sable', 'vase', 'herbier / algues'];
  function obsDialog(id) {
    const f = S.byId.get(id), last = S.edits.get(id)?.last || {};
    openModal(`<h2>Après plongée</h2><p class="small muted">${esc(f.properties.name)}</p>
      <label class="field">Date <input type="datetime-local" id="ob-date" value="${localInputValue(Date.now())}"></label>
      <div class="field">Fond observé<div class="checks">${FONDS.map(v => `<label><input type="radio" name="ob-fond" value="${v}" ${last.fond === v ? 'checked' : ''}> ${v}</label>`).join('')}</div></div>
      <div class="field">Vu sur place<div class="checks">${Object.entries(VUS).map(([k, v]) => `<label><input type="checkbox" name="ob-vus" value="${k}"> ${v}</label>`).join('')}</div></div>
      <div class="row wrap">
        <label class="field">Visibilité (m) <input type="number" id="ob-visi" inputmode="decimal" step="0.5" min="0"></label>
        <label class="field">Profondeur relevée (m) <input type="number" id="ob-prof" inputmode="decimal" step="0.5" min="0"></label>
      </div>
      <label class="field">Courant ressenti <select id="ob-cour"><option value="">–</option><option>faible</option><option>moyen</option><option>fort</option></select></label>
      <label class="field">Note <textarea id="ob-note" rows="3" style="font-family:inherit;font-size:16px;min-height:80px"></textarea></label>
      <div class="actions"><button class="btn primary" id="ob-save" type="button">Enregistrer</button><button class="btn" data-close type="button">Annuler</button></div>`, box => {
      $('#ob-save', box).onclick = async () => {
        const o = {
          date: fromLocalInput($('#ob-date', box).value) || Date.now(), fond: $('input[name=ob-fond]:checked', box)?.value || null,
          vus: $$('input[name=ob-vus]:checked', box).map(i => i.value), visi: parseFloat($('#ob-visi', box).value) || null,
          prof: parseFloat($('#ob-prof', box).value) || null, courant: $('#ob-cour', box).value || null, note: $('#ob-note', box).value.trim(),
        };
        const prev = S.edits.get(id) || { id, history: [] };
        prev.history.push(o); prev.history.sort((a, b) => a.date - b.date); prev.last = prev.history[prev.history.length - 1];
        await DB.put('edits', prev); S.edits.set(id, prev);
        closeModal(); refreshSpots(); openSpot(id); toast('Observation enregistrée'); updateSatPairs().catch(() => { });
      };
    });
  }

  // ------------------------------------------------------------------ mes spots
  function renderMySpots() {
    mySpotsLayer.clearLayers();
    for (const s of S.myspots) {
      const m = L.marker([s.lat, s.lon], { icon: L.divIcon({ className: '', html: `<div class="my-spot" style="background:${TYPE[s.type]?.color || '#495057'}"></div>`, iconSize: [22, 22], iconAnchor: [11, 22] }) });
      m.on('click', e => { L.DomEvent.stopPropagation(e); openMySpot(s.id); });
      m.addTo(mySpotsLayer);
    }
  }
  function newSpotDialog(ll, existing) {
    const s = existing || { id: uid('mon'), lat: ll.lat, lon: ll.lng, name: '', type: 'sj', level: S.settings.level, note: '' };
    openModal(`<h2>${existing ? 'Modifier mon spot' : 'Nouveau spot ici'}</h2>
      <p class="small muted">${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}</p>
      <label class="field">Nom <input type="text" id="ms-name" value="${esc(s.name)}" placeholder="ex. Roche à homards"></label>
      <div class="row wrap">
        <label class="field">Type <select id="ms-type">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${s.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
        <label class="field">Niveau <select id="ms-level">${LV_ORDER.map(k => `<option value="${k}" ${s.level === k ? 'selected' : ''}>${LEVEL[k]}</option>`).join('')}</select></label>
      </div>
      <label class="field">Notes (fond, accès, repères…) <textarea id="ms-note" rows="3" style="font-family:inherit;font-size:16px;min-height:80px">${esc(s.note)}</textarea></label>
      <div class="actions"><button class="btn primary" id="ms-save" type="button">Enregistrer</button>
      ${existing ? '<button class="btn danger" id="ms-del" type="button">Supprimer</button>' : ''}<button class="btn" data-close type="button">Annuler</button></div>`, box => {
      $('#ms-save', box).onclick = async () => {
        s.name = $('#ms-name', box).value.trim() || 'Mon spot'; s.type = $('#ms-type', box).value; s.level = $('#ms-level', box).value; s.note = $('#ms-note', box).value.trim();
        await DB.put('myspots', s);
        S.myspots = S.myspots.filter(x => x.id !== s.id).concat(s);
        if (!S.settings.overlays.includes('myspots')) { S.settings.overlays.push('myspots'); applyLayers(); }
        renderMySpots(); closeModal(); toast('Spot enregistré');
      };
      const del = $('#ms-del', box);
      if (del) del.onclick = async () => {
        if (!confirm('Supprimer ce spot ?')) return;
        await DB.del('myspots', s.id); S.myspots = S.myspots.filter(x => x.id !== s.id); renderMySpots(); closeModal(); closeSheet();
      };
    });
  }
  function openMySpot(id) {
    const s = S.myspots.find(x => x.id === id); if (!s) return;
    const now = Date.now(), port = nearestPort(s.lat, s.lon), th = Tides.height(port, now), low = Tides.nextLow(port, now);
    openSheet(`<h2>${esc(s.name)}</h2><div><span class="tag ${s.type}">${TYPE[s.type]?.label || ''}</span><span class="tag">${LEVEL[s.level] || ''}</span><span class="tag">Mon spot</span></div>
      ${s.note ? `<p>${esc(s.note)}</p>` : ''}
      <div class="card">Hauteur d'eau maintenant : <b>${fr1(th)} m</b> au-dessus du zéro${low ? `<br>Basse mer ${fmtTime(low.t)} : ${fr1(low.h)} m` : ''}<div class="small muted">${esc(Tides.ports[port]?.name)}</div></div>
      <div class="actions"><button class="btn primary" data-act="depart" type="button">Je pars ici</button><button class="btn" data-act="edit" type="button">Modifier</button><button class="btn" data-act="catch" type="button">Ajouter une prise ici</button>
      <a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}" target="_blank" rel="noopener">Itinéraire</a></div>`);
    $('#sheet').onclick = e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'edit') newSpotDialog(null, s);
      if (a.dataset.act === 'catch') catchDialog({ spot: s.id });
      if (a.dataset.act === 'depart') departDialog({ name: s.name, lat: s.lat, lon: s.lon });
    };
  }
  function nearestPort(lat, lon) {
    let best = 'cherbourg', bd = 1e12;
    for (const [k, p] of Object.entries(Tides.ports)) { const d = haversine([lat, lon], [p.lat, p.lon]); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function spotName(id) {
    if (!id) return '';
    return S.byId.get(id)?.properties.name || S.myspots.find(x => x.id === id)?.name || S.retires?.[id] || '';
  }
  function nearestSpotId(lat, lon) {
    let best = null, bd = 400;
    for (const s of S.myspots) { const d = haversine([lat, lon], [s.lat, s.lon]); if (d < bd) { bd = d; best = s.id; } }
    for (const f of S.spots) {
      const p = f.properties;
      if (Math.abs(p.lat - lat) > 0.01 || Math.abs(p.lon - lon) > 0.015) continue;
      if (pointInFeature([lon, lat], f.geometry)) return p.id;
      const d = haversine([lat, lon], [p.lat, p.lon]); if (d < bd) { bd = d; best = p.id; }
    }
    return best;
  }
  function pointInRing(pt, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function pointInFeature(pt, g) {
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.some(poly => pointInRing(pt, poly[0]) && !poly.slice(1).some(h => pointInRing(pt, h)));
  }

  // ------------------------------------------------------------------ modale
  let modalOnClose = null, modalBack = null;   // modalBack : où mène le bouton retour d'Android quand une fenêtre en a remplacé une autre
  function openModal(html, init, onClose) {
    if (modalOnClose) { const f = modalOnClose; modalOnClose = null; f(); }   // une fenêtre en remplace une autre
    const m = $('#modal'), old = $('.modal-box', m), box = old.cloneNode(false);
    old.replaceWith(box);
    box.innerHTML = html; m.classList.remove('hidden'); box.scrollTop = 0; modalBack = null;
    box.onclick = e => { if (e.target.closest('[data-close]')) closeModal(); };
    m.onclick = e => { if (e.target === m) closeModal(); };
    modalOnClose = onClose || null;
    if (init) init(box);
  }
  function closeModal() { $('#modal').classList.add('hidden'); $('.modal-box').innerHTML = ''; const f = modalOnClose; modalOnClose = null; if (f) f(); }

  // ------------------------------------------------------------------ carnet de prises
  const ruleOf = id => S.rules.find(r => r.id === id) || { id, nom: id };
  function catchWarnings(c, excludeId) {
    const r = ruleOf(c.species), w = [];
    if (r.taille_min_cm && c.size && c.size < r.taille_min_cm) w.push(`Sous la taille minimale (${String(r.taille_min_cm).replace('.', ',')} cm${r.mesure ? ', ' + r.mesure : ''}) : à remettre à l'eau.`);
    if (r.poids_min_g && c.weight && c.weight / (c.count || 1) < r.poids_min_g) w.push(`Sous le poids minimal (${r.poids_min_g} g) : à remettre à l'eau.`);
    const season = seasonState(r, c.date); if (season) w.push(`Pêche ${season}.`);
    if (r.quota_jour) {
      const day = ymd(c.date);
      const n = S.catches.filter(x => x.id !== excludeId && x.species === c.species && ymd(x.date) === day).reduce((a, x) => a + (x.count || 1), 0) + (c.count || 1);
      if (n > r.quota_jour) w.push(`Quota dépassé : ${n} pour ${r.quota_jour} autorisés par jour et par pêcheur.`);
    }
    return w;
  }
  async function resizePhoto(file) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    return new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
  }
  function spOptions(rs, sel) {
    const o = r => `<option value="${esc(r.id)}" ${sel === r.id ? 'selected' : ''}>${esc(r.nom)}</option>`, p = rs.filter(r => r.pied);
    return p.length ? `<optgroup label="Chasse sous-marine">${rs.filter(r => !r.pied).map(o).join('')}</optgroup><optgroup label="Pêche à pied">${p.map(o).join('')}</optgroup>` : rs.map(o).join('');
  }
  function catchDialog(opts = {}) {
    const ex = opts.edit ? S.catches.find(c => c.id === opts.edit) : null;
    const c = ex ? { ...ex } : { id: uid('prise'), date: Date.now(), species: opts.species || 'sj', count: 1, size: null, weight: null, spot: opts.spot || null, outing: S.current?.id || null, note: '', photo: null };
    if (!ex && opts.count) c.count = opts.count;
    if (!ex && opts.date) c.date = opts.date;
    const spotOpts = [...S.myspots.map(s => [s.id, '★ ' + s.name]), ...S.spots.map(f => [f.properties.id, f.properties.name])];
    openModal(`<h2>${ex ? 'Modifier la prise' : 'Nouvelle prise'}</h2>
      <label class="field">Date et heure <input type="datetime-local" id="ca-date" value="${localInputValue(c.date)}"></label>
      <label class="field">Espèce <select id="ca-sp">${spOptions(S.rules, c.species)}</select></label>
      <div class="row wrap">
        <label class="field">Nombre <input type="number" id="ca-n" inputmode="numeric" min="1" step="1" value="${c.count || 1}"></label>
        <label class="field">Taille (cm) <input type="number" id="ca-size" inputmode="decimal" step="0.5" min="0" value="${c.size ?? ''}"></label>
        <label class="field">Poids (g) <input type="number" id="ca-w" inputmode="numeric" step="10" min="0" value="${c.weight ?? ''}"></label>
      </div>
      <label class="field">Spot
        <select id="ca-spot"><option value="">— aucun —</option><option value="__gps">Spot le plus proche de ma position</option>
        ${spotOpts.map(([id, n]) => `<option value="${esc(id)}" ${c.spot === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <label class="field">Photo <input type="file" id="ca-photo" accept="image/*" capture="environment"></label>
      <label class="field">Note <textarea id="ca-note" rows="2" style="font-family:inherit;font-size:16px;min-height:64px">${esc(c.note)}</textarea></label>
      ${ex && catchDepthTxt(c) ? `<p class="small">Position GPS : ${catchDepthTxt(c)} au moment de la prise.</p>` : ''}
      <div id="ca-warn"></div>
      <div id="ca-rule" class="small muted"></div>
      <div class="actions"><button class="btn primary" id="ca-save" type="button">Enregistrer</button>
      ${ex ? '<button class="btn danger" id="ca-del" type="button">Supprimer</button>' : ''}<button class="btn" data-close type="button">Annuler</button></div>`, box => {
      const read = () => ({ ...c, date: fromLocalInput($('#ca-date', box).value) || Date.now(), species: $('#ca-sp', box).value, count: Math.max(1, parseInt($('#ca-n', box).value) || 1), size: parseFloat($('#ca-size', box).value) || null, weight: parseFloat($('#ca-w', box).value) || null, note: $('#ca-note', box).value.trim() });
      const upd = () => {
        const x = read(), r = ruleOf(x.species);
        $('#ca-warn', box).innerHTML = catchWarnings(x, ex?.id).map(w => `<div class="warnbox">${esc(w)}</div>`).join('');
        $('#ca-rule', box).textContent = [r.taille_min_cm ? `Taille min. ${String(r.taille_min_cm).replace('.', ',')} cm` : r.poids_min_g ? `Poids min. ${r.poids_min_g} g` : '', r.quota_jour || r.quota_txt ? `quota ${r.quota_txt || r.quota_jour}/jour` : '', r.note || ''].filter(Boolean).join(' · ');
      };
      box.addEventListener('input', upd); box.addEventListener('change', upd); upd();
      $('#ca-spot', box).onchange = e => {
        if (e.target.value !== '__gps') return;
        navigator.geolocation?.getCurrentPosition(p => {
          const id = nearestSpotId(p.coords.latitude, p.coords.longitude);
          e.target.value = id || ''; if (!id) toast('Aucun spot à moins de 400 m');
        }, () => { e.target.value = ''; toast('Position introuvable'); }, { enableHighAccuracy: true, timeout: 15000 });
      };
      $('#ca-save', box).onclick = async () => {
        const x = read(); x.spot = $('#ca-spot', box).value || null; if (x.spot === '__gps') x.spot = null;
        const file = $('#ca-photo', box).files[0];
        if (file) { try { const blob = await resizePhoto(file); const pid = uid('photo'); await DB.put('photos', { id: pid, blob }); if (x.photo) DB.del('photos', x.photo).catch(() => { }); x.photo = pid; } catch { toast('Photo non enregistrée'); } }
        if (x.lat == null || x.spot !== c.spot || x.date !== c.date) locateCatch(x, true);
        await saveCatch(x);
        closeModal(); toast('Prise enregistrée');
        const w = catchWarnings(x, x.id); if (w.length) setTimeout(() => toast(w[0], 5000), 300);
      };
      const del = $('#ca-del', box);
      if (del) del.onclick = async () => {
        if (!confirm('Supprimer cette prise ?')) return;
        await DB.del('catches', c.id); if (c.photo) DB.del('photos', c.photo).catch(() => { });
        S.catches = S.catches.filter(y => y.id !== c.id); closeModal(); catchesChanged();
      };
    });
  }
  // ------------------------------------------------------------------ prise rapide pendant une sortie
  const SHORT = { sj: 'Saint-Jacques', plie: 'Plie', rouget: 'Rouget' };
  const shortName = id => SHORT[id] || ruleOf(id).nom;
  // profondeur d'eau sous la position de la prise, à son heure (relief + marée)
  const catchDepthTxt = c => c.fond == null ? '' : c.fond >= 0.3 ? `fond ≈ ${fr1(c.fond)} m` : 'bord de l\'eau ou estran';
  async function setCatchDepth(c) {
    c.fond = null; c.sond = null;
    if (c.lat == null || c.pos === 'spot') return;
    const d = await Depth.at(c.lat, c.lon).catch(() => null); if (!d) return;
    const th = Tides.height(Depth.port(c.lat, c.lon), c.date);
    c.sond = Math.round(d.sond * 10) / 10;
    if (th != null) c.fond = Math.round((d.sond + th) * 10) / 10;
  }
  function catchesChanged() { indexCatches(); renderCatches(); renderCarnet(); renderOutingCatches(); }
  async function saveCatch(x) {
    await setCatchDepth(x);
    x.cond = conditionsAt(x);
    await DB.put('catches', x);
    S.catches = S.catches.filter(y => y.id !== x.id).concat(x);
    catchesChanged();
  }
  const outingCatches = o => S.catches.filter(c => c.outing === o.id || (!c.outing && c.date >= o.start && c.date <= (o.end || Date.now()) + 10 * 60000)).sort((a, b) => a.date - b.date);
  const catchLine = c => `<li data-catch="${esc(c.id)}"><div class="grow"><b>${c.count || 1} × ${esc(shortName(c.species))}</b>${c.size ? ` · ${fr1(c.size)} cm` : ''}<br>
    <span class="small muted">${fmtTime(c.date)} · ${c.lat == null ? 'position à placer sur la trace' : catchDepthTxt(c) || 'profondeur inconnue ici'}</span></div></li>`;
  function renderOutingCatches() {
    const on = !!S.current, list = on ? outingCatches(S.current).reverse() : [];
    $('#o-catch').classList.toggle('hidden', !on); $('#m-catch').classList.toggle('hidden', !on);
    const ul = $('#o-catches'); ul.classList.toggle('hidden', !list.length);
    ul.innerHTML = list.map(catchLine).join('');
  }
  // position récente : si le dernier point GPS date, on en demande un neuf et on l'ajoute à la trace
  function freshFix() {
    if (!S.current || (S.lastFix && Date.now() - S.lastFix[2] < 45000) || !navigator.geolocation) return null;
    return new Promise(res => navigator.geolocation.getCurrentPosition(
      p => { trackPoint(p.coords.latitude, p.coords.longitude, Date.now()); res(true); }, () => res(false), { enableHighAccuracy: true, timeout: 25000, maximumAge: 10000 }));
  }
  function quickCatch() {
    if (!S.current) return catchDialog();
    const date = Date.now(), fix = freshFix();
    const mine = outingCatches(S.current).reverse().map(c => c.species), past = [...S.catches].sort((a, b) => b.date - a.date).map(c => c.species);
    const open = id => !seasonState(ruleOf(id), date);
    const known = new Set(S.rules.map(r => r.id));
    const usual = ['sj', 'bar', 'homard', 'araignee', 'tourteau', 'lieu', 'seiche', 'vieille'];
    const top = [...new Set([...mine, ...past.filter(open), ...usual.filter(open), ...usual])].filter(id => known.has(id)).slice(0, 6);
    let sp = top[0], n = 1;
    openModal(`<div class="qc"><h2>Ajouter une prise</h2>
      <div class="qc-sp">${top.map(id => `<button type="button" data-sp="${esc(id)}">${esc(shortName(id))}${open(id) ? '' : '<small>pêche fermée</small>'}</button>`).join('')}</div>
      <label class="field">Autre espèce <select id="qc-other"><option value="">—</option>${spOptions(S.rules.filter(r => !top.includes(r.id)))}</select></label>
      <div class="qc-n"><button type="button" data-add="-1" aria-label="Un de moins">−</button><output id="qc-n" aria-live="polite">1</output><button type="button" data-add="1" aria-label="Un de plus">+</button></div>
      <div class="qc-plus"><button type="button" data-add="5">+5</button><button type="button" data-add="10">+10</button><button type="button" data-add="0" aria-label="Revenir à 1">Effacer</button></div>
      <p id="qc-pos" class="small muted"></p><div id="qc-warn"></div>
      <button class="btn primary" data-act="save" type="button">Enregistrer</button>
      <div class="actions"><button class="btn" data-act="more" type="button">Taille, photo…</button><button class="btn" data-close type="button">Annuler</button></div></div>`, box => {
      const draft = () => ({ species: sp, count: n, date, size: null });
      const draw = () => {
        for (const b of $$('[data-sp]', box)) b.setAttribute('aria-pressed', String(b.dataset.sp === sp));
        $('#qc-n', box).textContent = n;
        const r = ruleOf(sp), day = ymd(date), had = S.catches.filter(c => c.species === sp && ymd(c.date) === day).reduce((a, c) => a + (c.count || 1), 0);
        const w = catchWarnings(draft());
        $('#qc-warn', box).innerHTML = w.map(t => `<div class="warnbox">${esc(t)}</div>`).join('')
          + (r.quota_jour ? `<p class="small muted">Total du jour avec celle-ci : ${had + n} / ${r.quota_jour}${r.taille_min_cm ? ` · taille min. ${String(r.taille_min_cm).replace('.', ',')} cm` : ''}</p>` : r.taille_min_cm ? `<p class="small muted">Taille min. ${String(r.taille_min_cm).replace('.', ',')} cm</p>` : '');
      };
      const where = async () => {
        const c = { date, outing: S.current?.id }; const el = $('#qc-pos', box); if (!el) return;
        if (!locateCatch(c, false)) { el.textContent = 'Pas encore de position GPS : la prise sera placée dès qu\'elle arrive.'; return; }
        await setCatchDepth(c); el.textContent = `Position GPS trouvée${catchDepthTxt(c) ? ` · ${catchDepthTxt(c)} en ce moment` : ' · profondeur inconnue ici'}`;
      };
      draw(); where(); if (fix) fix.then(where);
      $('#qc-other', box).onchange = e => { if (e.target.value) { sp = e.target.value; draw(); } };
      box.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.sp) { sp = b.dataset.sp; $('#qc-other', box).value = ''; draw(); }
        else if (b.dataset.add != null) { const k = +b.dataset.add; n = k ? clamp(n === 1 && k > 1 ? k : n + k, 1, 999) : 1; draw(); }   // 1 puis « +10 » donne 10
        else if (b.dataset.act === 'more') { closeModal(); catchDialog({ species: sp, count: n, date }); }
        else if (b.dataset.act === 'save') {
          b.disabled = true;
          const x = { id: uid('prise'), date, species: sp, count: n, size: null, weight: null, spot: null, outing: S.current?.id || null, note: '', photo: null };
          if (locateCatch(x, false)) x.spot = nearestSpotId(x.lat, x.lon);
          if (!S.settings.overlays.includes('catches')) { S.settings.overlays.push('catches'); kvSet('settings', S.settings); applyLayers(); }
          await saveCatch(x);
          closeModal();
          toast(`${n} × ${shortName(sp)} · ${x.lat == null ? 'sera placé sur la trace' : catchDepthTxt(x) || 'position enregistrée'}`, 3500);
          if (fix) fix.then(async ok => {   // point GPS neuf arrivé après l'enregistrement
            const y = S.catches.find(c => c.id === x.id); if (!ok || !y || y.pos === 'trace') return;
            if (locateCatch(y, false)) { y.spot = y.spot || nearestSpotId(y.lat, y.lon); await saveCatch(y); }
          });
        }
      });
    });
  }
  const photoURLs = new Map();
  async function photoURL(id) {
    if (!id) return null;
    if (photoURLs.has(id)) return photoURLs.get(id);
    const p = await DB.get('photos', id).catch(() => null); if (!p) return null;
    const u = URL.createObjectURL(p.blob); photoURLs.set(id, u); return u;
  }
  async function renderCarnet() {
    const today = ymd(Date.now());
    const tc = S.catches.filter(c => ymd(c.date) === today);
    const bySp = {};
    for (const c of tc) bySp[c.species] = (bySp[c.species] || 0) + (c.count || 1);
    $('#k-today').innerHTML = `<b>Aujourd'hui</b><br>${Object.keys(bySp).length ? Object.entries(bySp).map(([k, n]) => { const r = ruleOf(k); return `${esc(r.nom)} : <b>${n}</b>${r.quota_jour ? ` / ${r.quota_jour}` : ''}`; }).join('<br>') : '<span class="muted">Aucune prise.</span>'}`;
    const year = String(new Date().getFullYear());
    const yc = S.catches.filter(c => ymd(c.date).startsWith(year));
    const tot = {};
    for (const c of yc) tot[c.species] = (tot[c.species] || 0) + (c.count || 1);
    const outs = S.outings.filter(o => ymd(o.start).startsWith(year)).length;
    $('#k-stats').innerHTML = `<b>${year}</b> : ${outs} sortie${outs > 1 ? 's' : ''}<br>${Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(ruleOf(k).nom)} : ${n}`).join(' · ') || '<span class="muted">Pas encore de prise cette année.</span>'}`;
    const list = [...S.catches].sort((a, b) => b.date - a.date);
    const ul = $('#k-list');
    ul.innerHTML = list.map(c => `<li data-id="${esc(c.id)}"><img alt="" data-photo="${esc(c.photo || '')}" ${c.photo ? '' : 'hidden'}>
      <div class="grow"><b>${esc(ruleOf(c.species).nom)}</b> × ${c.count || 1}${c.size ? ` · ${fr1(c.size)} cm` : ''}<br>
      <span class="small muted">${fmtDT(c.date)}${c.spot ? ' · ' + esc(spotName(c.spot)) : ''}${catchDepthTxt(c) ? ' · ' + catchDepthTxt(c) : ''}</span>
      ${catchWarnings(c, c.id).length ? '<br><span class="tag warn">À vérifier</span>' : ''}</div></li>`).join('') || '<li class="muted">Le carnet est vide. Ajoutez votre première prise avec « + Prise ».</li>';
    for (const img of $$('img[data-photo]', ul)) { if (img.dataset.photo) photoURL(img.dataset.photo).then(u => { if (u) { img.src = u; img.hidden = false; } }); }
    ul.onclick = e => { const li = e.target.closest('li[data-id]'); if (li) catchDialog({ edit: li.dataset.id }); };
    renderAnalyse(); backupBanner('#k-backup');
  }

  // ------------------------------------------------------------------ sorties
  function trackDistance(tr) { let d = 0; for (let i = 1; i < tr.length; i++) d += haversine(tr[i - 1], tr[i]); return d; }
  function visitedSpots(tr) {
    const ids = new Set();
    for (let i = 0; i < tr.length; i += Math.max(1, Math.floor(tr.length / 400))) {
      const [la, lo] = tr[i];
      for (const f of S.spots) {
        const p = f.properties;
        if (Math.abs(p.lat - la) > 0.006 || Math.abs(p.lon - lo) > 0.009) continue;
        if (pointInFeature([lo, la], f.geometry)) ids.add(p.id);
      }
    }
    return [...ids];
  }
  function fmtDur(ms) { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; }
  // ------------------------------------------------------------------ trace GPS écran éteint : réglages d'Android qui peuvent la couper
  const LOC_OFF = [1, 2];   // économie d'énergie : GPS coupé (1) ou toute position coupée (2) écran éteint
  function reliabilityIssues(st) {
    if (!st) return [];
    const out = [], appSettings = () => Native.openAppDetails();
    if (st.restricted) out.push({ id: 'restricted', bad: true, txt: 'Batterie de l\'appli sur « Restreinte » : Android l\'arrête écran éteint, la trace et les alertes sont coupées.', how: 'Batterie › Non restreinte', btn: 'Ouvrir les réglages', act: appSettings });
    else if (!st.ignoring) out.push({ id: 'battery', bad: true, txt: 'Optimisation de la batterie active : Android peut mettre l\'appli en veille écran éteint, couper la trace et retarder les alertes.', btn: 'Autoriser en arrière-plan', act: () => Native.requestBatteryExemption() });
    if (st.coarse && !st.fine) out.push({ id: 'fine', bad: true, txt: 'Position approximative seulement : la trace sera décalée de plusieurs centaines de mètres.', how: 'Autorisations › Position › Utiliser la position exacte', btn: 'Ouvrir les réglages', act: appSettings });
    if (st.powerSave) {
      const off = LOC_OFF.includes(st.locationSaveMode);
      out.push({ id: 'saver', bad: off, txt: off ? 'Économie d\'énergie activée : elle coupe le GPS écran éteint.' : 'Économie d\'énergie activée : elle peut limiter le GPS et l\'appli écran éteint.', how: 'à désactiver le temps de la sortie', btn: 'Économie d\'énergie', act: () => Native.openBatterySaver() });
    }
    if (!st.notifications) out.push({ id: 'notif', bad: false, txt: 'Notifications désactivées : ni « Sortie en cours », ni heure de retour dépassée, ni alertes.', how: 'Notifications › Autoriser', btn: 'Ouvrir les réglages', act: appSettings });
    return out;
  }
  const relListHtml = iss => `<ul class="rel">${iss.map(x => `<li class="${x.bad ? 'bad' : 'warn'}"><span>${esc(x.txt)}${x.how ? ` <span class="muted">(${esc(x.how)})</span>` : ''}</span><button class="btn" data-fix="${x.id}" type="button">${esc(x.btn)}</button></li>`).join('')}</ul>`;
  async function relFix(id, st) {   // ouvre la fenêtre Android du problème, renvoie l'état au retour dans l'appli
    const x = reliabilityIssues(st).find(i => i.id === id);
    if (x) { try { await x.act(); } catch (e) { toast('Réglage : ' + (e?.message || e)); } }
    return (await Native.reliability()) || st;
  }
  async function reliabilityDialog() {   // avant une sortie : true pour démarrer, false pour annuler
    let st = await Native.reliability();
    if (!reliabilityIssues(st).length) return true;
    return new Promise(resolve => {
      let done = false;
      const finish = (v, close) => { if (done) return; done = true; if (close) closeModal(); resolve(v); };
      openModal(`<h2>Avant la sortie</h2><div class="rel-body"></div>
        <div class="actions"><button class="btn" data-act="cancel" type="button">Annuler</button><button class="btn primary" data-act="go" type="button">Démarrer la sortie</button></div>`, box => {
        const draw = () => {
          const iss = reliabilityIssues(st);
          $('.rel-body', box).innerHTML = iss.length ? `<p class="small">Pour que la trace continue écran éteint, téléphone dans son boîtier :</p>${relListHtml(iss)}`
            : '<p class="rel-ok">✓ Tout est prêt : rien ne bloque plus la trace écran éteint.</p>';
          $('[data-act=go]', box).textContent = iss.some(x => x.bad) ? 'Démarrer quand même' : 'Démarrer la sortie';
        };
        draw();
        box.addEventListener('click', async e => {
          const b = e.target.closest('button'); if (!b) return;
          if (b.dataset.act === 'go') return finish(true, true);
          if (b.dataset.act === 'cancel') return finish(false, true);
          if (b.dataset.fix) { b.disabled = true; st = await relFix(b.dataset.fix, st); if (!done) draw(); }
        });
      }, () => finish(false));
    });
  }
  async function renderReliability() {   // Réglages › Trace GPS écran éteint (app Android)
    const wrap = $('#s-rel'); if (!wrap) return;
    wrap.classList.toggle('hidden', !Native.isNative);
    if (!Native.isNative) return;
    const st = await Native.reliability(), el = $('#s-rel-list');
    $('#s-rel-samsung').classList.toggle('hidden', !/samsung/i.test(st?.manufacturer || ''));
    if (!st) { el.innerHTML = '<p class="small muted">État indisponible dans cette version de l\'appli.</p>'; return; }
    const iss = reliabilityIssues(st);
    el.innerHTML = iss.length ? relListHtml(iss) : '<p class="rel-ok">✓ Aucun réglage d\'Android ne bloque la trace écran éteint.</p>';
    el.onclick = async e => { const b = e.target.closest('button[data-fix]'); if (!b) return; b.disabled = true; await relFix(b.dataset.fix, st); renderReliability(); };
  }

  function trackPoint(lat, lon, t) {
    if (!S.current) return;
    const pt = [lat, lon, t || Date.now()];
    S.lastFix = pt;   // dernière position reçue, même trop proche pour la trace
    const tr = S.current.track, last = tr[tr.length - 1];
    if (!last || haversine(last, pt) > 6 || pt[2] - last[2] > 20000) {
      tr.push(pt);
      if (tr.length % 10 === 0) DB.put('outings', S.current).catch(() => { });
      if (!liveTrack) liveTrack = L.polyline([], { color: '#e8590c', weight: 4 }).addTo(map);
      liveTrack.addLatLng([pt[0], pt[1]]);
      renderCurrent();
    }
  }
  async function startOuting() {
    if (S.current || S.starting) return;
    if (!Native.isNative && !navigator.geolocation) return toast('GPS indisponible sur cet appareil');
    if (Native.isNative) {
      S.starting = true;   // pas de double départ pendant la vérification
      try { if (!(await reliabilityDialog())) return; } finally { S.starting = false; }
    }
    S.lastFix = null;
    S.current = { id: uid('sortie'), start: Date.now(), end: null, track: [], source: 'gps', note: '' };
    if (Native.isNative) Native.majHold(true);
    await DB.put('outings', S.current);
    await beginTrack();
  }
  const RESUME_MAX = 3 * H;   // une sortie restée ouverte moins de 3 h reprend au lancement de l'appli
  async function resumeOuting(o) {   // l'appli a été fermée pendant la sortie (par Android, ou balayée) : la trace reprend
    if (S.current) return;
    S.current = o; S.lastFix = o.track[o.track.length - 1] || null;
    if (Native.isNative) Native.majHold(true);
    const last = o.track.length ? o.track[o.track.length - 1][2] : o.start;
    if (o.track.length) liveTrack = L.polyline(o.track.map(p => [p[0], p[1]]), { color: '#e8590c', weight: 4 }).addTo(map);
    await beginTrack(Math.max(0, Date.now() - last));
  }
  async function beginTrack(gap) {   // gap : durée de la coupure quand la sortie reprend
    const resumed = gap != null;
    const cut = resumed ? `Sortie reprise : l'appli avait été fermée${gap > 2 * 60000 ? `, trace interrompue ${fmtDur(gap)}` : ''}.` : '';
    if (Native.isNative) {
      await Native.notifPermission().catch(() => false);   // Android 13+ : notification du suivi en arrière-plan
      try {
        S.watchId = await Native.startTrack(p => trackPoint(p.lat, p.lon, p.t), e => {
          if (e?.code === 'NOT_AUTHORIZED') { if (confirm('Spots chasse a besoin de votre position pour la trace. Ouvrir les réglages de l\'app ?')) Native.openAppSettings(); }
          else toast('GPS : ' + (e?.message || e?.code || e));
        });
      } catch (e) { toast('GPS : ' + (e?.message || e)); }
      renderSorties();
      if (!resumed) return toast('Sortie démarrée : la trace continue écran éteint (notification « Sortie en cours »)', 4500);
      const iss = reliabilityIssues(await Native.reliability());
      return toast(cut + (iss.some(x => x.bad) ? ' Pour éviter ces coupures : Réglages › Trace GPS écran éteint.' : ''), 8000);
    }
    S.watchId = navigator.geolocation.watchPosition(p => trackPoint(p.coords.latitude, p.coords.longitude, Date.now()),
      e => toast('GPS : ' + e.message), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    try { S.wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
    renderSorties(); toast(resumed ? cut + ' Gardez l\'app ouverte, écran allumé.' : 'Sortie démarrée : gardez l\'app ouverte, écran allumé', resumed ? 6000 : undefined);
  }
  async function stopOuting() {
    if (!S.current) return;
    if (Native.isNative) await Native.stopTrack(S.watchId).catch(() => { });
    else if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId);
    S.watchId = null;
    try { await S.wakeLock?.release(); } catch { }
    S.wakeLock = null;
    const o = S.current; o.end = Date.now(); o.dist = trackDistance(o.track); o.spots = visitedSpots(o.track);
    await DB.put('outings', o);
    S.outings = S.outings.filter(x => x.id !== o.id).concat(o);
    if (Native.isNative) Native.majHold(false);
    S.current = null; if (liveTrack) { map.removeLayer(liveTrack); liveTrack = null; }
    S.focusOuting = o.id;
    await placeCatches(o); renderCatches();
    renderSorties(); renderTracks(); toast('Sortie enregistrée');
    if ((o.spots || []).length || o.end - o.start >= 10 * 60000) reportDialog(o);
  }
  function renderCurrent() {
    const el = $('#o-current');
    if (!S.current) { el.innerHTML = '<span class="muted">Aucune sortie en cours.</span>'; $('#o-start').textContent = 'Démarrer une sortie'; return; }
    const o = S.current;
    el.innerHTML = `<b>Sortie en cours</b> depuis ${fmtTime(o.start)} (${fmtDur(Date.now() - o.start)})<br>${o.track.length} points GPS · ${fr1(trackDistance(o.track) / 1000)} km`;
    $('#o-start').textContent = 'Terminer la sortie';
  }
  function renderSorties() {
    renderCurrent(); renderOutingCatches();
    const list = [...S.outings].filter(o => o.end).sort((a, b) => b.start - a.start);
    $('#o-list').innerHTML = list.map(o => {
      const n = S.catches.filter(c => c.outing === o.id || (c.date >= o.start && c.date <= o.end + 2 * H)).reduce((a, c) => a + (c.count || 1), 0);
      const names = (o.spots || []).slice(0, 3).map(spotName).filter(Boolean);
      return `<li data-id="${esc(o.id)}"><div class="grow"><b>${fmtDay(o.start)}</b> ${o.name ? '· ' + esc(o.name) : ''}<br>
        <span class="small muted">${fmtTime(o.start)}–${fmtTime(o.end)} · ${fmtDur(o.end - o.start)} · ${fr1((o.dist || 0) / 1000)} km · ${n} prise${n > 1 ? 's' : ''}${o.source === 'gpx' ? ' · GPX' : ''}</span>
        ${names.length ? `<br><span class="small">${names.map(esc).join(', ')}${(o.spots || []).length > 3 ? '…' : ''}</span>` : ''}${o.note ? `<br><span class="small">${esc(o.note)}</span>` : ''}</div>
        <button class="btn" data-act="map" type="button">Carte</button></li>`;
    }).join('') || '<li class="muted">Pas encore de sortie.</li>';
    backupBanner('#o-backup');
    $('#o-list').onclick = e => {
      const li = e.target.closest('li[data-id]'); if (!li) return;
      const o = S.outings.find(x => x.id === li.dataset.id);
      if (e.target.closest('[data-act=map]')) return showOuting(o);
      outingDialog(o);
    };
  }
  function outingDialog(o) {
    const got = outingCatches(o);
    openModal(`<h2>Sortie du ${fmtDate(o.start)}</h2>
      ${got.length ? `<h3>Prises</h3><ul class="list">${got.map(catchLine).join('')}</ul>` : ''}
      <label class="field">Nom <input type="text" id="ou-name" value="${esc(o.name || '')}" placeholder="ex. Nacqueville, eau claire"></label>
      <label class="field">Notes (visibilité, température, conditions…) <textarea id="ou-note" rows="3" style="font-family:inherit;font-size:16px;min-height:80px">${esc(o.note || '')}</textarea></label>
      <div class="actions"><button class="btn primary" id="ou-save" type="button">Enregistrer</button><button class="btn" id="ou-rep" type="button">Compte-rendu${o.report ? ' ✓' : ''}</button><button class="btn" id="ou-map" type="button">Voir sur la carte</button>
      <button class="btn danger" id="ou-del" type="button">Supprimer</button><button class="btn" data-close type="button">Fermer</button></div>`, box => {
      box.addEventListener('click', e => { const li = e.target.closest('[data-catch]'); if (li) catchDialog({ edit: li.dataset.catch }); });
      $('#ou-save', box).onclick = async () => { o.name = $('#ou-name', box).value.trim(); o.note = $('#ou-note', box).value.trim(); await DB.put('outings', o); closeModal(); renderSorties(); };
      $('#ou-map', box).onclick = () => { closeModal(); showOuting(o); };
      $('#ou-rep', box).onclick = () => { closeModal(); reportDialog(o); };
      $('#ou-del', box).onclick = async () => { if (!confirm('Supprimer cette sortie ?')) return; await DB.del('outings', o.id); S.outings = S.outings.filter(x => x.id !== o.id); closeModal(); renderSorties(); renderTracks(); };
    });
  }
  function renderTracks() {
    tracksLayer.clearLayers();
    for (const o of S.outings) if (o.track?.length > 1) L.polyline(o.track.map(p => [p[0], p[1]]), { color: '#e8590c', weight: 3, opacity: 0.8 }).bindPopup(`Sortie du ${fmtDate(o.start)}${o.name ? ' – ' + esc(o.name) : ''}`).addTo(tracksLayer);
  }
  function showOuting(o) {
    if (!o?.track?.length) return toast('Pas de trace GPS pour cette sortie');
    for (const k of ['tracks', 'catches']) if (!S.settings.overlays.includes(k)) S.settings.overlays.push(k);
    applyLayers(); S.focusOuting = o.id; renderCatches();   // prises de cette sortie étiquetées sur la carte
    showView('v-carte');
    map.fitBounds(L.latLngBounds(o.track.map(p => [p[0], p[1]])), { padding: [30, 30] });
  }
  async function importGPX(file) {
    const txt = await file.text();
    const doc = new DOMParser().parseFromString(txt, 'application/xml');
    if (doc.querySelector('parsererror')) return toast('Fichier GPX illisible');
    const pts = [...doc.querySelectorAll('trkpt, rtept')].map(n => [parseFloat(n.getAttribute('lat')), parseFloat(n.getAttribute('lon')), Date.parse(n.querySelector('time')?.textContent || '') || null]).filter(p => !isNaN(p[0]) && !isNaN(p[1]));
    if (pts.length < 2) return toast('Aucune trace dans ce fichier');
    const times = pts.map(p => p[2]).filter(Boolean);
    const start = times.length ? Math.min(...times) : Date.now(), end = times.length ? Math.max(...times) : start;
    const o = { id: uid('sortie'), start, end, track: pts, source: 'gpx', name: doc.querySelector('trk > name, metadata > name')?.textContent?.trim() || '', note: '' };
    o.dist = trackDistance(pts); o.spots = visitedSpots(pts);
    await DB.put('outings', o); S.outings.push(o);
    const placed = await placeCatches(o);
    renderSorties(); renderTracks(); toast(`Sortie importée : ${fr1(o.dist / 1000)} km, ${o.spots.length} spot(s) traversé(s)${placed ? `, ${placed} prise(s) placée(s) sur la trace` : ''}`);
    if (o.spots.length) reportDialog(o);
  }

  // ------------------------------------------------------------------ conseil
  function fillDays() {
    const sel = $('#c-day'); const now = Date.now();
    sel.innerHTML = [...Array(WX_DAYS).keys()].map(k => { const d = ymd(now + k * 24 * H); const label = k === 0 ? "Aujourd'hui" : k === 1 ? 'Demain' : fmtDay(midnight(d) + 12 * H); return `<option value="${d}">${label}</option>`; }).join('');
  }
  function drawTide(canvas, port, day) {
    const a = midnight(day), b = a + 24 * H;
    const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth || 320, Hh = 150;
    canvas.width = W * dpr; canvas.height = Hh * dpr;
    const g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, Hh);
    const pts = []; let mx = 0;
    for (let t = a; t <= b; t += 10 * 60000) { const h = Tides.height(port, t); pts.push([t, h]); if (h > mx) mx = h; }
    const top = Math.ceil(mx + 0.5), X = t => 26 + (t - a) / (b - a) * (W - 34), Y = h => 10 + (1 - h / top) * (Hh - 34);
    g.strokeStyle = '#d9e2e8'; g.fillStyle = '#5b6b76'; g.font = '11px system-ui'; g.lineWidth = 1;
    for (let hh = 0; hh <= top; hh += 2) { g.beginPath(); g.moveTo(26, Y(hh)); g.lineTo(W - 8, Y(hh)); g.stroke(); g.fillText(hh + ' m', 0, Y(hh) + 4); }
    for (let k = 0; k <= 24; k += 6) g.fillText(k + 'h', X(a + k * H) - 6, Hh - 6);
    const now = Date.now();
    if (now > a && now < b) { g.strokeStyle = '#e8590c'; g.beginPath(); g.moveTo(X(now), 8); g.lineTo(X(now), Hh - 22); g.stroke(); }
    g.beginPath(); pts.forEach(([t, h], i) => i ? g.lineTo(X(t), Y(h)) : g.moveTo(X(t), Y(h)));
    g.strokeStyle = '#145c82'; g.lineWidth = 2.5; g.stroke();
    g.lineTo(X(b), Y(0)); g.lineTo(X(a), Y(0)); g.closePath(); g.fillStyle = 'rgba(20,92,130,.12)'; g.fill();
  }
  // ------------------------------------------------------------------ domicile (filtre de distance du Conseil)
  // Géocodeur de la Base Adresse Nationale (IGN, Géoplateforme), ancienne adresse en secours. L'adresse reste locale.
  const GEOCODERS = ['https://data.geopf.fr/geocodage/search', 'https://api-adresse.data.gouv.fr/search/'];
  async function geocode(q) {
    let err = null;
    for (const base of GEOCODERS) {
      try {
        const r = await fetch(`${base}?q=${encodeURIComponent(q)}&limit=5`);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        return (d.features || []).filter(f => f.geometry?.coordinates).map(f => ({ label: f.properties.label, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
      } catch (e) { err = e; }
    }
    throw err;
  }
  const homeKm = p => { const h = S.settings.home; return h ? haversine([h.lat, h.lon], [p.lat, p.lon]) / 1000 : null; };
  function setHome(h) {
    if (h) S.settings.home = { lat: Math.round(h.lat * 1e5) / 1e5, lon: Math.round(h.lon * 1e5) / 1e5, label: h.label };
    else delete S.settings.home;
    kvSet('settings', S.settings); renderHome();
  }
  function renderHome() {
    const h = S.settings.home;
    if ($('#s-home')) $('#s-home').innerHTML = h ? esc(h.label) : '<span class="muted">Non renseigné</span>';
    if ($('#c-home-note')) $('#c-home-note').innerHTML = h ? `Distances à vol d'oiseau depuis ${esc(h.label)} · <a href="#" data-act="home">modifier</a>`
      : `<a href="#" data-act="home">Indiquez votre domicile</a> pour filtrer les spots par distance.`;
  }
  function homeDialog(after) {
    const h = S.settings.home;
    let found = [];
    openModal(`<h2>Mon domicile</h2>
      <p class="small muted">Sert à calculer la distance de chaque spot, à vol d'oiseau. L'adresse reste dans ce téléphone : elle n'est envoyée qu'au service d'adresses de l'IGN pour la retrouver.</p>
      <form class="row" autocomplete="off"><input type="search" name="q" placeholder="Numéro, rue, code postal, commune" value="${esc(h?.label || '')}" enterkeyhint="search" style="flex:1;min-width:0"><button class="btn primary" type="submit">Chercher</button></form>
      <div class="home-res"></div>
      <div class="actions"><button class="btn" data-act="gps" type="button">Ma position actuelle</button>${h ? '<button class="btn" data-act="clear" type="button">Effacer</button>' : ''}<button class="btn" data-close type="button">Fermer</button></div>`, box => {
      const res = $('.home-res', box);
      const pick = r => { setHome(r); closeModal(); toast('Domicile enregistré'); if (after) after(); };
      $('form', box).onsubmit = async e => {
        e.preventDefault();
        const q = e.target.q.value.trim(); if (q.length < 3) return;
        res.innerHTML = '<p class="small muted">Recherche…</p>';
        try { found = await geocode(q); }
        catch { res.innerHTML = '<p class="small">Recherche impossible pour l\'instant (réseau ?). Réessayez plus tard, ou utilisez « Ma position actuelle » depuis chez vous.</p>'; return; }
        res.innerHTML = found.length ? `<p class="small">Choisissez l'adresse :</p><ul>${found.map((r, i) => `<li><button class="btn" data-i="${i}" type="button">${esc(r.label)}</button></li>`).join('')}</ul>`
          : '<p class="small">Aucune adresse trouvée : ajoutez le code postal ou la commune.</p>';
      };
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.i != null) pick(found[+b.dataset.i]);
        else if (b.dataset.act === 'clear') { setHome(null); closeModal(); toast('Domicile effacé'); if (after) after(); }
        else if (b.dataset.act === 'gps') {
          if (!navigator.geolocation) return toast('Position indisponible');
          b.disabled = true; b.textContent = 'Position…';
          navigator.geolocation.getCurrentPosition(p => pick({ lat: p.coords.latitude, lon: p.coords.longitude, label: `Position relevée le ${fmtDate(Date.now())}` }),
            () => { b.disabled = false; b.textContent = 'Ma position actuelle'; toast('Position indisponible'); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
        }
      });
    });
  }

  async function runConseil() {
    const day = $('#c-day').value, slot = $('#c-slot').value, type = $('#c-type').value, level = $('#c-level').value;
    const home = S.settings.home, maxKm = home ? +($('#c-dist').value || 0) : 0;
    const st = $('#c-status'); st.textContent = 'Récupération de la météo…';
    $('#c-results').innerHTML = '';
    let wxOk = true;
    try { await Wx.load(); } catch (e) { wxOk = false; }
    st.textContent = (wxOk ? (Wx.stale ? `Météo hors ligne (données du ${fmtDT(Wx.at)}).` : `Météo Météo-France, puis ECMWF au-delà de 4 jours (Open-Meteo), mise à jour ${fmtTime(Wx.at)}.`) : 'Météo indisponible : classement sur la marée et le relief seulement.')
      + (midnight(day) - midnight(ymd(Date.now())) >= 4 * 24 * H ? ' Au-delà de 4 jours : modèle ECMWF, prévision moins fiable.' : midnight(day) - midnight(ymd(Date.now())) >= 2 * 24 * H ? ' Prévision à plus de 2 jours : moins fiable.' : '')
      + (!home && $('#c-dist').value ? ' Distance non appliquée : domicile non renseigné.' : '');
    renderStrip(); renderWeekend();
    const se = $('#c-season'); se.classList.remove('hidden'); se.innerHTML = seasonHtml(type, day);
    se.onclick = e => { if (e.target.closest('[data-act=cal]')) { e.preventDefault(); calendarDialog(); } };
    const a = midnight(day);
    const rule = ruleOf(type === 'sj' ? 'sj' : type === 'homard' ? 'homard' : 'bar');
    const closed = type === 'sj' ? seasonState(ruleOf('sj'), a + 12 * H) : null;
    // carte de la marée (Cherbourg)
    const ex = Tides.extremes('cherbourg', a, a + 24 * H);
    const tc = $('#c-tide'); tc.classList.remove('hidden');
    tc.innerHTML = `<b>Marée à Cherbourg</b> – ${fmtDay(a + 12 * H)}<br><span class="small">${ex.map(e => `${e.type} ${fmtTime(e.t)} ${fr1(e.h)} m${e.type === 'PM' && Tides.coefAt(e.t) ? ` (coef. ${Tides.coefAt(e.t)})` : ''}`).join(' · ')}</span><canvas class="tide"></canvas><div class="small muted">${esc(Tides.note)}</div>`;
    drawTide($('canvas', tc), 'cherbourg', day);
    // secteurs
    const noon = a + 12 * H;
    $('#c-sectors').innerHTML = wxOk ? SECTORS.map(s => {
      const w = Wx.at_(s.id, noon) || {};
      return `<div class="sector"><b>${esc(s.name)}</b>${w.ws != null ? `Vent ${Math.round(w.ws)} km/h ${dirName(w.wd)} <span class="arrow" style="transform:rotate(${(w.wd + 180) % 360}deg)">↑</span>${w.wg ? `, raf. ${Math.round(w.wg)}` : ''}` : 'Vent –'}<br>Houle ${w.hs != null ? fr1(w.hs) + ' m' : '–'}${w.sst != null ? ` · eau ${fr1(w.sst)} °C` : ''}</div>`;
    }).join('') : '';
    if (closed) { $('#c-results').innerHTML = `<li><b>Saison des Saint-Jacques ${esc(closed)}.</b><br><span class="small">Choisissez une autre cible ou modifiez les règles dans les réglages.</span></li>`; return; }
    // créneaux de jour uniquement (pêche sous-marine interdite de nuit)
    const lvIdx = LV_ORDER.indexOf(level);
    const cands = S.spots.map(f => f.properties).filter(p => p.type === type && LV_ORDER.indexOf(p.level) <= lvIdx && (!maxKm || homeKm(p) <= maxKm));
    const results = [];
    for (const p of cands) {
      const sun = Wx.sun(p.sector, a) || { rise: a + 8.5 * H, set: a + 17.5 * H };
      let t0 = Math.max(sun.rise + 30 * 60000, day === ymd(Date.now()) ? Date.now() : 0), t1 = sun.set - 30 * 60000;
      if (slot === 'matin') t1 = Math.min(t1, a + 13 * H);
      if (slot === 'aprem') t0 = Math.max(t0, a + 12 * H);
      if (t1 <= t0) continue;
      let best = null; const hours = [];
      for (let t = Math.ceil(t0 / (30 * 60000)) * 30 * 60000; t <= t1; t += 30 * 60000) {
        const s = scoreAt(p, t, level); if (!s) continue;
        hours.push([t, s.score]);
        if (!best || s.score > best.score) best = { ...s, t };
      }
      if (!best || best.score < 5) continue;
      const good = hours.filter(h => h[1] >= best.score * 0.85).map(h => h[0]);
      let w0 = best.t, w1 = best.t;
      for (const t of good) { if (t < w0 && good.includes(t + 30 * 60000)) w0 = t; }
      for (let t = best.t; good.includes(t + 30 * 60000); t += 30 * 60000) w1 = t + 30 * 60000;
      for (let t = best.t; good.includes(t - 30 * 60000); t -= 30 * 60000) w0 = t - 30 * 60000;
      results.push({ p, best, w0, w1 });
    }
    results.sort((x, y) => y.best.score - x.best.score);
    const perPlace = {}, top = [];
    for (const r of results) { const k = r.p.place; perPlace[k] = (perPlace[k] || 0) + 1; if (perPlace[k] <= 2) top.push(r); if (top.length >= 12) break; }
    $('#c-results').innerHTML = top.map(r => {
      const b = r.best, p = r.p, w = b.w;
      const chips = [];
      chips.push(`<span class="tag">Prof. ${fr1(b.dmed)} m (${fr1(Math.max(0, b.dlo))}–${fr1(b.dhi)})</span>`);
      if (w.ws != null) chips.push(`<span class="tag ${b.windPen > 0.4 ? 'warn' : 'ok'}">Vent ${Math.round(w.ws)} km/h ${dirName(w.wd)} ${b.o > 0.5 ? '(exposé)' : '(abrité)'}</span>`);
      if (b.offshore) chips.push('<span class="tag bad">Vent de terre fort : risque de dérive</span>');
      if (w.hs != null) chips.push(`<span class="tag ${b.wavePen > 0.4 ? 'warn' : 'ok'}">Houle ${fr1(b.hsEff)} m sur le spot</span>`);
      const sl = Cur.ready ? Cur.slacks(Cur.series(p, r.w0 - 3 * H, r.w1 + 3 * H, 10)).filter(x => x.t >= r.w0 - 1.5 * H && x.t <= r.w1 + 1.5 * H) : [];
      chips.push(`<span class="tag ${b.curPen > 0.3 ? 'warn' : ''}">${b.cur < 0.15 ? 'Courant faible' : `Courant ≈ ${fr1(b.cur)} nd${b.curDir != null && b.cur >= 0.3 ? ' ' + versDir(b.curDir) : ''}`}${sl.length ? ` · étale vers ${fmtTime(sl[0].t)}` : ''}</span>`);
      if (b.bonus) chips.push(`<span class="tag ok">Déjà des prises ici (${S.catchIdx.get(p.id)} jour${S.catchIdx.get(p.id) > 1 ? 's' : ''})</span>`);
      chips.push(`<span class="tag ${b.vis.cat.cls}">Visibilité ${visTxt(b.vis.m)} (${b.vis.cat.label})${b.vis.sat ? ' · satellite' : ''}</span>`);
      const eg = edgeAt(p, b.t);
      if (p.gis && Core.Gis.state(p.gis, b.t).doute) chips.push('<span class="tag warn">Pêche encore ouverte ? À vérifier</span>');
      if (p.canton) chips.push('<span class="tag bad">Cantonnement à vérifier : note divisée par deux</span>');
      if (p.chenal_m === 0) chips.push('<span class="tag bad">Dans un chenal ou un port</span>');
      else if (p.chenal_m < 300) chips.push(`<span class="tag warn">Chenal à ${p.chenal_m} m</span>`);
      if (eg != null && eg > 300) chips.push(`<span class="tag warn">Hors bande des 300 m (≈ ${eg} m du bord) : bouée bien visible</span>`);
      const ed = S.edits.get(p.id); if (ed) chips.push(`<span class="tag ok">Vérifié${ed.last.visi ? ` · visi ${fr1(ed.last.visi)} m` : ''}</span>`);
      return `<li data-id="${esc(p.id)}" data-t="${Math.round(b.t)}"><div class="head"><span class="score">${Math.round(b.score)}</span><div><b>${esc(p.name)}</b><br>
        <span class="small">Meilleur créneau <b>${fmtTime(r.w0)}–${fmtTime(r.w1)}</b> · ${LEVEL[p.level]}${home ? ` · <span class="km">${Math.round(homeKm(p))} km</span>` : ''}</span></div></div>
        <div class="why">${chips.join('')}</div>
        <div class="actions"><button class="btn" data-act="map" type="button">Voir sur la carte</button></div></li>`;
    }).join('') || `<li>Aucun spot adapté${maxKm ? ` à moins de ${maxKm} km` : ''} sur ce créneau. Essayez un autre jour, un autre créneau${maxKm ? ', une distance plus grande' : ''} ou un autre niveau.</li>`;
    $('#c-results').onclick = e => {
      const li = e.target.closest('li[data-id]'); if (!li || !e.target.closest('[data-act=map]')) return;
      const f = S.byId.get(li.dataset.id);
      showView('v-carte');
      if (!S.settings.overlays.includes('spots')) { S.settings.overlays.push('spots'); applyLayers(); }
      S.filters.species = null; S.filters.types.add(f.properties.type); S.filters.levels.add(f.properties.level); buildFilters();
      setMapTime(+li.dataset.t, { keep: true });
      map.fitBounds(L.geoJSON(f).getBounds(), { maxZoom: 16, paddingTopLeft: [40, 170], paddingBottomRight: [40, 40] });
      openSpot(f.properties.id);
    };
    void rule;
  }

  // ------------------------------------------------------------------ pêche à pied (bouton du Conseil) : en famille, ou Saint-Jacques et huîtres entre adultes
  // En famille : outil des parents. Où aller, quel jour, quelles heures, puis une vibration quand il est temps de remonter. Calculs : Core.fam*, plages : data/famille.json.
  const Fam = { data: null, n: 6, open: new Set(), vus: new Set(), osm: null, mini: null, rang: null, tab: 'fam' };
  const famJours = () => S.settings.famJours === 'semaine' ? Core.FAM.semaine : null;   // tous les jours, ou mercredis et week-ends
  const FAM_LIENS = {
    interdits: 'https://www.normandie.ars.sante.fr/les-interdictions-de-peche-pied',
    gisements: 'https://sigmas.social.gouv.fr/portal/apps/instant/basic/index.html?appid=b1fedf59d9d64db8b7f8a7702bdb7555',
    atlas: 'https://www.atlas-sanitaire-coquillages.fr/classification/map',
    regles: 'https://www.manche.gouv.fr/Politiques-publiques/Mer-littoral-et-peches/Peche-maritime/Peche-de-loisir',
  };
  const FAM_RAPPEL = 10 * 60000;   // second signal si personne n'a répondu au premier
  async function famLoad() {
    if (!Fam.data) {
      const j = await fetch('data/famille.json').then(r => r.json());
      for (const b of j.plages) b.sector = sectorOf(b.lat, b.lon);
      Fam.data = j;
    }
    return Fam.data;
  }
  const famBeach = id => Fam.data?.plages.find(b => b.id === id);
  const famKm = b => { const k = homeKm(b); return k == null ? '' : `${Math.max(1, Math.round(k))} km`; };
  const famDayName = t => cap(fmtDay(t));
  function famWxText(w) {
    if (!w) return '';
    return [w.tf != null ? `ressenti ${Math.round(w.tf)}\u00a0°C` : '', `vent ${Math.round(w.ws)}\u00a0km/h ${dirName(w.wd)}${w.shelter ? ' (abrité)' : ''}${w.wg >= 40 ? `, rafales ${Math.round(w.wg)}` : ''}`,
      w.pr == null ? '' : w.pr >= 1 ? 'pluie' : w.pr >= 0.2 ? 'un peu de pluie' : 'sec', w.hs != null && w.hs >= 0.5 ? `vagues ≈ ${fr1(w.hs)} m` : ''].filter(Boolean).join(' · ');
  }
  const famTag = i => `<span class="fn" style="background:${i.ok ? verdict(i.note).color : '#868e96'}">${i.ok ? i.note : '–'}</span>`;   // note sur 100
  const famRow = s => `<button class="fam-row gm-row" type="button" data-fam="${esc(s.b.id)}" data-t="${s.ret}">${famTag(s.i)}
      <span class="grow"><b>${esc(s.b.nom)}</b>${s.small ? ' <span class="small muted">(peu de plage)</span>' : ''}<br><span class="small">${fmtTime(s.arr)} → ${fmtTime(s.ret)} · ${s.i.ok ? esc(s.i.esp.map(x => x.n.toLowerCase()).join(', ')) : '<span class="muted">rien de ce que vous cherchez</span>'}</span></span><span class="small muted">${famKm(s.b)}</span></button>`;
  function famWxWait(t) { // pas de prévision pour cette date : jour où elle arrive
    const d = t - (Core.WX_LOAD - 1) * 24 * H;
    return d > Date.now() ? `Pas encore de météo : elle arrive ${ymd(d) === ymd(Date.now()) ? 'aujourd\'hui' : `le ${fmtDay(d)}`}.` : 'Météo indisponible pour l\'instant.';
  }
  const lendemain = d => ymd(midnight(d) + 36 * H);
  function famTrou(l, rien) { // jours absents, entre deux dates de la liste : pas de créneau, ou rien d'intéressant à ramasser (rien : jour -> créneaux)
    if (!l.length) return '';
    const auj = ymd(Date.now()), n = l.length, a = l.map(d => ({ j: Core.dayLabel(midnight(d) + 12 * H), m: MOIS[+d.slice(5, 7) - 1] })), un = a.every(x => x.m === a[0].m), z = a[n - 1];
    if (l[0] === auj && Fam.data.plages.some(b => Core.famSlot(b, auj))) return `<p class="small muted fam-trou">Aujourd'hui : les créneaux sont passés.</p>` + famTrou(l.slice(1), rien);
    const mo = x => un ? '' : ` ${x.m}`, suite = n > 2 && l.every((d, i) => !i || lendemain(l[i - 1]) === d);
    const nom = n === 1 ? `${z.j} ${z.m}` : suite ? `du ${a[0].j}${mo(a[0])} au ${z.j} ${z.m}` : `${a.slice(0, -1).map(x => x.j + mo(x)).join(', ')} et ${z.j} ${z.m}`;
    const cs = l.reduce((x, d) => x.concat((rien.get(d) || []).map(s => s.coef)), []).filter(x => x != null), lo = Math.min(...cs), hi = Math.max(...cs);
    if (!cs.length) return `<p class="small muted fam-trou"><b>${esc(cap(nom))}</b>\u00a0: pas de créneau, la mer est basse trop tôt le matin et trop tard le soir.</p>`;
    const k = l.find(d => rien.has(d));
    return `<p class="small muted fam-trou"><b>${esc(cap(nom))}</b>\u00a0: rien de ce que vous cherchez (coef.\u00a0${lo === hi ? lo : `${lo} à ${hi}`}). ${Fam.vus.has(k) ? '' : `<button class="lk" type="button" data-vus="${k}">Voir quand même</button>`}</p>`;
  }
  // ---- ce que la famille cherche : seules ces espèces comptent dans la note et décident si une sortie est proposée
  const FAM_GOUTS = ['couteau', 'palourde', 'coque', 'bouquet', 'crevette_grise', 'bigorneau'], FAM_SEUIL = 30;   // au départ : ce que la famille mange ; seuil : prise possible à partir de laquelle une sortie est proposée
  const FAM_POIDS = { bigorneau: 0.6, patelle: 0.6, crabe_vert: 0.6 };   // à toutes les marées et partout : une sortie pour eux seuls reste moyenne
  const famGouts = () => new Set(Array.isArray(S.settings.famGouts) ? S.settings.famGouts : FAM_GOUTS);
  const famTout = () => ['couteau', 'palourde', 'coque', 'bouquet', 'crevette_grise', 'bigorneau', 'crabe_vert', 'patelle'].map(id => [...FAM_VIE.sable, ...FAM_VIE.rochers].find(x => x.id === id));
  const famOffre = () => famTout().filter(x => Fam.data.plages.some(b => famLa(b, x)));   // celles qu'on peut garder sur au moins une plage
  const famLa = (b, x) => (FAM_VIE.rochers.includes(x) ? !!b.rochers : !x.si || !!b[x.si]) && !(b.relacher && x.si);   // l'espèce peut être ramassée et gardée sur cette plage
  function famInteret(b, s, g) { // esp : espèces cherchées, à portée et bonnes à garder, la plus prometteuse d'abord ; prise et note sur 100 (note : prise, puis météo)
    const mo = +ymd(s.ret).slice(5, 7) - 1, l = []; let reste = 1;
    for (const e of famEtat(b, s, s.ret)) {
      if (e.et !== 'ok' || e.rel || !g.has(e.x.id)) continue;
      const [a, z] = e.c, q = z ? clamp(0.6 + 0.4 * (s.eq - a) / (z - a), 0.6, 1) : a ? clamp(0.7 + 0.02 * (s.eq - a), 0.7, 1) : 1;   // coefficient juste suffisant, ou large
      const v = q * [0, 0.4, 0.75, 1][CAL[e.x.id]?.[mo] ?? 3] * (e.x.si ? 0.8 : 1) * (FAM_POIDS[e.x.id] || 1);   // saison ; espèce seulement signalée dans le secteur ; espèce courante
      reste *= 1 - 0.75 * v; l.push([v, e.x]);
    }
    const prise = Math.round(100 * (1 - reste)), w = s.v.lv === 2 ? 0.35 : s.v.lv === 1 ? (s.v.why.length > 1 ? 0.75 : 0.85) : 1;
    return { esp: l.sort((x, y) => y[0] - x[0] || Core.COEF[y[1].id][0] - Core.COEF[x[1].id][0]).map(x => x[1]), prise, note: Math.round(prise * w), ok: prise >= FAM_SEUIL };
  }
  function famGoutsUi() {
    const g = famGouts(), L = famOffre();
    $('#fa-gouts').innerHTML = `<summary><b>Vous cherchez</b>\u00a0: ${esc(L.filter(x => g.has(x.id)).map(x => x.n.toLowerCase()).join(', ').replace('crevettes roses, crevettes grises', 'crevettes roses et grises')) || 'rien pour l\'instant'}</summary>
      <div class="chipset">${L.map(x => `<button type="button" class="chip" data-gout="${x.id}" aria-pressed="${g.has(x.id)}">${esc(x.n)}</button>`).join('')}</div>
      <p class="small muted">Touchez pour ajouter ou retirer. Une sortie est proposée s'il y a au moins une de ces espèces à ramasser et à garder ce jour-là.</p>`;
  }
  function famGout(id) { // ajoute ou retire une espèce cherchée
    const g = famGouts(); if (!g.delete(id)) g.add(id);
    S.settings.famGouts = [...g]; kvSet('settings', S.settings); Fam.n = 6; Fam.vus.clear(); famDraw();
  }
  function famCarte(day, items, gm) { // une date : météo, plages, et les Saint-Jacques si c'est une grande marée
    const s = items[0], auj = ymd(Date.now()), all = Fam.open.has(day), N = 3, rest = items.length - N;
    return `<div class="card fam-day"><div><b>${esc(famDayName(s.ret))}</b>${day === auj ? ' <span class="small muted">aujourd\'hui</span>' : day === lendemain(auj) ? ' <span class="small muted">demain</span>' : ''}${s.coef ? ` <span class="small muted">· coef.\u00a0${s.coef}</span>` : ''}${s.coef >= 95 ? ' <span class="tag warn">grande marée</span>' : ''}</div>
        ${s.v.lv != null ? `<div class="small"><b>${esc(cap(s.v.label))}</b> · ${esc(famWxText(s.wx))}</div>` : Wx.data ? `<div class="small muted">${famWxWait(s.ret)}</div>` : ''}
        ${(all ? items : items.slice(0, N)).map(famRow).join('')}
        ${!all && rest > 0 ? `<button class="btn link small" type="button" data-open="${day}">${rest > 1 ? `Voir les ${rest} autres plages` : 'Voir l\'autre plage'}</button>` : ''}
        ${gm.has(day) ? `<button class="pied-lien" type="button" data-jour="${day}">${esc(Core.piedTxt(gm.get(day)))} à pied ce jour-là, entre adultes ›</button>` : ''}</div>`;
  }
  function famDraw() {
    if (!Fam.data) return;
    const g = famGouts(), D = Core.famDates(Fam.data.plages, Date.now(), Fam.n, homeKm, famJours(), s => famInteret(s.b, s, g)), gm = new Map((Pied.data ? piedDays(20) : []).map(d => [d.day, d]));
    let cur = ymd(Date.now());
    $$('#fa-jours .chip').forEach(c => c.setAttribute('aria-pressed', String((c.dataset.jours === 'semaine') === !!famJours())));
    famGoutsUi();
    $('#fa-dates').innerHTML = D.map(d => {
      const vide = [], rien = new Map(d.avant.map(x => [x.day, x.items]));
      for (; cur < d.day; cur = lendemain(cur)) if (Core.famDay(cur, famJours())) vide.push(cur);
      cur = lendemain(d.day);
      return famTrou(vide, rien) + (Fam.vus.has(d.avant[0]?.day) ? d.avant.map(x => famCarte(x.day, x.items, gm)).join('') : '') + famCarte(d.day, d.items, gm);
    }).join('') || '<p>Aucune date dans les prochains mois pour ce que vous cherchez. Ajoutez des espèces ci-dessus.</p>';
    $('#fa-more').classList.toggle('hidden', D.length < Fam.n);
    const bs = [...Fam.data.plages].sort((x, y) => (homeKm(x) ?? 0) - (homeKm(y) ?? 0));
    $('#fa-beaches').innerHTML = bs.map(b => `<button class="fam-row fam-b" type="button" data-fam="${esc(b.id)}"><span class="grow"><b>${esc(b.nom)}</b>${b.commune !== b.nom ? ` <span class="small muted">${esc(b.commune)}</span>` : ''}<br>
      <span class="small">${esc(cap(famTout().filter(x => g.has(x.id) && famLa(b, x)).map(x => x.n.toLowerCase()).join(', '))) || 'Rien de ce que vous cherchez'}</span><br><span class="small muted">${esc(cap(b.sol))}${famOsmShort(b)}</span></span><span class="small muted">${famKm(b)}</span></button>`).join('');
    $('#fa-home').innerHTML = S.settings.home ? '' : '<a href="#" data-act="home">Indiquez votre domicile</a> pour classer les plages par distance.';
  }
  async function renderFamille() {
    const st = $('#fa-status');
    famTabs(); await piedLoad().catch(() => { }); renderPied();
    try { await famLoad(); } catch { $('#fa-dates').innerHTML = '<p>Liste des plages indisponible : rouvrez l\'appli avec du réseau.</p>'; return; }
    renderFamAlert(); famDraw(); coefDetails($('#fa-coef'));
    st.textContent = 'Récupération de la météo…';
    let ok = true;
    try { await Wx.load(); } catch { ok = false; }
    st.textContent = $('#gm-status').textContent = !ok ? 'Météo indisponible : dates calculées sur la marée seulement.' : Wx.stale ? `Météo hors ligne (données du ${fmtDT(Wx.at)}).` : `Météo mise à jour à ${fmtTime(Wx.at)}. Au-delà de 2 à 3 jours, elle peut encore changer.`;
    famDraw(); renderPied();
    famOsm().then(v => { if (v) famDraw(); }).catch(() => { });
  }

  function famDist(b, [la, lo]) { // distance (m) d'un point au bord de la zone conseillée (grande marée : à l'arrivée sur la plage)
    if (b.especes) return haversine([b.lat, b.lon], [la, lo]);
    const kx = 111320 * Math.cos(la * Math.PI / 180), ky = 111200; let m = 1e9;
    for (const p of b.zone) for (let i = 1; i < p[0].length; i++) {
      const [x1, y1] = [(p[0][i - 1][0] - lo) * kx, (p[0][i - 1][1] - la) * ky], [x2, y2] = [(p[0][i][0] - lo) * kx, (p[0][i][1] - la) * ky];
      const dx = x2 - x1, dy = y2 - y1, t = clamp(-(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1), 0, 1);
      m = Math.min(m, Math.hypot(x1 + t * dx, y1 + t * dy));
    }
    return m;
  }
  // parkings, toilettes et jeux autour des plages (OpenStreetMap) : relevé fourni avec l'appli, rafraîchi en ligne par une seule requête tous les 60 jours
  const famAmen = b => Fam.osm?.[b.id] || b.osm || {};
  async function famOsm() {
    if (Fam.osm) return Fam.osm;
    const c = await kvGet('fam-osm', null), lieux = [...Fam.data.plages, ...(Pied.data?.lieux || [])];
    if (c && Date.now() - c.at < 60 * 24 * H && lieux.every(b => c.v[b.id])) return (Fam.osm = c.v);
    const q = '[out:json][timeout:30];(' + lieux.map(b => { const a = `(around:700,${b.lat},${b.lon})`; return `nwr["amenity"~"^(parking|toilets)$"]${a};nwr["leisure"="playground"]${a};`; }).join('') + ');out center tags;';
    const js = await overpass(q);
    if (!js || js.remark || !(js.elements || []).length) return c ? (Fam.osm = c.v) : null;   // serveur muet ou réponse incomplète : relevé fourni
    const v = {};
    for (const b of lieux) {
      const near = {};
      for (const e of js.elements || []) {
        const t = e.tags || {}, pos = e.center ? [e.center.lat, e.center.lon] : e.lat != null ? [e.lat, e.lon] : null;
        if (!pos || /^(private|no|customers|permit)$/.test(t.access || '')) continue;
        const k = t.leisure === 'playground' ? 'jeux' : t.amenity === 'toilets' ? 'wc' : 'p';
        if (haversine([b.lat, b.lon], pos) > 900) continue;
        const d = Math.round(famDist(b, pos) / 10) * 10;
        if (d <= 600 && (!near[k] || d < near[k].d)) near[k] = { d, lat: pos[0], lon: pos[1], name: t.name || '', fee: t.fee || '' };
      }
      v[b.id] = { ...b.osm, ...near };
    }
    await kvSet('fam-osm', { at: Date.now(), v });
    return (Fam.osm = v);
  }
  const famM = d => d < 20 ? 'au bord de la plage' : `à ${d}\u00a0m`;
  function famOsmShort(b) { const o = famAmen(b); return `${o.p ? ` · parking ${famM(o.p.d)}` : ''}${o.wc ? ' · toilettes' : ''}`; }
  function famOsmLong(b) {
    const o = famAmen(b);
    const l = [o.p && `parking${o.p.name ? ` « ${esc(o.p.name)} »` : ''} ${famM(o.p.d)}${o.p.fee === 'yes' ? ' (payant)' : o.p.fee === 'no' ? ' (gratuit)' : ''}`, o.wc && `toilettes ${famM(o.wc.d)}`, o.jeux && `aire de jeux ${famM(o.jeux.d)}`].filter(Boolean);
    return l.length ? `${cap(l.join(', '))} (OpenStreetMap).` : '';
  }

  // ---- fiche d'une plage : créneau, carte des zones, conseils
  function famPack(s, b) { // à emporter, selon la météo du créneau ou, à défaut, la saison
    const mo = +ymd(s ? s.ret : Date.now()).slice(5, 7), w = s?.wx, cold = w?.tf != null ? w.tf < 9 : mo >= 11 || mo <= 3, sunny = mo >= 4 && mo <= 9;
    return [mo >= 6 && mo <= 9 ? 'chaussures fermées qui vont à l\'eau' : 'bottes', 'seau et petite épuisette', ...(b?.couteaux && b.bas && s?.grande && famGouts().has('couteau') ? ['gros sel pour les couteaux'] : []), 'rechange complet et serviette',
      cold ? 'bonnet, gants et veste imperméable' : 'coupe-vent', ...(w?.pr >= 0.2 && !cold ? ['cirés'] : []), ...(sunny ? ['casquette et crème solaire'] : []),
      cold ? 'goûter et boisson chaude' : 'goûter et eau', 'téléphone chargé'];
  }
  // ce qu'on trouve, selon le sol, le mois et le coefficient (a à b : mois de présence près du bord ; crabes et crevettes passent l'hiver plus au large)
  // si : espèce signalée par secteur, pas plage par plage (champ de data/famille.json)
  const FAM_BOUQUET = 'à relâcher : pêche fermée jusqu\'à fin juin';
  const FAM_VIE = {
    rochers: [{ id: 'bigorneau', n: 'Bigorneaux', ou: 'sur les rochers et dans les mares' }, { id: 'patelle', n: 'Patelles', ou: 'collées aux rochers' }, { id: 'crabe_vert', n: 'Crabes verts', ou: 'sous les pierres et les algues', a: 4, b: 11 },
      { id: 'bouquet', n: 'Crevettes roses', ou: 'dans les mares, en bas des rochers', a: 5, b: 11, note: { 5: FAM_BOUQUET, 6: FAM_BOUQUET, 7: 'en juillet, relâchez les femelles qui portent des œufs' } }],
    sable: [{ id: 'crevette_grise', n: 'Crevettes grises', ou: 'au bord de l\'eau, à l\'épuisette', a: 4, b: 10 }, { id: 'coque', n: 'Coques', ou: 'sous quelques centimètres de sable', si: 'coques', sig: 'signalées' },
      { id: 'palourde', n: 'Palourdes', ou: 'dans le sable vaseux et le gravier', si: 'palourdes', sig: 'signalées' }, { id: 'couteau', n: 'Couteaux', ou: 'tout en bas de la plage', si: 'couteaux', sig: 'signalés' }],
    voir: [{ n: 'anémones', r: 1 }, { n: 'petits poissons', r: 1, a: 4, b: 11 }, { n: 'tortillons de vers' }],
  };
  const espLien = (id, txt) => id ? `<a href="#" data-esp="${id}">${txt}</a>` : txt;   // nom d'espèce qui ouvre sa fiche
  // ---- coefficient de marée nécessaire à chaque espèce (Core.COEF)
  const coefTxt = c => c[0] ? `coef.\u00a0${c[0]}+` : 'toutes marées';
  const jourCourt = t => { const [, m, d] = ymd(t).split('-').map(Number); return `${Core.weekday(t).slice(0, 3)}. ${d === 1 ? '1er' : d}\u00a0${['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'][m - 1]}`; };
  function coefProchain(id, now) { // prochain jour où l'espèce est à portée, de jour, et permise ; Saint-Jacques et huîtres : jours calculés lieu par lieu
    if (Pied.data && (id === 'sj' || id === 'huitre')) { const s = piedDays(40).reduce((a, d) => a || d.items.find(x => x.esp.includes(id) && x.coef >= Core.COEF[id][0]), null); return s ? { t: s.t, coef: s.coef } : null; }
    return Core.coefNext(Core.COEF[id][0], now, t => !seasonState(ruleOf(id), t));
  }
  function coefTable() {
    const now = Date.now(), g = new Map();
    for (const id of Object.keys(Core.COEF)) {
      const c = Core.COEF[id], n = c[0] ? coefProchain(id, now) : null, k = `${c[0]}|${n ? ymd(n.t) : ''}`;
      if (!g.has(k)) g.set(k, { c, n, ids: [] });
      g.get(k).ids.push(id);
    }
    return `<ul class="coef-l">${[...g.values()].sort((x, y) => x.c[0] - y.c[0] || (x.n?.t || 0) - (y.n?.t || 0)).map(x => `<li><span class="tag coef">${x.c[0] ? `${x.c[0]}+` : 'toutes'}</span><span class="grow">${x.ids.map(id => espLien(id, esc(ruleOf(id).nom))).join(', ')}</span>
        <span class="small muted">${x.n ? `${jourCourt(x.n.t)}<br>coef.\u00a0${x.n.coef}` : x.c[0] ? 'pas de date' : ''}</span></li>`).join('')}</ul>
      <p class="small muted">À droite, la prochaine date possible : basse mer de jour, pêche ouverte. Ces coefficients sont des repères, sauf celui de l'ormeau, fixé par l'arrêté. En apnée, ils ne comptent pas.</p>`;
  }
  function coefDetails(el) { // tableau replié, calculé à l'ouverture
    if (!el) return;
    if (!el.firstChild) { el.innerHTML = '<summary><b>Quel coefficient pour quoi\u00a0?</b></summary><div></div>'; el.addEventListener('toggle', () => { if (el.open) el.lastChild.innerHTML = coefTable(); }); }
    if (el.open) el.lastChild.innerHTML = coefTable();
  }
  // état d'une espèce pour un créneau (t0 : date) : ok (à portée), non (mer pas assez basse, ou hors de la zone), rare (pas la saison) ; rel : à relâcher
  // b.maxd : limite de la zone conseillée (m depuis le haut de plage), seulement là où la mer isole vite des rochers ; b.bas : bas de plage en sable, d'où le retour est direct, découvert aux grandes marées
  const famMin = d => d >= 300 ? `, soit ${Math.ceil(d / 50)}\u00a0min de marche` : '';   // sur le sable, un petit sur les épaules : 3 km/h
  const famMois = (x, t) => { const m = +ymd(t).slice(5, 7); return !x.a || (m >= x.a && m <= x.b); };
  function famEtat(b, s, t0) {
    const eq = s ? s.eq ?? 0 : 120;
    return [...(b.rochers ? FAM_VIE.rochers : []), ...FAM_VIE.sable.filter(x => !x.si || b[x.si])].map(x => {
      const c = Core.COEF[x.id], cou = x.id === 'couteau', bas = eq >= c[0];
      const m = cou ? Core.famSea(b, bas && s ? s.h : b.bmve) : x.si ? Core.famSea(b, Core.seaCoef(b.port, c[0])) : 0, loin = cou ? !b.bas : !!b.maxd && m > b.maxd + 50;   // m : distance (m) du haut de plage au niveau où vit l'espèce
      return { x, c, bas, m, loin, et: !famMois(x, t0) ? 'rare' : bas && !loin ? 'ok' : 'non', rel: (b.relacher && !!x.si) || !!seasonState(ruleOf(x.id), t0) };
    });
  }
  function famListe(b, s, now, g = famGouts()) { // les mêmes, avec les textes de la fiche et la prochaine date suffisante
    const eq = s ? s.eq ?? 0 : 120, t0 = s ? s.ret : now, mo = +ymd(t0).slice(5, 7);
    return famEtat(b, s, t0).map(({ x, c, bas, m, loin, et, rel }) => {
      const d = [x.ou], ici = [];
      if (x.si) d.push(`${x.sig} ${b[x.si]}`);
      if (x.note?.[mo]) d.push(x.note[mo]);
      if (et === 'ok' && c[1] && eq < c[1]) d.push(`mieux à partir de ${c[1]}`);
      if (loin) ici.push(`Ici, à environ ${m} m du haut de plage, au-delà de la zone verte.`);
      else if (x.id === 'couteau' && et === 'ok') ici.push(`Dans le sable mouillé, entre ${b.bas[0]} et ${b.bas[1]} m du haut de plage (en jaune sur la carte)${famMin(b.bas[1])}. Cherchez un trou en forme de 8. Une pincée de gros sel dessus et le couteau sort. Attrapez-le vous-même : la coquille coupe.`);
      if (b.relacher && x.si) ici.push('À relâcher : ici, rien à manger.');
      const n = et === 'non' && !loin && !rel && g.has(x.id) ? Core.famNext(b, now, 1, v => v.eq >= c[0] && famMois(x, v.ret))[0] : null;
      return { ...x, c, et, bas, rel, veut: g.has(x.id), d: d.join(' · '), ici: ici.join(' '), next: n || null };
    });
  }
  const famVoir = (b, mo) => FAM_VIE.voir.filter(x => (!x.r || b.rochers) && (!x.a || (mo >= x.a && mo <= x.b))).map(x => x.n);
  function famBref(b, L, s, next) { // l'essentiel, sous les heures : ce qu'on peut garder, et ce qui demande une plus grande marée
    const nom = x => espLien(x.id, x.n.toLowerCase()), ok = L.filter(x => x.veut && x.et === 'ok' && !x.rel).sort((x, y) => y.c[0] - x.c[0]), sur = ok.filter(x => !x.si).map(nom), pe = ok.filter(x => x.si).map(nom);
    const non = L.filter(x => x.veut && x.et === 'non' && !x.bas && !x.rel).sort((x, y) => x.c[0] - y.c[0]).map((x, i) => `${nom(x)} (${i ? '' : 'il faut '}${x.c[0]})`), n = next.find(x => x.ret !== s.ret), t = [];
    if (sur.length) t.push(`<b>À ramasser</b>\u00a0: ${sur.join(', ')}.`);
    if (pe.length) t.push(`<b>${sur.length ? 'Peut-être' : 'À ramasser, peut-être'}</b>\u00a0: ${pe.join(', ')}.`);
    if (!ok.length) t.push(`<b>Rien de ce que vous cherchez</b> ce jour-là.${n ? ` Ici, plutôt <a href="#" data-fam="${esc(b.id)}" data-t="${n.ret}">${esc(fmtDay(n.ret))}</a>.` : ''}`);
    if (non.length) t.push(`<b>${s.eq < s.coef - 2 ? `Mer pas assez basse à ${fmtTime(s.ret)}</b> (comme avec un coef.\u00a0${s.eq})` : 'Coef. trop faible</b>'}\u00a0: ${non.join(', ')}.`);
    return `<p class="small fam-bref">${t.join('<br>')}</p>`;
  }
  function famVie(b, L, s, now) {
    const mo = +ymd(s ? s.ret : now).slice(5, 7), m = MOIS[mo - 1], ou = a => a.join(', ').replace(/, ([^,]*)$/, ' et $1'), noms = l => ou(l.map((x, i) => espLien(x.id, i ? x.n.toLowerCase() : x.n)));
    const li = x => `<li class="${x.et}"><i role="img" aria-label="${x.et === 'ok' ? 'À portée' : 'Pas à portée'}">${x.et === 'ok' ? '✓' : '✕'}</i><div class="grow"><b>${espLien(x.id, x.n)}</b><span class="coef">${coefTxt(x.c)}</span>
        <p class="small">${esc(nb(cap(x.d)))}.${x.ici ? ` ${esc(nb(x.ici))}` : ''}${x.next ? ` <a class="fam-next" href="#" data-fam="${esc(b.id)}" data-t="${x.next.ret}">Prochaine date : ${jourCourt(x.next.ret)} (${x.next.coef})\u00a0›</a>` : ''}</p></div></li>`;
    const V = L.filter(x => x.veut), rares = V.filter(x => x.et === 'rare'), aussi = L.filter(x => !x.veut && x.et === 'ok'), voir = famVoir(b, mo);
    const manque = famOffre().filter(x => x.si && !b[x.si] && famGouts().has(x.id)).map(x => x.n.toLowerCase());
    return `<h3>Ce qu'on peut trouver ${s ? 'ce jour-là' : `en ${m}`}</h3>
      ${s ? `<p class="small">Coefficient ${s.coef ?? '–'}, en ${m}.${s.eq != null && s.eq < s.coef - 2 ? ` On remonte avant la basse mer : la mer n'est alors pas plus basse qu'avec un coefficient ${s.eq}.` : ''}${b.rochers ? ` Les rochers sont ${esc(nb(b.rochers))}.` : ''}</p>` : ''}
      <ul class="fam-vie">${['ok', 'non'].map(e => V.filter(x => x.et === e).sort((x, y) => x.c[0] - y.c[0]).map(li).join('')).join('')}
        ${rares.length ? `<li class="rare"><i role="img" aria-label="Pas la saison">–</i><div class="grow"><b>Rares en ${m}</b><p class="small">${noms(rares)}${mo <= 3 || mo >= 11 ? ' : plus au large l\'hiver' : ''}.</p></div></li>` : ''}</ul>
      <p class="small">${aussi.length ? `Aussi sur place, sans compter dans la note : ${noms(aussi.map(x => ({ ...x, n: x.n.toLowerCase() })))}. ` : ''}${manque.length ? `Pas signalés ici : ${ou(manque)}. ` : ''}${voir.length ? `À regarder : ${ou(voir)}. ` : ''}<button class="lk" type="button" data-act="gouts">Changer ce que vous cherchez</button></p>
      <p class="small muted">D'après le type de sol, la saison et les espèces signalées par secteur, pas un relevé sur place. Les coefficients sont des repères.</p>`;
  }
  function famDialog(id, t) {
    const b = famBeach(id); if (!b) return;
    const now = Date.now(), g = famGouts(), next = Core.famNext(b, now, 5, x => (x.i = famInteret(b, x, g)).ok, famJours());   // dates où il y a quelque chose à garder
    const s = (t && (next.find(x => x.ret === t) || Core.famSlot(b, ymd(t), now))) || next[0] || Core.famNext(b, now, 1, undefined, famJours())[0] || null;
    if (s && !s.i) s.i = famInteret(b, s, g);
    const mo = +ymd(s ? s.ret : now).slice(5, 7), vie = famListe(b, s, now, g), others = next.filter(x => !s || x.ret !== s.ret).slice(0, 4), o = famAmen(b);
    const dest = o.p ? [o.p.lat, o.p.lon] : [b.lat, b.lon];
    openModal(`<div class="fam-fiche" data-id="${esc(b.id)}" data-t="${s ? s.ret : ''}"><h2>${esc(b.nom)}</h2><p class="small muted">${[b.commune !== b.nom ? esc(b.commune) : '', famKm(b) ? `${famKm(b)} de chez vous` : ''].filter(Boolean).join(' · ')}</p>
      ${s ? `<div class="card attime"><div class="fam-titre"><b>${esc(famDayName(s.ret))}</b>${s.i.ok ? `<span class="small muted">note</span>${famTag(s.i)}` : ''}</div>
        <div class="fam-h"><div><span>On arrive</span><b>${fmtTime(s.arr)}</b></div><div><span>On remonte</span><b>${fmtTime(s.ret)}</b></div></div>
        <p class="small">Mer au plus bas vers ${fmtTime(s.t)} (${fr1(s.h)}\u00a0m, coef.\u00a0${s.coef ?? '–'})${s.tot ? `. ${s.nuit ? 'La nuit tombe avant' : 'C\'est trop tard pour les petits'} : on vient plus tôt, pendant que la mer descend${s.sea != null ? `. À ${fmtTime(s.ret)}, elle est à environ ${s.sea} m du haut de plage${famMin(s.sea)}` : ''}.` : `${s.sea != null ? `, à environ ${s.sea} m du haut de plage${famMin(s.sea)}` : ''}. Ensuite elle revient.`}${s.arr < now ? ` <b>Il reste ${fmtDur(s.ret - now)}.</b>` : ''}</p>
        ${famBref(b, vie, s, next)}
        <p class="small">${s.v.lv != null ? `<i class="vdot" style="background:${s.v.color}"></i> <b>${esc(cap(s.v.label))}</b> · ${esc(famWxText(s.wx))}` : `<span class="muted">${famWxWait(s.ret)}</span>`}</p>
        <div id="fam-arm"></div></div>` : '<p>Pas de créneau dans les prochains mois.</p>'}
      <div class="fam-map" aria-label="Carte de la plage : zone conseillée en vert, zones encerclées par la mer en rouge"></div>
      <p class="small fam-key"><i class="z"></i> ${b.maxd ? `où rester, à moins de ${b.maxd}\u00a0m du haut de plage` : 'où aller : le retour vers la plage y est direct'}${s?.grande && b.baszone ? '<br><i class="c"></i> bas de plage découvert ce jour-là, retour direct : couteaux' : ''}${b.pieges.length ? '<br><i class="p"></i> la mer entoure ces endroits avant de les couvrir : n\'y allez pas' : ''}</p>
      <p>${esc(b.resume)}</p>
      ${famVie(b, vie, s, now)}
      ${b.attention.length || (mo >= 5 && mo <= 10) ? `<div class="card warn-card"><b>Attention</b><ul>${b.attention.map(x => `<li>${esc(x)}</li>`).join('')}${mo >= 5 && mo <= 10 ? '<li>Des vives peuvent être enfouies dans le sable : jamais pieds nus. <a href="#" data-esp="vive">En cas de piqûre</a></li>' : ''}</ul></div>` : ''}
      <p class="small">${b.acces ? esc(b.acces) + ' ' : ''}<span id="fam-osm">${famOsmLong(b)}</span></p>
      <div class="actions"><a class="btn primary" id="fam-itin" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest[0]},${dest[1]}">Itinéraire</a></div>
      <h3>À emporter</h3><p>${esc(cap(famPack(s, b).join(', ')))}.</p>
      <h3>Si vous gardez quelque chose</h3>
      <ul class="small"><li>Le plus simple : regarder, relâcher au même endroit et reposer les pierres comme elles étaient.</li>
        <li>Tailles minimales : coque 2,7 cm, palourde 4 cm, couteau 10 cm, bouquet (crevette rose) 5 cm, étrille 6,5 cm. <a href="${FAM_LIENS.regles}" target="_blank" rel="noopener">Quantités et périodes</a></li>
        <li>Coquillages : ramassage toujours interdit dans les ports, les havres, la rade de Cherbourg et à l'embouchure de la Saire et de la Sinope.</li>
        <li>Avant d'en manger, regardez la zone sur l'<a href="${FAM_LIENS.atlas}" target="_blank" rel="noopener">atlas sanitaire</a> (A ou B : permis ; C : interdit ; non classée : on relâche), la <a href="${FAM_LIENS.gisements}" target="_blank" rel="noopener">qualité des gisements</a> et les <a href="${FAM_LIENS.interdits}" target="_blank" rel="noopener">interdictions du moment</a>. Toujours bien cuits pour les enfants.</li></ul>
      ${others.length ? `<h3>Autres dates ici</h3>${others.map(x => `<button class="fam-row" type="button" data-fam="${esc(b.id)}" data-t="${x.ret}">${famTag(x.i)}<b>${esc(cap(Core.dayLabel(x.ret)))} ${MOIS[+ymd(x.ret).slice(5, 7) - 1]}</b><span class="grow">${fmtTime(x.arr)} → ${fmtTime(x.ret)}</span></button>`).join('')}` : ''}
      <p class="small muted">Urgence en mer : 196 (gratuit).</p>
      <div class="actions"><button class="btn" data-close type="button">Fermer</button></div></div>`, box => {
      if (s) famArmUi($('#fam-arm', box), b, s);
      famMini($('.fam-map', box), b, !!s?.grande);
      box.addEventListener('click', e => {
        const r = e.target.closest('[data-fam]'); if (r) { e.preventDefault(); return famDialog(r.dataset.fam, +r.dataset.t); }
        if (e.target.closest('[data-act=gouts]')) { closeModal(); Fam.tab = 'fam'; showView('v-famille'); const d = $('#fa-gouts'); d.open = true; d.scrollIntoView({ block: 'center' }); }
      });
    }, () => { if (Fam.mini) { Fam.mini.remove(); Fam.mini = null; } });
  }
  function famMini(el, b, grande) { // petite carte de la plage : le doigt fait défiler la fiche ; « Agrandir » permet de se déplacer
    const m = Fam.mini = L.map(el, { zoomControl: false, zoomSnap: 0.25, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, keyboard: false, tapHold: false });
    m.attributionControl.setPrefix(false);
    BASES.ortho.layer().addTo(m);
    const poly = (c, st) => L.geoJSON({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: c } }, { interactive: false, style: { weight: 2, ...st } }).addTo(m);
    const z = poly(b.zone, { color: '#fff', fillColor: '#40c057', fillOpacity: 0.38 }), bb = z.getBounds();
    if (grande && b.baszone) bb.extend(poly(b.baszone, { color: '#ffd43b', fillColor: '#ffd43b', fillOpacity: 0.4 }).getBounds());
    if (Array.isArray(b.rochers) && b.rochers.length) bb.extend(poly(b.rochers, { color: '#f08c00', fillColor: '#f08c00', fillOpacity: 0.4 }).getBounds());
    if (b.pieges.length) { const r = poly(b.pieges, { color: '#e03131', weight: 2.5, fillColor: '#ff6b6b', fillOpacity: 0.55 }); bb.extend(r.getBounds()); }
    const o = famAmen(b);
    if (o.p) { L.marker([o.p.lat, o.p.lon], { interactive: false, icon: L.divIcon({ className: '', html: '<div class="acc-ico p">P</div>', iconSize: [26, 26] }) }).addTo(m); bb.extend([o.p.lat, o.p.lon]); }
    const fit = () => m.fitBounds(bb, { paddingTopLeft: [14, 48], paddingBottomRight: [14, 22] });   // sous les boutons, au-dessus de la mention des sources
    fit();
    const bar = document.createElement('div'); bar.className = 'fam-map-bar';
    bar.innerHTML = '<button type="button" data-m="pos">Ma position</button><button type="button" data-m="big">Agrandir</button>'; el.append(bar);
    L.DomEvent.disableClickPropagation(bar);
    let me = null;
    bar.onclick = e => {
      const k = e.target.dataset.m;
      if (k === 'big') { const big = el.classList.toggle('big'); e.target.textContent = big ? 'Réduire' : 'Agrandir'; m.dragging[big ? 'enable' : 'disable'](); m.invalidateSize(); fit(); }
      if (k === 'pos') {
        if (!navigator.geolocation) return toast('Position indisponible');
        navigator.geolocation.getCurrentPosition(p => {
          if (Fam.mini !== m) return;
          const ll = [p.coords.latitude, p.coords.longitude];
          if (haversine(ll, [b.lat, b.lon]) > 3000) return toast('Vous êtes à plus de 3 km de cette plage');
          if (me) me.setLatLng(ll); else me = L.marker(ll, { interactive: false, icon: L.divIcon({ className: '', html: '<div class="my-pos"></div>', iconSize: [18, 18] }) }).addTo(m);
          m.setView(ll, Math.max(m.getZoom(), 17));
        }, () => toast('Position introuvable'), { enableHighAccuracy: true, timeout: 15000 });
      }
    };
  }

  // ---- alerte « on remonte » : alarme native (vibration longue, écran éteint compris) ; dans le navigateur, seulement si l'appli reste ouverte
  const famSame = (b, s) => S.fam && !S.fam.fini && S.fam.id === b.id && S.fam.ret === s.ret;
  function famArmUi(el, b, s) {
    const on = famSame(b, s);
    el.innerHTML = on ? `<p class="fam-ok"><b>✓ Alerte prévue à ${fmtTime(s.ret)}</b><br><span class="small">${Native.isNative ? `Le téléphone vibrera longuement, puis encore à ${fmtTime(s.ret + FAM_RAPPEL)} si vous n'avez pas répondu.` : 'Dans la version web, gardez l\'appli ouverte : seule l\'appli Android vibre écran éteint.'}</span></p>
        <div class="actions">${Native.isNative ? '<button class="btn" type="button" data-a="test">Essayer la vibration</button>' : ''}<button class="btn" type="button" data-a="off">Annuler l'alerte</button></div>`
      : `<div class="actions"><button class="btn primary fam-go" type="button" data-a="on">M'alerter à ${fmtTime(s.ret)}</button></div>`;
    el.onclick = async e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'test') return famTest();
      e.target.disabled = true;
      if (a === 'on') await famArm(b, s); else await famClear();
      famArmUi(el, b, s); renderFamAlert(); departBanner();
    };
  }
  const famTest = () => Native.retourTest().then(() => toast('Voilà le signal pour remonter'), e => toast('Vibration impossible : ' + (e?.message || e), 5000));
  function famNative(f) {
    return Native.retourSet({ at: Math.round(f.ret), rappel: FAM_RAPPEL, titre: 'On remonte !', texte: f.nuit ? `La nuit va tomber à ${f.nom}.` : f.soir ? `C'est l'heure prévue à ${f.nom}.` : `C'est la basse mer à ${f.nom} : la mer va revenir.`,
      titreRappel: 'On remonte maintenant', texteRappel: f.nuit ? `Il fait bientôt nuit à ${f.nom}.` : f.soir ? `L'heure prévue à ${f.nom} est passée.` : `La mer remonte à ${f.nom} depuis la basse mer de ${fmtTime(f.ret)}.` });
  }
  async function famArm(b, s) {
    const f = { id: b.id, nom: b.nom, arr: s.arr, ret: s.ret, ...(s.nuit ? { nuit: true } : s.soir ? { soir: true } : {}) };
    if (Native.isNative) {
      const notif = await Native.notifPermission().catch(() => false);
      try { await famNative(f); } catch (e) { toast('Alerte impossible : ' + (e?.message || e), 6000); return; }
      if (!notif) toast('Notifications refusées : le téléphone vibrera, mais sans message.', 5000);
    }
    S.fam = f; await kvSet('fam', f);
  }
  async function famClear() { S.fam = null; await DB.del('kv', 'fam').catch(() => { }); if (Native.isNative) await Native.retourCancel(); }
  async function famSync() { // au démarrage et au retour dans l'appli : réponse donnée depuis la notification, alarme perdue, créneau passé
    const f = S.fam; if (!f) return;
    if (Date.now() > f.ret + 90 * 60000) return famClear();
    if (!Native.isNative) return;
    const st = await Native.retourState(); if (!st) return;
    if (st.fini === f.ret) return famClear();
    if (f.ret > Date.now() && st.at !== f.ret) await famNative(f).catch(() => { });
  }
  function renderFamAlert() {
    const el = $('#fa-alert'), f = S.fam; if (!el) return;
    el.innerHTML = f ? `<div class="card attime"><b>${esc(f.nom)}, ${esc(Core.dayLabel(f.ret))}</b><br>On arrive à ${fmtTime(f.arr)}, on remonte à <b>${fmtTime(f.ret)}</b>. ${Native.isNative ? 'Alerte prévue.' : ''}
      <div class="actions"><button class="btn" type="button" data-fam="${esc(f.id)}" data-t="${f.ret}">Voir</button>${Native.isNative ? '<button class="btn" type="button" data-a="test">Essayer la vibration</button>' : ''}<button class="btn" type="button" data-a="off">Annuler</button></div></div>` : '';
  }
  function famBanner(el) { // bandeau du jour : de 2 h avant l'arrivée jusqu'à la réponse « On est remontés »
    const f = S.fam, now = Date.now(), fam = !!f && now > f.arr - 2 * H && now < f.ret + 90 * 60000, avis = fam ? null : majAvis(), show = fam || !!avis, was = !el.classList.contains('hidden');
    el.classList.toggle('hidden', !show); document.body.classList.toggle('has-banner', show);
    if (was !== show) setTimeout(() => map?.invalidateSize(), 50);
    if (!show) return;
    if (avis) return majBanner(el, avis);
    const late = now >= f.ret;
    el.classList.toggle('late', late);
    el.innerHTML = `<span>${late ? '<b>On remonte :</b> la mer revient' : `On remonte à <b>${fmtTime(f.ret)}</b>`} · ${esc(f.nom)}</span><button class="btn" id="db-fam" type="button">${late ? 'On est remontés' : 'Voir'}</button>`;
    $('#db-fam').onclick = async () => { if (!late) { await famLoad().catch(() => { }); await piedLoad().catch(() => { }); return lieuDialog(f.id, f.ret); } await famClear(); departBanner(); renderFamAlert(); };
    if (!Native.isNative && late && Fam.rang !== f.ret) { Fam.rang = f.ret; navigator.vibrate?.([900, 250, 900, 250, 900, 800, 900, 250, 900]); }
  }
  function initFamille() {
    $('#fa-back').onclick = () => showView('v-conseil');
    $('#fa-more').onclick = () => { Fam.n += 6; famDraw(); };
    $('#v-famille').addEventListener('click', async e => {
      const o = e.target.closest('[data-open]'); if (o) { Fam.open.add(o.dataset.open); return famDraw(); }
      const vu = e.target.closest('[data-vus]'); if (vu) { Fam.vus.add(vu.dataset.vus); return famDraw(); }
      const go = e.target.closest('[data-gout]'); if (go) return famGout(go.dataset.gout);
      if (e.target.closest('[data-act=home]')) { e.preventDefault(); return homeDialog(famDraw); }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'test') return famTest();
      if (a === 'off') { await famClear(); renderFamAlert(); return departBanner(); }
      const tab = e.target.closest('[data-tab]'); if (tab) { Fam.tab = tab.dataset.tab; return famTabs(); }
      const js = e.target.closest('[data-jours]'); if (js) { S.settings.famJours = js.dataset.jours; kvSet('settings', S.settings); Fam.n = 6; return famDraw(); }
      const j = e.target.closest('[data-jour]'); if (j) return piedOpenDay(j.dataset.jour);
      if (a === 'pied-on' || a === 'pied-off') return piedToggle(a === 'pied-on');
      const r = e.target.closest('[data-fam]'); if (r) lieuDialog(r.dataset.fam, +r.dataset.t || null);
    });
    $('#gm-more').onclick = () => { Pied.n += 6; renderPied(); };
    $('#c-pied').onclick = e => { const c = e.target.closest('[data-jour]'); if (c) openPied(); };
  }

  // ------------------------------------------------------------------ Saint-Jacques et huîtres à pied, aux grandes marées
  // Calculs : Core.pied*, lieux et zones : data/apied.json, gisements ouverts ou fermés : data/gisements.json (version en ligne si elle est plus récente).
  const Pied = { data: null, n: 6, memo: null, plan: [], ok: null };
  const SITE = 'https://sephirock-dev.github.io/spots-chasse/';
  const nb = s => String(s).replace(/« /g, '«\u00a0').replace(/ ([:;!?»])/g, '\u00a0$1').replace(/(\d) (m|cm|km|h|min|N)\b/g, '$1\u00a0$2');   // rien d'isolé en début de ligne
  async function piedLoad() {
    if (!Pied.data) {
      const j = await fetch('data/apied.json').then(r => r.json());
      for (const l of j.lieux) l.sector = sectorOf(l.lat, l.lon);
      Pied.data = j;
    }
    return Pied.data;
  }
  const lieuDialog = (id, t) => String(id).startsWith('gm-') ? piedDialog(id, t) : famDialog(id, t);
  const piedLieu = id => Pied.data?.lieux.find(l => l.id === id);
  const piedWant = () => S.settings.pied?.type === 'sj' ? ['sj'] : null;
  const piedOn = () => S.settings.pied?.on ?? true;
  function piedDays(n) { // jours possibles, gardés une demi-heure (la météo est relue à chaque affichage)
    const k = Math.floor(Date.now() / 18e5) + '/' + Wx.at + '/' + (S.settings.home?.lat || '') + '/' + (Core.Gis.d?.maj || '');
    if (Pied.memo?.k !== k || (Pied.memo.d.length < n && !Pied.memo.fin)) { const m = Math.max(n, 20), d = Core.piedDays(Pied.data.lieux, Date.now(), m, null, homeKm); Pied.memo = { k, d, fin: d.length < m }; }
    return Pied.memo.d.slice(0, n);
  }
  const dans = day => { const n = Math.round((midnight(day) - midnight(ymd(Date.now()))) / (24 * H)); return n <= 0 ? 'aujourd\'hui' : n === 1 ? 'demain' : `dans ${n} jours`; };
  const piedEsp = s => cap(s.esp.map(e => Core.PIED_ESP[e]).join(' et '));
  function renderPiedCard() { // en haut du Conseil : le prochain jour à Saint-Jacques, et celui des huîtres s'il vient plus tôt
    const el = $('#c-pied'); if (!el || !Pied.data) return;
    const D = piedDays(20), want = piedWant(), sj = D.find(d => d.sj), hu = want ? null : D.find(d => d.huitre), d = sj || hu;
    if (!d) { el.innerHTML = ''; return; }
    const it = d.items.filter(s => !sj || s.esp.includes('sj')), j = Math.round((midnight(d.day) - midnight(ymd(Date.now()))) / (24 * H));
    const nj = x => +x.day.slice(8) === 1 ? '1er' : +x.day.slice(8), au = (Core.piedGroups(sj ? D.filter(x => x.sj) : D).find(q => q.includes(d)) || []).filter(x => x !== d).map(nj);
    const aussi = au.length ? ` · aussi le${au.length > 1 ? 's' : ''} ${au.length > 1 ? `${au.slice(0, -1).join(', ')} et ${au[au.length - 1]}` : au[0]}` : '';
    el.innerHTML = `<button class="pied-card${j <= 7 ? ' proche' : ''}" type="button" data-jour="${d.day}"><span class="grow"><b>${sj ? 'Saint-Jacques' : 'Huîtres'} à pied : ${esc(fmtDay(it[0].t))}</b><br>
      <span class="small">${it.map(s => `${esc(s.l.nom)} ${fmtTime(s.arr)} → ${fmtTime(s.ret)}`).join('<br>')}</span><br><span class="small muted">${cap(dans(d.day))}${aussi}${sj && hu && hu.day < sj.day ? ` · huîtres seules : ${esc(fmtDay(hu.items[0].t))}` : ''}</span></span><span class="chev" aria-hidden="true">›</span></button>`;
  }
  function openPied() { Fam.tab = 'gm'; showView('v-famille'); }
  function piedOpenDay(day) { // jour touché dans la liste « En famille » : onglet des grandes marées, et la fiche du premier lieu
    const d = piedDays(40).find(x => x.day === day); Fam.tab = 'gm'; famTabs(); renderPied();
    if (d) piedDialog(d.items[0].l.id, d.items[0].ret);
  }
  function famTabs() {
    $$('#fa-tabs .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.tab === Fam.tab)));
    $('#fa-fam').classList.toggle('hidden', Fam.tab !== 'fam'); $('#fa-gm').classList.toggle('hidden', Fam.tab !== 'gm');
  }
  const gisState = id => Core.Gis.state(id, Date.now());
  function piedEtat() { // gisements de Saint-Jacques, zone par zone
    const z = Object.keys(Core.Gis.z), G = Core.Gis.d;
    if (!z.length) return '<p class="small">Liste des zones indisponible.</p>';
    const li = z.map(k => { const g = gisState(k), txt = g.s === 'ouvert' ? g.z.fin ? `ouvert jusqu'au ${jourLong(g.z.fin).replace(/ \d+$/, '')}` : 'ouvert' : g.s === 'ferme' ? 'fermé' : 'saison suivante pas encore publiée';
      return `<li><i class="vdot" style="background:${g.s === 'ouvert' ? '#2b8a3e' : g.s === 'ferme' ? '#e03131' : '#adb5bd'}"></i><span><b>${esc(g.z.nom)}\u00a0: ${txt}</b><br><span class="small">${esc(nb(g.z.note))}</span></span></li>`; }).join('');
    return `<ul class="gm-etat">${li}</ul><p class="small">Une zone fermée aux bateaux de pêche l'est aussi pour nous, à pied comme en apnée. <span class="muted">Vérifié le ${esc(fmtDate(midnight(G.verifie) + 12 * H))}.</span></p>
      <p class="small">À revérifier la veille : <a href="${PIED_LIENS.comite}" target="_blank" rel="noopener">comité des pêches</a>, ou DDTM de la Manche au <a href="tel:+33250791500">02&nbsp;50&nbsp;79&nbsp;15&nbsp;00</a>.</p>`;
  }
  const PIED_LIENS = { comite: 'https://comite-peches-normandie.fr/crpmem-arborescence-79-coquilles-saint-jacques' };
  function piedRegles(esp = ['sj', 'huitre']) {
    const l = [];
    for (const e of esp) {
      const r = ruleOf(e); if (!r) continue;
      l.push(`<li><b><a href="#" data-esp="${e}">${e === 'sj' ? 'Saint-Jacques' : 'Huîtres creuses'}</a></b> : ${fr1(r.taille_min_cm)} cm au moins, ${r.quota_jour} par personne et par jour. ${e === 'sj' ? 'À la main, au couteau, au croc ou à l\'épuisette : pas de drague ni de râteau.' : 'Au couteau, au croc ou au détroqueur. ' + esc(r.note || '')}</li>`);
    }
    return `<ul class="small">${l.join('')}<li>On rapporte les coquillages entiers : les décortiquer sur place est interdit.</li></ul>`;
  }
  const piedRow = s => `<button class="fam-row gm-row" type="button" data-fam="${esc(s.l.id)}" data-t="${s.ret}">${s.v.lv != null ? `<i class="vdot" style="background:${s.v.color}"></i>` : ''}
      <span class="grow"><b>${fmtTime(s.arr)} → ${fmtTime(s.ret)}</b> · ${esc(s.l.nom)}<br><span class="small">${esc(piedEsp(s))} · coef. ${s.coef ?? '–'}${s.v.lv ? ` · ${esc(s.v.label)}` : ''}</span></span><span class="small muted">${famKm(s.l)}</span></button>`;
  function renderPied() {
    if (!Pied.data) { $('#gm-dates').innerHTML = '<p>Liste des lieux indisponible : rouvrez l\'appli avec du réseau.</p>'; return; }
    const D = piedDays(Pied.n);
    $('#gm-dates').innerHTML = D.map(d => `<div class="card fam-day"><div><b>${esc(famDayName(d.items[0].t))}</b> <span class="small muted">${dans(d.day)}</span>${d.items.some(s => s.belle) ? ' <span class="tag ok">belle marée</span>' : ''}${d.items.some(s => s.doute) ? ' <span class="tag warn">ouverture à confirmer</span>' : ''}</div>
        ${d.items.map(piedRow).join('')}</div>`).join('') || '<p>Aucun jour possible dans les prochains mois.</p>';
    $('#gm-more').classList.toggle('hidden', D.length < Pied.n);
    $('#gm-etat').innerHTML = piedEtat(); $('#gm-regles').innerHTML = piedRegles();
    piedAlertUi(); renderPiedCard();
  }
  function piedDialog(id, t) {
    const l = piedLieu(id); if (!l) return;
    const now = Date.now(), all = piedDays(40).reduce((a, d) => a.concat(d.items), []).filter(s => s.l.id === id);
    const s = (t && (all.find(x => x.ret === t) || Core.piedSlots(l, ymd(t)).find(x => x.ret === t))) || all[0] || null, others = all.filter(x => !s || x.ret !== s.ret).slice(0, 5), o = famAmen(l), dest = o.p ? [o.p.lat, o.p.lon] : [l.lat, l.lon];
    const esp = s ? s.esp : Object.keys(l.especes), hu = esp.includes('huitre'), g = gisState(l.gis);
    openModal(`<div class="fam-fiche" data-id="${esc(l.id)}" data-t="${s ? s.ret : ''}"><h2>${esc(l.titre)}</h2><p class="small muted">${[esc(l.commune), famKm(l) ? `${famKm(l)} de chez vous` : ''].filter(Boolean).join(' · ')}</p>
      ${s ? `<div class="card attime"><b>${esc(famDayName(s.t))}</b> ${s.esp.map(e => `<span class="tag ${e === 'sj' ? 'sj' : ''}">${cap(Core.PIED_ESP[e])}</span>`).join('')}
        <div class="fam-h"><div><span>On arrive</span><b>${fmtTime(s.arr)}</b></div><div><span>On remonte</span><b>${fmtTime(s.ret)}</b></div></div>
        <p class="small">Mer au plus bas vers ${fmtTime(s.t)} (${fr1(s.h)} m, coef. ${s.coef ?? '–'}). ${s.nuit ? 'La nuit tombe avant : on remonte plus tôt.' : 'Ensuite elle revient.'}${s.arr < now ? ` <b>Il reste ${fmtDur(s.ret - now)}.</b>` : ''}</p>
        <p class="small">${s.v.lv != null ? `<i class="vdot" style="background:${s.v.color}"></i> <b>${esc(cap(s.v.label))}</b> · ${esc(famWxText(s.wx))}` : `<span class="muted">${famWxWait(s.ret)}</span>`}</p>
        ${s.doute ? '<p class="small"><b>Ouverture à confirmer :</b> la pêche à la Saint-Jacques peut fermer avant cette date.</p>' : ''}
        <div id="fam-arm"></div></div>` : '<p>Pas de jour possible dans les prochains mois.</p>'}
      <div class="fam-map" aria-label="Carte : bas de plage en vert, rochers à huîtres en orange, bancs isolés par la mer en rouge"></div>
      <p class="small fam-key"><i class="z"></i> bas de plage : Saint-Jacques${l.rochers.length ? '<br><i class="h"></i> rochers : huîtres' : ''}${l.pieges.length ? '<br><i class="p"></i> la mer passe derrière : n\'y allez pas' : ''}</p>
      <h3>Où chercher</h3>
      <ul class="small">${Object.keys(l.ou).map(e => `<li><b>${cap(Core.PIED_ESP[e])}</b> : ${esc(nb(l.ou[e]))}</li>`).join('')}<li>${esc(nb(l.resume))} Comptez ${l.dist[0]} à ${l.dist[1]}\u00a0m depuis le haut de la plage.</li></ul>
      <div class="card warn-card"><b>Entre adultes, et jamais seul</b><ul><li>L'eau ne dépasse pas la taille. En waders, ceinture serrée ; en combinaison, on flotte.</li>${l.attention.map(x => `<li>${esc(nb(x))}</li>`).join('')}</ul></div>
      <h3>À vérifier la veille</h3>
      <ul class="small"><li>Saint-Jacques : ${g.s === 'ouvert' ? 'pêche ouverte' : g.s === 'ferme' ? '<b>pêche fermée</b>' : 'saison pas encore publiée'} au ${esc(fmtDate(midnight(Core.Gis.d?.verifie || ymd(now)) + 12 * H))}. À confirmer auprès du <a href="${PIED_LIENS.comite}" target="_blank" rel="noopener">comité des pêches</a> ou de la DDTM, <a href="tel:+33250791500">02&nbsp;50&nbsp;79&nbsp;15&nbsp;00</a>.</li>
        <li>Santé : <a href="${FAM_LIENS.interdits}" target="_blank" rel="noopener">interdictions du moment</a> et <a href="${FAM_LIENS.atlas}" target="_blank" rel="noopener">atlas sanitaire</a> (A ou B : permis ; C : interdit).</li></ul>
      <p class="small"><span id="fam-osm">${famOsmLong(l)}</span></p>
      <div class="actions"><a class="btn primary" id="fam-itin" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest[0]},${dest[1]}">Itinéraire</a></div>
      <h3>À emporter</h3><p>Combinaison ou waders, bâton pour sonder, épuisette ou croc, filet, réglette${hu ? ', gants épais et détroqueur pour les huîtres' : ''}, lampe frontale, téléphone chargé et protégé de l'eau.</p>
      <h3>Ce qu'on peut garder</h3>${piedRegles(Object.keys(l.especes))}
      ${others.length ? `<h3>Autres jours ici</h3>${others.map(x => `<button class="fam-row" type="button" data-fam="${esc(l.id)}" data-t="${x.ret}">${x.v.lv != null ? `<i class="vdot" style="background:${x.v.color}"></i>` : ''}<b>${esc(cap(Core.dayLabel(x.t)))} ${MOIS[+ymd(x.t).slice(5, 7) - 1]}</b><span class="grow">${fmtTime(x.arr)} → ${fmtTime(x.ret)}</span></button>`).join('')}` : ''}
      <p class="small muted">Urgence en mer : 196 (gratuit).</p>
      <div class="actions"><button class="btn" data-close type="button">Fermer</button></div></div>`, box => {
      if (s) famArmUi($('#fam-arm', box), l, s);
      famMini($('.fam-map', box), l, false);
      box.addEventListener('click', e => { const r = e.target.closest('[data-fam]'); if (r) { e.preventDefault(); piedDialog(r.dataset.fam, +r.dataset.t); } });
    }, () => { if (Fam.mini) { Fam.mini.remove(); Fam.mini = null; } });
  }
  // ---- alertes datées d'avance : reprogrammées à chaque ouverture, elles partent même sans réseau et appli fermée
  async function piedSync(ask = false) {
    if (!Pied.data) await piedLoad();
    const on = piedOn();
    Pied.plan = on ? Core.piedPlan(Pied.data.lieux, Date.now(), piedWant(), 10, homeKm) : [];
    if (Native.isNative) {
      Pied.ok = ask ? await Native.notifPermission().catch(() => false) : await Native.notifGranted();
      if (Pied.ok || !on) await Native.notifPlan(Core.PIED.ids, Pied.plan.map(x => ({ ...x, extra: { kind: 'pied', at: x.at, day: x.day, jours: x.jours } }))).catch(e => { Pied.ok = false; console.warn('alertes de grande marée', e); });
    }
    piedAlertUi();
  }
  function piedAlertTxt() {
    const p = Pied.plan[0];
    if (!piedOn()) return 'Alerte désactivée.';
    if (!Native.isNative) return 'Dans la version web, pas de notification : seule l\'appli Android peut vous prévenir.';
    if (Pied.ok === false) return 'Notifications pas encore autorisées sur ce téléphone.';
    return p ? `Alerte activée. La prochaine : ${fmtDay(p.at)} à ${fmtTime(p.at)}.` : 'Alerte activée. Aucune grande marée à annoncer pour l\'instant.';
  }
  function piedAlertUi() {
    const el = $('#gm-alerte'), on = piedOn(), manque = Native.isNative && on && Pied.ok === false;
    if (el) el.innerHTML = `<div class="card"><b>Me prévenir</b><br><span class="small">${esc(piedAlertTxt())}${on && Native.isNative && !manque ? ' Trois jours avant chaque grande marée, puis la veille du meilleur jour.' : ''}</span>
      ${Native.isNative ? `<div class="actions"><button class="btn${on && !manque ? '' : ' primary'}" type="button" data-a="${on && !manque ? 'pied-off' : 'pied-on'}">${on && !manque ? 'Désactiver' : manque ? 'Autoriser les notifications' : 'Activer'}</button></div>` : ''}</div>`;
    if ($('#s-pied')) { $('#s-pied').checked = on; $('#s-pied-type').value = S.settings.pied?.type || 'tout'; $('#s-pied-status').textContent = piedAlertTxt(); }
  }
  async function piedToggle(on, type = S.settings.pied?.type || 'tout') {
    S.settings.pied = { on, type }; await kvSet('settings', S.settings);
    await piedSync(on); renderPiedCard();
    if (on && Native.isNative && !Pied.ok) toast('Notifications refusées : autorisez-les dans les réglages Android (Applications › Spots chasse › Notifications).', 7000);
  }
  // notification touchée : le ou les jours annoncés, recalculés avec la météo du moment
  async function piedNotif(d) {
    await piedLoad().catch(() => { });
    const jours = d.extra?.jours || [], draw = () => {
      const D = Pied.data ? piedDays(40).filter(x => jours.includes(x.day)) : [], av = jours.filter(j => midnight(j) + 24 * H > Date.now()), t = av.length ? midnight(av[0]) + 12 * H : null;
      const non = t && Pied.data ? Pied.data.lieux.reduce((a, l) => a.concat(Object.keys(l.especes).map(e => ({ l, e, o: Core.piedOpen(l, e, t) })).filter(x => !x.o.ok)), []) : [];   // fermé depuis l'envoi de l'alerte
      return (non.length ? `<div class="card ferme-card" id="pied-ferme"><b>Attention, c'est fermé</b>${non.map(x => `<br>${cap(Core.PIED_ESP[x.e])} à ${esc(x.l.nom)} : ${esc(nb(x.o.why || 'pêche fermée.'))}`).join('')}</div>` : '')
        + (D.map(x => `<div class="card fam-day"><b>${esc(famDayName(x.items[0].t))}</b>${x.items.map(piedRow).join('')}</div>`).join('') || (non.length ? '' : `<p class="notif-body">${esc(d.body || '')}</p><p class="small muted">Ces créneaux sont passés.</p>`)); };
    openModal(`<h2>${esc(d.title || 'Grande marée')}</h2>
      <p class="small muted">Arrivée → heure où l'on remonte. Touchez une ligne pour la carte et les consignes.</p>
      <div id="pied-notif">${draw()}</div>
      <p class="small">À vérifier la veille : la météo, les <a href="${FAM_LIENS.interdits}" target="_blank" rel="noopener">interdictions sanitaires</a> et l'<a href="${PIED_LIENS.comite}" target="_blank" rel="noopener">ouverture de la pêche</a>.</p>
      <div class="actions"><button class="btn" data-act="pied" type="button">Tous les jours possibles</button><button class="btn primary" data-close type="button">Fermer</button></div>`, box => {
      box.addEventListener('click', e => {
        const r = e.target.closest('[data-fam]'); if (r) return piedDialog(r.dataset.fam, +r.dataset.t);
        if (e.target.closest('[data-act=pied]')) { closeModal(); openPied(); }
      });
      const redraw = () => { const el = $('#pied-notif', box); if (el) el.innerHTML = draw(); };
      refreshGis().then(redraw).catch(() => { }); Wx.load().then(redraw).catch(() => { });   // l'alerte a été écrite d'avance : ouverture et météo du moment
    });
  }
  // ouverture et fermeture des gisements : la version en ligne peut être plus récente que celle de l'appli
  async function refreshGis() {
    const r = await fetch(`${SITE}data/gisements.json?j=${ymd(Date.now())}`, { cache: 'no-cache' }); if (!r.ok) return;
    const j = await r.json();
    if (!j?.zones || (j.maj || '') <= (Core.Gis.d?.maj || '')) return;
    Core.Gis.init(j); await kvSet('gis', j);
    refreshSpots(); computeStrip(); renderLabels(); await piedSync(); if (Pied.data) renderPied();
  }

  // ------------------------------------------------------------------ réglages, sauvegarde
  const APP = self.APP_VERSION || { n: 0, date: '' }, jourLong = d => { const [y, m, j] = d.split('-').map(Number); return `${j === 1 ? '1er' : j} ${MOIS[m - 1]} ${y}`; };
  function renderVersion() { // numéro et date, puis où en est la mise à jour
    const el = $('#s-version'); if (!el) return;
    const base = `<b>Version ${APP.n}</b> du ${jourLong(APP.date)} · <a href="#" data-act="versions">ce qui a changé</a>`; el.innerHTML = base;
    el.onclick = e => { const a = e.target.closest('[data-act]'); if (a) { e.preventDefault(); ({ versions: versionsDialog, use: majUse, install: majDialog, again: majAgain })[a.dataset.act](); } };
    if (Native.isNative) { majLigne(); if (Date.now() - Maj.at > 60000) majCheck(true); return; }
    fetch(`${SITE}version.js?j=${Date.now()}`, { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(t => {
      const n = +(t.match(/APP_VERSION = \{ n: (\d+)/)?.[1] || 0); if (n) el.innerHTML = base + (n > APP.n ? `<br><b>La version ${n} est sortie.</b>` : ' · à jour');
    }).catch(() => { });
  }
  function versionsDialog() {
    openModal(`<h2>Ce qui a changé</h2><p class="small muted">Vous avez la version ${APP.n}, du ${jourLong(APP.date)}.</p>
      <ul class="versions">${(self.APP_HISTORIQUE || []).map(([n, d, l]) => `<li><b>Version ${n}</b> <span class="small muted">${jourLong(d)}</span><ul class="small">${l.map(x => `<li>${esc(nb(x))}</li>`).join('')}</ul></li>`).join('')}</ul>
      ${Maj.e?.actif ? `<p class="small">Un souci avec la version ${APP.n} ? <a href="#" id="maj-back">Revenir à la version ${Maj.e.avant}</a></p>` : ''}
      <div class="actions"><button class="btn primary" data-close type="button">Fermer</button></div>`, box => {
      const a = $('#maj-back', box); if (a) a.onclick = e => { e.preventDefault(); if (majLibre(true)) Native.majBack().catch(x => toast('Retour impossible : ' + (x?.message || x), 5000)); };
    });
  }

  // ------------------------------------------------------------------ mise à jour de l'appli (Android ; sur le site, le navigateur s'en charge)
  // Version légère, le cas courant : ses fichiers arrivent dès l'ouverture, puis servent au lancement suivant, au retour après dix minutes
  // d'absence, ou tout de suite si on le demande. Version qui change la partie Android : un bouton télécharge l'APK, puis Android demande confirmation.
  const Maj = { e: null, d: null, at: 0, run: null, err: false, hide: 0, neuf: false, quit: 0 };
  function majCheck(force) { // cherche une nouvelle version, au plus une fois par demi-heure, et télécharge si elle est légère
    if (Maj.run || !Native.isNative || (!force && Date.now() - Maj.at < H / 2)) return Maj.run || Promise.resolve();
    Maj.run = (async () => {
      Maj.e = await Native.majState(); if (!Maj.e) return;
      try {
        const d = Maj.d = await Native.majOnline(); Maj.at = Date.now(); Maj.err = false;
        if (d.legere && d.n > APP.n && d.n !== Maj.e.pret && d.n !== Maj.e.refus) { majRender(); await Native.majGet(); Maj.e = await Native.majState(); }
      } catch (e) { Maj.err = true; console.warn('mise à jour', e); }
    })().finally(() => { Maj.run = null; majRender(); });
    majLigne();
    return Maj.run;
  }
  function majRender() { majLigne(); departBanner(); }
  function majLigne() { // suite de la ligne « Version » des réglages
    const el = $('#s-version'); if (!el || !Native.isNative) return;
    const { e, d } = Maj, n = d?.n || 0, btn = (act, t) => `<br><button class="btn" type="button" data-act="${act}">${t}</button>`;
    let t = '';
    if (e?.pret > APP.n) t = `<br><b>La version ${e.pret} est prête.</b> Elle servira au prochain lancement.${btn('use', 'Utiliser maintenant')}`;
    else if (n > APP.n && n === e?.refus) t = `<br>${e.cause === 'demarrage' ? `La version ${n} n'a pas démarré sur ce téléphone : l'appli est revenue à la version ${APP.n}.` : `Vous êtes revenu de la version ${n} à la version ${APP.n}.`}${btn('again', `Reprendre la version ${n}`)}`;
    else if (n > APP.n && !d.legere) t = `<br><b>La version ${n} est sortie.</b> Elle change la partie Android : il faut l'installer.${btn('install', 'Installer')}`;
    else if (Maj.run) t = n > APP.n ? ` · téléchargement de la version ${n}…` : ' · recherche de nouveautés…';
    else if (Maj.err) t = ' · recherche impossible pour le moment';
    else if (n) t = ' · à jour';
    let s = $('.maj', el); if (!s) { s = document.createElement('span'); s.className = 'maj'; el.append(s); }
    s.innerHTML = t + '<br><span class="muted">L\'appli se met à jour toute seule quand vous l\'ouvrez avec du réseau.</span>';
  }
  function majLibre(dire) { // rien en cours que le changement de version couperait
    if (S.current) { if (dire) toast('Terminez d\'abord la sortie en cours.', 4000); return false; }
    return dire || ($('#modal').classList.contains('hidden') && !Route.active);
  }
  async function majUse() {
    if (!majLibre(true)) return;
    try { await Native.majUse(); } catch (e) { toast('Mise à jour impossible : ' + (e?.message || e), 5000); }
  }
  async function majAgain() { // version écartée : reprise seulement si on le demande
    if (!majLibre(true)) return;
    toast('Téléchargement…', 30000);
    try { await Native.majGet(); toast('Version prête'); await majUse(); } catch (e) { toast('Téléchargement impossible : ' + (e?.message || e), 5000); }
  }
  function majAvis() { // bandeau : version installée depuis la dernière fois, prête, ou à installer
    if (!Native.isNative || S.current) return null;
    const { e, d } = Maj;
    if (e?.pret > APP.n && Maj.hide < e.pret) return { n: e.pret, txt: `Version <b>${e.pret}</b> prête`, btn: 'Utiliser', act: majUse };
    if (d?.n > APP.n && !d.legere && Maj.hide < d.n) return { n: d.n, txt: `Version <b>${d.n}</b> à installer`, btn: 'Voir', act: majDialog };
    if (Maj.neuf) return { n: 0, txt: `Version <b>${APP.n}</b> installée`, btn: 'Nouveautés', act: () => { Maj.neuf = false; departBanner(); versionsDialog(); } };
    return null;
  }
  function majBanner(el, a) {
    el.classList.remove('late');
    el.innerHTML = `<span>${a.txt}</span><span class="b-act"><button class="btn" id="db-maj" type="button">${a.btn}</button><button class="btn link" id="db-x" type="button" aria-label="Fermer">✕</button></span>`;
    $('#db-maj').onclick = a.act;
    $('#db-x').onclick = () => { if (a.n) { Maj.hide = a.n; kvSet('majHide', a.n); } else Maj.neuf = false; departBanner(); };
  }
  const mo = o => `${Math.max(1, Math.round(o / 1e6))} Mo`;
  function majDialog() { // version qui change la partie Android
    const d = Maj.d; if (!d || d.legere) return;
    const news = (d.nouveautes || []).filter(x => x[0] > APP.n).flatMap(x => x[2]);
    openModal(`<h2>Installer la version ${d.n}</h2>
      ${news.length ? `<ul class="small">${news.map(x => `<li>${esc(nb(x))}</li>`).join('')}</ul>` : ''}
      <p>Cette version change la partie Android : il faut l'installer. Vos données restent en place.</p>
      <p class="small muted">Téléchargement : ${mo(d.octets)}. La première fois, Android ouvre ses réglages : autorisez Spots chasse à installer des applis, puis revenez ici.</p>
      <div id="maj-prog" class="hidden"><div class="progress"><span></span></div><p class="small"></p></div>
      <div class="actions"><button class="btn primary" id="maj-go" type="button">Télécharger et installer</button><button class="btn" data-close type="button">Plus tard</button></div>`, box => {
      const go = $('#maj-go', box), pr = $('#maj-prog', box);
      go.onclick = async () => {
        if (!majLibre(true)) return;
        go.disabled = true;
        try {
          await Native.majInstall(p => { pr.classList.remove('hidden'); $('.progress span', pr).style.width = `${Math.round(100 * p.fait / (p.total || d.octets))}%`; $('p', pr).textContent = `${mo(p.fait)} sur ${mo(p.total || d.octets)}`; });
          pr.classList.remove('hidden'); $('p', pr).textContent = 'Android vous demande maintenant de confirmer la mise à jour.';
        } catch (e) { toast(e?.code === 'AUTORISATION' ? 'Sans cette autorisation, l\'appli ne peut pas s\'installer elle-même.' : 'Mise à jour impossible : ' + (e?.message || e), 6000); }
        go.disabled = false;
      };
    });
  }
  async function majStart() { // l'appli a démarré : la version en service est gardée, puis on cherche la suivante
    await Native.majOk(); Native.majHold(!!S.current);
    const vu = await kvGet('version', 0), hide = await kvGet('majHide', 0);
    Maj.neuf = vu > 0 && vu < APP.n; Maj.hide = hide; if (vu !== APP.n) kvSet('version', APP.n);
    Native.onActive(on => {
      if (!on) { Maj.quit = Date.now(); return; }
      if (Maj.e?.pret > APP.n && Date.now() - Maj.quit > 6e5 && majLibre()) majUse(); else majCheck();
    });
    if (Maj.neuf) departBanner();
    const e = Maj.e = await Native.majState();
    if (e?.cause === 'demarrage' && e.refus > APP.n && (await kvGet('majRefus', 0)) !== e.refus) { kvSet('majRefus', e.refus); toast(`La version ${e.refus} n'a pas démarré : l'appli est revenue à la version ${APP.n}.`, 8000); }
    setTimeout(() => majCheck(), 2500);   // la carte d'abord
  }
  function renderSettings() {
    renderVersion();
    $('#s-level').value = S.settings.level; renderHome();
    $('#s-alert').checked = !!S.settings.alert?.on; $('#s-alert-type').value = S.settings.alert?.type || 'fav';
    $('#s-green').checked = !!S.settings.green?.on; piedAlertUi();
    renderBackupStatus(); renderOfflineList(); renderReliability();
    $('#s-rules').value = JSON.stringify(S.rules, null, 1);
    $('#s-about').innerHTML = `
      <p><b>Spots</b> : générés automatiquement en croisant la carte des natures de fond au 1/50 000 et le relief Litto3D Normandie (lidar 2016-2018, maille 5 m) du Shom. Saint-Jacques = fond meuble peu accidenté de 0,5 à 14 m sous le zéro ; homard = roche accidentée de 0 à 10 m ; poisson = roche avec relief de 1 à 15 m. Les zones de cultures marines (+150 m), la rade de Cherbourg, les passes, les cantonnements et les zones où la pêche ou la plongée sont interdites sont exclues. Il est aussi interdit de naviguer à moins de 50 m des digues et des forts de Cherbourg (arrêté n° 09 du 28 février 2019) : aucun spot n'y déborde. Trois cantonnements à crustacés, au large de Cosqueville et de Quinéville et autour de la centrale de Flamanville, manquent dans les données du Shom et leurs limites restent introuvables ou imprécises : leurs spots restent affichés avec un avertissement, et leur note est divisée par deux. Un trait pointillé signale un fond déduit seulement du relief, à vérifier en plongée. Zone couverte : de Saint-Germain-sur-Ay (havre compris) à Barfleur puis jusqu'à la baie des Veys (Utah Beach, pointe de Brévands) et aux îles Saint-Marcouf ; les eaux de Jersey (Écréhou) et la côte du Calvados ne sont pas couvertes. Sur la côte ouest et vers Saint-Marcouf, le relief laser est plus lisse et les rides de sable sont écartées : vérifiez sur place.</p>
      <p><b>Marée</b> : prédictions calculées à partir de trois ans d'observations des marégraphes de Cherbourg, Diélette et Brest (Shom, réseau REFMAR), et des corrections de ports rattachés pour Omonville, Barfleur, Saint-Vaast, Carteret, Portbail, Saint-Germain-sur-Ay, les îles Saint-Marcouf et la baie des Veys (ces six-là calées sur les prédictions publiées du Shom : écart médian de quelques minutes et de moins de 10 cm). Écart typique de quelques minutes et ±15 cm avec l'annuaire officiel ; Goury est approximatif. Valable jusqu'à fin 2029. ${esc(Tides.note)}</p>
      <p><b>Météo</b> : modèles de Météo-France (AROME à 2 jours, puis ARPEGE jusqu'à 4 jours), complétés au-delà par le modèle européen ECMWF, et modèles de vagues, via Open-Meteo. Au-delà de 2 à 3 jours, la prévision devient nettement moins sûre.</p>
      <p><b>Courants</b> : atlas de courants de marée 2D du Shom (Manche, maille 2 km, pleine mer de Cherbourg ± 6 h, coefficients 45 et 95 interpolés), ramené sur chaque spot à la vitesse maximale Shom de l'endroit. Près de la côte, la renverse arrive souvent un peu plus tôt qu'au large.</p>
      <p><b>Profondeur au doigt</b> : relevé laser Litto3D (2016-2018) en priorité ; ailleurs, dans le Nord-Cotentin, sondes des levés bathymétriques du Shom (1900-2019), recalées sur Litto3D et indiquées comme moins précises. Sur la côte ouest au sud de Flamanville et sur la côte est au sud de Quinéville, seul le relevé laser est utilisé (pas de donnée là où le laser n'a pas porté, au large de Ravenoville par exemple). Aux îles Saint-Marcouf et à Saint-Germain-sur-Ay, le zéro des cartes est estimé d'après les ports voisins (±20 cm). Comparées aux levés récents du Shom, les profondeurs de l'app s'écartent typiquement de 20 à 40 cm (jusqu'à 0,7 m vers Barfleur).</p>
      <p><b>Saint-Jacques et huîtres à pied</b> : un jour est proposé quand la mer descend à 90 cm ou moins au-dessus du zéro à Saint-Vaast, et à 1,30 m ou moins à Portbail (environ coef. 95), de jour, pendant au moins une demi-heure ; pour les huîtres de Saint-Vaast, 1,30 m suffit (environ coef. 85). Ces seuils sont une estimation, d'après le relief et les sorties racontées dans la presse locale : à corriger après vos propres sorties. Lieux cités par le CPIE du Cotentin. Zones ouvertes ou fermées : comité des pêches de Normandie (bulletin du 29 octobre 2026) et FNPSA. Une zone fermée aux professionnels l'est aussi à la pêche de loisir (code rural et de la pêche maritime, art. R. 921-84).</p>
      <p><b>Accès</b> : plages, cales, parkings, toilettes, douches et points d'eau d'OpenStreetMap (© contributeurs OpenStreetMap, ODbL).</p>
      <p><b>Visibilité estimée</b> : la base est la profondeur de Secchi mesurée par satellite (Copernicus Marine, couleur de l'eau, maille 1 km, sinon 4 km ; image de la veille, souvent masquée par les nuages), relevée pour chaque spot trois fois par jour par une tâche GitHub. Entre deux images, l'app la fait évoluer avec la houle des 72 h passées sur le spot (selon son exposition, sa profondeur et son fond), la pluie des 48 h, le coefficient et la saison du plancton. Un plongeur voit en général moins loin à l'horizontale que la profondeur de Secchi : l'app en compte ${fr1(Sat.k)} fois la valeur${Sat.kN ? `, d'après ${Sat.kN} de vos relevés` : ' par défaut, puis cale ce rapport sur vos relevés'}. Vos observations récentes (même spot ou spots voisins, sur 4 jours) corrigent ensuite l'estimation. Les mètres affichés restent une estimation. La couche « Transparence de l'eau (satellite) » montre l'image : jaune = eau claire, violet = eau trouble.</p>
      <p><b>Bande des 300 m</b> : la bande littorale se compte depuis le bord de l'eau ; les bateaux y sont limités à 5 nœuds. L'app calcule pour chaque spot la distance au bord de l'eau selon la hauteur de marée (trait de côte Shom et estran Litto3D) et la signale dans la fiche et le Conseil. Chenaux : balisage latéral et zones portuaires du Shom. Vérifiez les arrêtés du préfet maritime et les règlements de port.</p>
      <p><b>Quoi chasser</b> : tendances générales de présence près des côtes du Cotentin, croisées avec vos règles (tailles, périodes) et vos prises passées.</p>
      <p><b>En famille</b> : 12 plages choisies pour leur pente douce et leur retour facile. La zone verte est la partie de la plage découverte à une basse mer moyenne, d'où le chemin vers la terre ne descend jamais. Elle n'a pas de limite de distance, sauf à la Sambière (150 m), où la mer isole vite des rochers ; en rouge, les rochers et bancs de sable que la mer entoure avant de les couvrir (relief Litto3D, 2016-2018, maille 5 m : le sable a pu bouger). L'heure de remonter est celle de la basse mer, comme le recommandent les Sauveteurs en mer (SNSM). Note sur 100 : ce qu'on peut ramasser et garder parmi les espèces que vous cherchez (coefficient juste suffisant ou large, saison, espèce seulement signalée dans le secteur ; les espèces de toutes les marées, comme le bigorneau, comptent moins), puis la météo, qui retire 15 à 25 % si elle est moyenne et 65 % si la sortie est à reporter. Sans aucune de ces espèces, la sortie n'est pas proposée. Météo : vert au-dessus de 8 °C ressentis, par vent faible et sans pluie. Ces seuils sont un choix de l'appli. « Ce qu'on peut trouver » est déduit du type de sol (relief, carte des fonds, photo aérienne), de la saison et du coefficient, sans inventaire plage par plage. Couteaux, coques et palourdes : signalés par secteur (CPIE du Cotentin, Attitude Manche, Cotentin Tourisme) ; le bas de plage en sable vient du relief. Quantités, périodes et outils : arrêté n° 116/2026 du 30 juin 2026, texte signé. Tailles : arrêté du 26 octobre 2012, modifié le 6 janvier 2026. Classement sanitaire : arrêté du 4 novembre 2026 (atlas-sanitaire-coquillages.fr). Parkings, toilettes et jeux : © contributeurs OpenStreetMap. Interdictions permanentes de ramassage : ARS Normandie.</p>
      <p><b>Coefficient affiché</b> : celui de la pleine mer de Brest qui précède la basse mer, car c'est lui qui explique le mieux la hauteur de cette basse mer sur nos côtes. Une même journée a donc deux coefficients, un par marée.</p>
      <p><b>Coefficient par espèce</b> : repères des guides la-peche-a-pied.fr et monestran.fr, qui varient de 10 à 15 points de l'un à l'autre, recoupés avec les hauteurs d'eau d'ici ; seul celui de l'ormeau (100) est fixé par l'arrêté. Quand on remonte avant la basse mer, l'appli compte le coefficient qui correspond à la hauteur d'eau à cette heure-là. À corriger d'après vos propres sorties.</p>
      <p><b>Webcams</b> : liens vers des webcams publiques (Windy, Windfinder et autres sites), qui peuvent changer ou disparaître.</p>
      <p><b>Licences</b> : natures de fond, Litto3D, limite terre-mer, références altimétriques, réglementation © Shom, Licence Ouverte 2.0 ; épaves et câbles © Shom, CC BY-SA 4.0 ; atlas de courants et levés bathymétriques © Shom, Licence Ouverte 2.0 ; transparence satellite : E.U. Copernicus Marine Service Information ; balisage et zones portuaires © Shom (Licence Ouverte 2.0) ; accès © contributeurs OpenStreetMap (ODbL) ; fonds de carte © IGN, © contributeurs OpenStreetMap ; balisage © OpenSeaMap ; Leaflet (BSD-2).</p>
      <p class="muted">Ne pas utiliser pour la navigation. La réglementation (tailles, quotas, périodes, zones) évolue : vérifiez-la auprès de la DDTM de la Manche.</p>`;
  }
  async function exportAll() {
    const out = { app: 'spots-chasse', version: 1, appli: self.APP_VERSION?.n, date: new Date().toISOString() };
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots']) out[s] = await DB.all(s);
    const photos = await DB.all('photos');
    out.photos = await Promise.all(photos.map(p => new Promise(res => { const r = new FileReader(); r.onload = () => res({ id: p.id, data: r.result }); r.readAsDataURL(p.blob); })));
    download(`spots-chasse-sauvegarde-${ymd(Date.now())}.json`, JSON.stringify(out));
  }
  function exportCSV() {
    const rows = [['date', 'heure', 'espece', 'nombre', 'taille_cm', 'poids_g', 'spot', 'note', 'profondeur_m', 'latitude', 'longitude']];
    for (const c of [...S.catches].sort((a, b) => a.date - b.date)) rows.push([fmtDate(c.date), fmtTime(c.date), ruleOf(c.species).nom, c.count || 1, c.size ?? '', c.weight ?? '', spotName(c.spot), c.note || '', c.fond != null ? String(c.fond).replace('.', ',') : '', c.lat?.toFixed(5) ?? '', c.lon?.toFixed(5) ?? '']);
    download(`prises-${ymd(Date.now())}.csv`, rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
  }
  async function importAll(file) {
    let d; try { d = JSON.parse(await file.text()); } catch { return toast('Fichier illisible (sauvegarde .json ou .txt attendue)'); }
    if (d.app !== 'spots-chasse') return toast('Ce fichier n\'est pas une sauvegarde de l\'app');
    if (!confirm('Remplacer les données de ce téléphone par celles de la sauvegarde ?')) return;
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots', 'photos']) await DB.clear(s);
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots']) for (const v of d[s] || []) await DB.put(s, v);
    for (const p of d.photos || []) { const blob = await (await fetch(p.data)).blob(); await DB.put('photos', { id: p.id, blob }); }
    toast('Sauvegarde importée'); setTimeout(() => location.reload(), 800);
  }

  // ------------------------------------------------------------------ courants (fiche)
  const versDir = deg => { const n = dirName(deg); return /^[EO]/.test(n) ? `vers l'${n}` : `vers le ${n}`; };
  function drawCurrent(canvas, ser, axis, slacks) {
    const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth || 320, Hh = 110;
    canvas.width = W * dpr; canvas.height = Hh * dpr;
    const g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, Hh);
    if (ser.length < 2) return;
    const a = ser[0].t, b = ser[ser.length - 1].t;
    const top = Math.max(1, Math.ceil(Math.max(...ser.map(s => s.kn)) * 2) / 2);
    const X = t => 30 + (t - a) / (b - a) * (W - 38), Y = v => 8 + (1 - v / top) * (Hh - 30);
    g.font = '11px system-ui'; g.fillStyle = '#5b6b76'; g.strokeStyle = '#d9e2e8'; g.lineWidth = 1;
    const st = top > 4 ? 2 : top > 2 ? 1 : 0.5;
    for (let v = 0; v <= top + 1e-9; v += st) { g.beginPath(); g.moveTo(30, Y(v)); g.lineTo(W - 8, Y(v)); g.stroke(); g.fillText(fr1(v), 0, Y(v) + 4); }
    for (let t = Math.ceil(a / (2 * H)) * 2 * H; t <= b; t += 2 * H) g.fillText(fmtTime(t).slice(0, 2) + 'h', X(t) - 7, Hh - 6);
    const bw = Math.max(1.5, (W - 38) / ser.length - 0.5);
    for (const s of ser) {
      g.fillStyle = Math.cos((s.dir - axis) * Math.PI / 180) >= 0 ? '#1971c2' : '#e8590c';
      g.fillRect(X(s.t) - bw / 2, Y(s.kn), bw, Y(0) - Y(s.kn));
    }
    const now = Date.now();
    if (now > a && now < b) { g.strokeStyle = '#212529'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(now), 4); g.lineTo(X(now), Y(0)); g.stroke(); g.setLineDash([]); }
    g.fillStyle = '#2b8a3e';
    for (const s of slacks) { g.beginPath(); g.arc(X(s.t), Y(0) - 4, 4, 0, 7); g.fill(); }
  }
  function fillCurCard(p) {
    const el = $('#cur-card'); if (!el) return;
    if (!Cur.ready) { el.innerHTML = `<b>Courant</b> : ${currentText(p.vmax)}`; return; }
    const now = Date.now(), a = midnight(ymd(now));
    const c = Cur.at(p, now), ser = Cur.series(p, a + 6 * H, a + 22 * H, 10);
    if (!ser.length) { el.innerHTML = `<b>Courant</b> : ${currentText(p.vmax)}`; return; }
    const sl = Cur.slacks(ser), peak = ser.reduce((m, s) => s.kn > m.kn ? s : m, ser[0]);
    const axis = peak.dir;
    el.innerHTML = `<b>Courant estimé maintenant : ${c ? `${fr1(c.kn)} nd${c.kn >= 0.2 ? ' ' + versDir(c.dir) : ''}` : '–'}</b>${c?.coef ? ` <span class="small muted">(coef. ${c.coef})</span>` : ''}
      <br><span class="small">${sl.length ? `Étale${sl.length > 1 ? 's' : ''} vers ${sl.map(s => fmtTime(s.t)).join(' et ')}` : 'Pas d\'étale nette dans la journée'} · le plus fort vers ${fmtTime(peak.t)} (${fr1(peak.kn)} nd)</span>
      <canvas class="tide cur" aria-label="Force du courant de 6h à 22h"></canvas>
      <div class="small"><span style="color:#1971c2">■</span> ${versDir(axis)} · <span style="color:#e8590c">■</span> ${versDir(axis + 180)} · <span style="color:#2b8a3e">●</span> étale</div>
      <div class="small muted">Atlas de courants de marée du Shom (maille 2 km${p._cd > 2.5 ? `, point de calcul à ${fr1(p._cd)} km` : ''}), ramené à la force du courant sur ce spot. Près de la côte, la renverse arrive souvent un peu avant celle du large : soyez à l'eau avant l'étale.</div>`;
    drawCurrent($('canvas', el), ser, axis, sl);
  }

  // ------------------------------------------------------------------ « Je pars »
  const hhmm = ms => fmtTime(ms).replace('h', ':');
  function departMsg(o) {
    const lien = `https://maps.google.com/?q=${o.lat.toFixed(5)},${o.lon.toFixed(5)}`;
    return `Je pars en ${o.act} : ${o.place} (${lien}). Mise à l'eau vers ${fmtTime(o.start)}, retour prévu vers ${fmtTime(o.ret)}${o.with ? `, avec ${o.with}` : ''}. `
      + `Si tu n'as pas de nouvelles à ${fmtTime(o.ret + 30 * 60000)}, appelle-moi ; sans réponse, appelle le 196 (secours en mer, gratuit) en donnant ce lieu.`;
  }
  async function sendText(phone, text) {
    const sms = phone && `sms:${phone.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(text)}`;
    if (Native.isNative) {
      if (sms) { await Native.openUrl(sms); return true; }
      return Native.shareText(text);
    }
    if (sms) { location.href = sms; return true; }
    if (navigator.share) { try { await navigator.share({ text }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
    try { await navigator.clipboard.writeText(text); toast('Message copié : collez-le dans votre messagerie'); return true; } catch { return false; }
  }
  async function departDialog(place) {
    const contact = await kvGet('contact', { name: '', phone: '' });
    const ret0 = Math.ceil((Date.now() + 2.5 * H) / (15 * 60000)) * 15 * 60000;
    openModal(`<h2>Je pars</h2>
      <label class="field">Lieu <input type="text" id="dp-place" value="${esc(place.name)}"></label>
      <label class="field">Activité <select id="dp-act"><option>chasse sous-marine</option><option>Saint-Jacques en apnée</option><option>pêche à pied</option><option>randonnée palmée</option></select></label>
      <div class="row wrap"><label class="field">Retour prévu vers <input type="time" id="dp-ret" value="${hhmm(ret0)}"></label>
      <label class="field">Avec <input type="text" id="dp-with" placeholder="binôme (facultatif)"></label></div>
      <div class="row wrap"><label class="field">Prévenir <input type="text" id="dp-cname" value="${esc(contact.name)}" placeholder="Prénom"></label>
      <label class="field">Téléphone <input type="tel" id="dp-cphone" value="${esc(contact.phone)}" placeholder="06 12 34 56 78"></label></div>
      <label class="field">Message <textarea id="dp-msg" rows="6" style="font-family:inherit;font-size:15px;min-height:120px"></textarea></label>
      <label class="check"><input type="checkbox" id="dp-gps" ${S.current ? 'disabled' : ''}> Démarrer aussi la sortie GPS</label>
      <div class="actions"><button class="btn primary" id="dp-sms" type="button">Envoyer par SMS</button><button class="btn" id="dp-share" type="button">Autre appli…</button><button class="btn" data-close type="button">Annuler</button></div>
      <p class="small muted">Urgence en mer : 196 (CROSS, gratuit depuis un portable) ou VHF canal 16. En apnée, ne partez jamais seul dans l'eau.</p>`, box => {
      const read = () => {
        const [hh, mm] = ($('#dp-ret', box).value || '00:00').split(':').map(Number);
        let ret = midnight(ymd(Date.now())) + (hh * 60 + mm) * 60000; if (ret < Date.now() - H) ret += 24 * H;
        return { place: $('#dp-place', box).value.trim() || place.name, lat: place.lat, lon: place.lon, act: $('#dp-act', box).value, with: $('#dp-with', box).value.trim(), start: Date.now(), ret,
          name: $('#dp-cname', box).value.trim(), phone: $('#dp-cphone', box).value.trim() };
      };
      let edited = false;
      const upd = () => { if (!edited) $('#dp-msg', box).value = departMsg(read()); };
      $('#dp-msg', box).addEventListener('input', () => { edited = true; });
      for (const id of ['#dp-place', '#dp-act', '#dp-ret', '#dp-with']) $(id, box).addEventListener('input', upd);
      upd();
      const go = async viaSms => {
        const o = read(); o.msg = $('#dp-msg', box).value;
        await kvSet('contact', { name: o.name, phone: o.phone });
        const gps = $('#dp-gps', box).checked;
        const ok = await sendText(viaSms ? o.phone : '', o.msg);
        if (!ok) return;
        await kvSet('depart', o); S.depart = o; closeModal(); departBanner();
        if (Native.isNative && await Native.notifPermission().catch(() => false))
          Native.notifyAt(2001, 'Heure de retour dépassée', `Vous deviez rentrer de ${o.place} vers ${fmtTime(o.ret)} : prévenez ${o.name || 'votre contact'} que tout va bien.`, o.ret + 10 * 60000).catch(() => { });
        if (gps) startOuting();
      };
      $('#dp-sms', box).onclick = () => { if (!$('#dp-cphone', box).value.trim()) return toast('Indiquez un numéro, ou utilisez « Autre appli »'); go(true); };
      $('#dp-share', box).onclick = () => go(false);
    });
  }
  function departBanner() {
    const el = $('#depart-banner'), o = S.depart;
    if (!o) return famBanner(el);
    const late = Date.now() - o.ret;
    if (el.classList.contains('hidden')) setTimeout(() => map?.invalidateSize(), 50);
    el.classList.remove('hidden'); document.body.classList.add('has-banner'); el.classList.toggle('late', late > 0);
    el.innerHTML = `<span>${late > 0 ? `<b>Retour prévu dépassé de ${fmtDur(late)}</b> : prévenez ${esc(o.name || 'votre contact')}` : `Retour prévu vers <b>${fmtTime(o.ret)}</b> · ${esc(o.place)}`}</span>
      <button class="btn" id="db-back" type="button">Je suis rentré</button>`;
    $('#db-back').onclick = async () => {
      const ok = await sendText(o.phone, `Bien rentré de ${o.place}, tout va bien.`);
      if (!ok && !confirm('Effacer le départ sans envoyer de message ?')) return;
      S.depart = null; await DB.del('kv', 'depart').catch(() => { }); departBanner();
      if (Native.isNative) Native.cancelNotif(2001);
      if (S.current) stopOuting();
    };
    if (!Native.isNative && late > 0 && late < 90000 && 'Notification' in window && Notification.permission === 'granted') {
      const body = `Prévenez ${o.name || 'votre contact'} que vous êtes bien rentré.`;
      navigator.serviceWorker?.ready.then(r => r.showNotification('Heure de retour dépassée', { body, tag: 'depart', icon: 'icons/icon-192.png',
        data: { go: 'v-sorties', notif: { v: 1, kind: 'local', at: Date.now(), title: 'Heure de retour dépassée', body, items: [] } } })).catch(() => { });
    }
  }

  // ------------------------------------------------------------------ sauvegarde
  async function backupData() {
    const out = { app: 'spots-chasse', version: 1, appli: self.APP_VERSION?.n, date: new Date().toISOString() };
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots']) out[s] = await DB.all(s);
    const photos = await DB.all('photos');
    out.photos = await Promise.all(photos.map(p => new Promise(res => { const r = new FileReader(); r.onload = () => res({ id: p.id, data: r.result }); r.readAsDataURL(p.blob); })));
    return JSON.stringify(out);
  }
  const dataSig = () => [S.catches.length, S.outings.length, S.edits.size, S.myspots.length,
    Math.max(0, ...S.catches.map(c => c.date), ...S.outings.map(o => o.end || o.start), ...[...S.edits.values()].map(e => e.last?.date || 0))].join('-');
  async function backupNow() {
    const json = await backupData(), name = `spots-chasse-sauvegarde-${ymd(Date.now())}`;
    if (Native.isNative) {
      try { await Native.shareFile(name + '.json', json, 'Sauvegarde Spots chasse'); }
      catch (e) { toast('Sauvegarde impossible : ' + (e?.message || e)); return false; }
      await kvSet('backup', { at: Date.now(), sig: dataSig() });
      toast('Sauvegarde enregistrée dans Documents/SpotsChasse'); backupBanner('#k-backup'); backupBanner('#o-backup'); renderBackupStatus();
      return true;
    }
    const file = new File([json], name + '.txt', { type: 'text/plain' });
    let done = false;
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Sauvegarde Spots chasse', text: 'Sauvegarde de mes prises, sorties et spots' }); done = true; }
      catch (e) { if (e.name === 'AbortError') return false; }
    }
    if (!done) { download(name + '.json', json); done = true; }
    await kvSet('backup', { at: Date.now(), sig: dataSig() });
    toast('Sauvegarde faite'); backupBanner('#k-backup'); backupBanner('#o-backup'); renderBackupStatus();
    return true;
  }
  async function backupBanner(sel) {
    const el = $(sel); if (!el) return;
    const b = await kvGet('backup', null), sig = dataSig();
    const hasData = S.catches.length + S.outings.length + S.edits.size + S.myspots.length > 0;
    const auto = Native.isNative ? await kvGet('autoBackup', null) : null;
    const old = !(auto && auto.sig === sig) && (!b || (b.sig !== sig && Date.now() - b.at > 7 * 24 * H));
    if (!hasData || !old) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="warnbox row between"><span>${b ? `Dernière sauvegarde il y a ${Math.round((Date.now() - b.at) / (24 * H))} jours.` : 'Vos données ne sont pas encore sauvegardées.'}</span>
      <button class="btn" type="button">Sauvegarder</button></div>`;
    $('button', el).onclick = backupNow;
  }
  async function renderBackupStatus() {
    const el = $('#s-backup-status'); if (!el) return;
    const b = await kvGet('backup', null);
    let prot = 'inconnu';
    try { prot = (await navigator.storage?.persisted?.()) ? 'oui' : 'non (Chrome peut l\'effacer si le téléphone manque de place)'; } catch { }
    const auto = Native.isNative ? await kvGet('autoBackup', null) : null;
    el.innerHTML = Native.isNative
      ? `Sauvegarde automatique : <b>${auto ? fmtDT(auto.at) : 'pas encore'}</b> (Documents/SpotsChasse, fichier sauvegarde-auto.json et une copie datée par jour)<br>Dernière sauvegarde envoyée : ${b ? fmtDT(b.at) : 'jamais'}`
      : `Dernière sauvegarde : <b>${b ? fmtDT(b.at) : 'jamais'}</b><br>Stockage protégé contre le nettoyage automatique : ${prot}`;
  }

  // ------------------------------------------------------------------ week-end
  function weekendCompute() {
    const lvl = S.settings.level, type = S.settings.alert?.type || 'fav';
    const favs = S.spots.map(f => f.properties).filter(p => S.favs.has(p.id));
    const cands = type === 'fav' && favs.length ? favs
      : S.spots.map(f => f.properties).filter(p => (type === 'fav' || p.type === type) && LV_ORDER.indexOf(p.level) <= LV_ORDER.indexOf(lvl));
    return { sum: Core.weekendSummary(cands, lvl, CTX), favs: type === 'fav' && favs.length > 0 };
  }
  function renderWeekend() {
    const el = $('#c-weekend'); if (!el) return;
    const wd = new Date(midnight(ymd(Date.now())) + 12 * H).getUTCDay();
    if (![4, 5, 6, 0].includes(wd) || !Wx.data) { el.classList.add('hidden'); return; }
    const { sum, favs } = weekendCompute();
    el.classList.remove('hidden');
    el.innerHTML = `<b>Ce week-end${favs ? ' sur vos favoris' : ''}</b><br>${sum.length ? sum.map(d => `<div class="small"><b>${esc(fmtDay(midnight(d.day) + 12 * H))}</b> : ${d.top.map(r => `<a href="#" data-id="${esc(r.p.id)}">${esc(r.p.name)}</a> ${fmtTime(r.best.t)} (${Math.round(r.best.score)})`).join(' · ')}</div>`).join('') : `<span class="small">Rien de favorable ${favs ? 'sur vos favoris ' : ''}pour votre niveau (${esc(LEVEL[S.settings.level])}) d'ici dimanche soir.</span>`}`;
    el.onclick = e => { const a = e.target.closest('a[data-id]'); if (!a) return; e.preventDefault(); goSpot(a.dataset.id); };
  }
  function goSpot(id) {
    const f = S.byId.get(id); if (!f) return;
    showView('v-carte');
    if (!S.settings.overlays.includes('spots')) { S.settings.overlays.push('spots'); applyLayers(); }
    S.filters.species = null; S.filters.types.add(f.properties.type); S.filters.levels.add(f.properties.level); S.filters.favs = false; buildFilters(); refreshSpots();
    map.fitBounds(L.geoJSON(f).getBounds(), { maxZoom: 16, paddingTopLeft: [40, 170], paddingBottomRight: [40, 40] });
    openSpot(id);
  }
  function runnerSync() { // envoie à la tâche de fond Android les réglages, les favoris et les visibilités récentes ; renvoie null ou un message d'erreur
    if (!Native.isNative) return Promise.resolve(null);
    try {
      const since = Date.now() - 4 * 24 * H, obs = [];
      for (const [id, e] of S.edits) {
        const h = (e.history || []).filter(o => o.visi != null && o.date >= since).map(o => ({ date: o.date, visi: o.visi }));
        if (h.length) obs.push({ id, history: h });
      }
      return Native.runnerConfig({ on: !!S.settings.alert?.on, green: !!S.settings.green?.on, type: S.settings.alert?.type || 'fav', level: S.settings.level, favs: [...S.favs], obs, k: Sat.k, kN: Sat.kN })
        .then(() => null, e => { console.warn('tâche de fond', e); return e?.message || String(e); });
    } catch (e) { console.warn('tâche de fond', e); return Promise.resolve(e?.message || String(e)); }
  }
  // fenêtre « notification » : contenu complet d'une alerte touchée (titre, texte, puis chaque créneau, cliquable)
  function showNotif(d) {
    if (!d || !(d.title || d.body)) return;
    if (d.kind === 'pied') return piedNotif(d);
    const items = (d.items || []).filter(x => x && x.id && x.t);
    const li = items.map(x => {
      const past = x.t < Date.now() - H, name = S.byId.get(x.id)?.properties.name || x.name || x.id;
      return `<li${past ? ' class="past"' : ''}><div class="grow"><b>${esc(Core.dayLabel(x.t))} à ${fmtTime(x.t)}</b> · <a href="#" data-spot="${esc(x.id)}" data-t="${x.t}">${esc(name)}</a>
        <div class="small muted">${x.score != null ? `${x.score}/100` : ''}${x.vis != null ? ` · visibilité ${Core.visTxt(x.vis)}` : ''}${past ? ' · créneau passé' : ''}</div></div></li>`;
    }).join('');
    openModal(`<h2>${esc(d.title || 'Notification')}</h2>
      ${d.at ? `<p class="small muted">Notification du ${esc(Core.dayLabel(d.at))} à ${fmtTime(d.at)}</p>` : ''}
      ${d.body ? `<p class="notif-body">${esc(d.body)}</p>` : ''}
      ${li ? `<h3>Détail</h3><ul class="list notif-items">${li}</ul><p class="small muted">Touchez un spot pour l'ouvrir à l'heure du créneau.</p>` : ''}
      <div class="actions">${d.kind === 'weekend' || d.kind === 'green' ? '<button class="btn" data-act="conseil" type="button">Ouvrir le Conseil</button>' : ''}<button class="btn primary" data-close type="button">Fermer</button></div>`, box => {
      box.addEventListener('click', e => {
        const a = e.target.closest('[data-spot]');
        if (a) { e.preventDefault(); closeModal(); showView('v-carte'); setMapTime(+a.dataset.t, { keep: true }); openSpot(a.dataset.spot); return; }
        if (e.target.closest('[data-act=conseil]')) { closeModal(); showView('v-conseil'); }
      });
    });
  }
  async function testAlert(what) { // calcule tout de suite dans l'app, puis vérifie la tâche de fond qui envoie la vraie notification
    const green = what === 'green', st = $(green ? '#s-green-status' : '#s-alert-status');
    toast('Calcul en cours…');
    try { await Wx.load(); } catch { }
    let n;
    try { n = green ? Core.notifGreen(greenCompute()) : Core.notifWeekend(weekendCompute().sum); }
    catch (e) { toast('Calcul impossible : ' + (e?.message || e), 6000); return; }
    toast(`${n.title} · ${n.body}`, 9000);
    if (!Native.isNative) {
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          const list = green ? greenCompute() : weekendCompute().sum.reduce((a, x) => a.concat(x.top), []);
          const r = await navigator.serviceWorker?.ready;
          await r?.showNotification(n.title, { body: n.body, icon: 'icons/icon-192.png', tag: what, data: { go: 'v-conseil', notif: Core.notifData(green ? 'green' : 'weekend', n, list) } });
        } catch { }
      }
      return;
    }
    if (!(await Native.notifPermission().catch(() => false))) { st.textContent = 'Notifications refusées : autorisez-les dans les réglages Android (Applications › Spots chasse › Notifications).'; return; }
    st.textContent = 'Vérification de la tâche de fond (celle qui envoie les alertes quand l\'app est fermée)…';
    const t0 = Date.now(), err = await runnerSync();
    if (err) { st.textContent = 'Tâche de fond injoignable : ' + err; return; }
    try {
      await Native.runnerTest(green ? 'green' : 'weekend');
      st.textContent = `Tâche de fond : OK, notification envoyée (calcul en ${Math.max(1, Math.round((Date.now() - t0) / 1000))} s).`;
    } catch (e) { st.textContent = 'Tâche de fond : ' + (e?.message || e); }
  }
  async function greenToggle(on) {
    S.settings.green = { on };
    await kvSet('settings', S.settings);
    const st = $('#s-green-status');
    const who = S.favs.size ? `vos ${S.favs.size} favori${S.favs.size > 1 ? 's' : ''}` : 'les spots choisis pour l\'alerte du week-end (vous n\'avez pas encore de favori)';
    if (Native.isNative) {
      if (on && !(await Native.notifPermission().catch(() => false))) { st.textContent = 'Notifications refusées : autorisez-les dans les réglages Android de Spots chasse.'; return; }
      const err = await runnerSync();
      st.textContent = err ? 'Tâche de fond injoignable : ' + err : on ? `Alerte activée sur ${who} : vérification en arrière-plan toutes les 6 h environ, une notification par spot et par jour.` : 'Alerte désactivée.';
      return;
    }
    if (!on) { if (!S.settings.alert?.on) { try { const r = await navigator.serviceWorker?.ready; await r?.periodicSync?.unregister('weekend'); } catch { } } st.textContent = 'Alerte désactivée.'; return; }
    if (!('Notification' in window) || (await Notification.requestPermission()) !== 'granted') { st.textContent = 'Notifications refusées ou indisponibles dans ce navigateur.'; return; }
    try {
      const r = await navigator.serviceWorker.ready;
      if (!r.periodicSync) throw new Error('periodicSync');
      await r.periodicSync.register('weekend', { minInterval: 12 * H });
      st.textContent = `Alerte activée sur ${who}.`;
    } catch { st.textContent = 'Ce navigateur ne permet pas les réveils en arrière-plan : le bandeau des 7 jours, en haut du Conseil, donne la même information.'; }
  }
  async function alertToggle(on) {
    S.settings.alert = { ...(S.settings.alert || {}), on, type: $('#s-alert-type').value };
    await kvSet('settings', S.settings);
    const st = $('#s-alert-status');
    if (Native.isNative) {
      if (on && !(await Native.notifPermission().catch(() => false))) { st.textContent = 'Notifications refusées : autorisez-les dans les réglages Android de Spots chasse.'; return; }
      const err = await runnerSync();
      st.textContent = err ? 'Tâche de fond injoignable : ' + err : on ? 'Alerte activée : l\'app vérifie en arrière-plan toutes les 6 h environ (Android choisit le moment exact) et vous prévient entre jeudi 17h et samedi matin. Si rien n\'arrive, mettez la batterie de Spots chasse sur « Non restreinte ».' : 'Alerte désactivée.';
      return;
    }
    if (!on) { if (!S.settings.green?.on) { try { const r = await navigator.serviceWorker?.ready; await r?.periodicSync?.unregister('weekend'); } catch { } } st.textContent = 'Alerte désactivée.'; return; }
    if (!('Notification' in window)) { st.textContent = 'Ce navigateur ne gère pas les notifications.'; return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { st.textContent = 'Notifications refusées : autorisez-les dans les réglages de Chrome pour ce site.'; return; }
    try {
      const r = await navigator.serviceWorker.ready;
      if (!r.periodicSync) throw new Error('periodicSync');
      await r.periodicSync.register('weekend', { minInterval: 12 * H });
      st.textContent = 'Alerte activée : Android réveille l\'app en arrière-plan quelques fois par jour ; la notification part entre jeudi 17h et samedi matin. Le résumé est aussi en haut du Conseil.';
    } catch {
      st.textContent = 'Ce téléphone ne permet pas les réveils en arrière-plan pour cette app (il faut l\'installer depuis Chrome). Le résumé du week-end s\'affiche en haut du Conseil du jeudi au dimanche.';
    }
  }

  // ------------------------------------------------------------------ profondeur au doigt
  const Depth = {
    idx: null, cache: new Map(),
    init() { return this.ready = (async () => { try { this.idx = await fetch('data/depth/index.json').then(r => r.json()); this.have = new Set(this.idx.tiles); } catch { this.idx = null; } })(); },
    tileOf(lat, lon) { const I = this.idx; return [Math.floor((lon - I.lon0) / (I.n * I.dlon)), Math.floor((I.lat1 - lat) / (I.n * I.dlat))]; },
    tile(i, j) {
      const k = i + '_' + j;
      if (!this.cache.has(k)) {
        this.cache.set(k, !this.have.has(k) ? Promise.resolve(null) : (async () => {
          const r = await fetch(`data/depth/${k}.png`); if (!r.ok) throw new Error(r.status);
          const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
          const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
          const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
          return g.getImageData(0, 0, c.width, c.height).data;
        })().catch(() => { this.cache.delete(k); return null; }));
      }
      return this.cache.get(k);
    },
    async at(lat, lon) {
      if (!this.idx && this.ready) await this.ready;
      if (!this.idx) return null;
      const I = this.idx, [i, j] = this.tileOf(lat, lon);
      const d = await this.tile(i, j); if (!d) return null;
      const x = Math.floor((lon - I.lon0) / I.dlon) - i * I.n, y = Math.floor((I.lat1 - lat) / I.dlat) - j * I.n;
      if (x < 0 || y < 0 || x >= I.n || y >= I.n) return null;
      const o = (y * I.n + x) * 4, b = d[o + 2]; if (!b) return null;
      return { sond: (d[o] * 256 + d[o + 1]) / 100 - 10, src: b === 1 ? 'laser' : 'levé', year: b === 1 ? null : 1800 + b };
    },
    port(lat, lon) {
      let best = 'cherbourg', bd = 1e12;
      for (const s of this.idx?.sites || []) { const d = haversine([lat, lon], [s.lat, s.lon]); if (d < bd) { bd = d; best = s.port; } }
      return best;
    },
  };
  const depthWord = v => v >= 0.05 ? `${fr1(v)} m` : `à sec (${fr1(-v)} m au-dessus de l'eau)`;
  async function depthPopup(ll) {
    const pop = L.popup({ maxWidth: 290, className: 'depth-pop' }).setLatLng(ll).setContent('<span class="small">Profondeur…</span>').openOn(map);
    const d = await Depth.at(ll.lat, ll.lng);
    const wire = () => {
      const el = pop.getElement(); if (!el) return;
      el.onclick = ev => {
        const b = ev.target.closest('[data-pop]'); if (!b) return;
        map.closePopup(pop);
        if (b.dataset.pop === 'route') Route.start(ll);
        if (b.dataset.pop === 'spot') newSpotDialog(ll);
        if (b.dataset.pop === 'depart') departDialog({ name: `Point ${ll.lat.toFixed(4)}, ${ll.lng.toFixed(4)}`, lat: ll.lat, lon: ll.lng });
      };
    };
    if (!d) { pop.setContent(`<b>Pas de profondeur connue ici</b><br><span class="small">Terre, ou hors de la zone couverte.</span><div class="actions"><button class="btn" data-pop="spot" type="button">Nouveau spot ici</button></div>`); wire(); return; }
    const port = Depth.port(ll.lat, ll.lng), now = mapT(), th = Tides.height(port, now);
    const ex = Tides.extremes(port, now, now + 13 * H), lw = ex.find(e => e.type === 'BM'), hw = ex.find(e => e.type === 'PM');
    pop.setContent(`<b>${S.mapTime == null ? `Maintenant (${fmtTime(now)})` : `À l'heure affichée (${esc(whenTxt(now))})`} : ${depthWord(d.sond + th)}</b>
      ${lw ? `<br>Basse mer ${fmtTime(lw.t)} : ${depthWord(d.sond + lw.h)}` : ''}${hw ? `<br>Pleine mer ${fmtTime(hw.t)} : ${depthWord(d.sond + hw.h)}` : ''}
      <br><span class="small muted">${d.sond >= 0 ? `Sonde ${fr1(d.sond)} m sous le zéro` : `Découvre de ${fr1(-d.sond)} m`} · ${d.src === 'laser' ? 'relevé laser 2016-2018' : `levé Shom de ${d.year}, moins précis`} · marée ${esc(Tides.ports[port]?.name || port)}</span>
      <div class="actions"><button class="btn" data-pop="route" type="button">Tracer un trajet d'ici</button><button class="btn" data-pop="spot" type="button">Nouveau spot</button></div>`);
    wire();
  }
  const Route = {
    active: false, pts: [], line: null, marks: null, when: 'now', token: 0,
    start(ll) {
      this.stop();
      this.active = true; this.pts = []; this.when = 'now';
      this.marks = L.layerGroup().addTo(map);
      this.line = L.polyline([], { color: '#0b7285', weight: 4, dashArray: '8 6' }).addTo(map);
      closeSheet(); $('#v-carte').classList.add('route-open'); $('#route-panel').classList.remove('hidden');
      $('#rt-when').value = 'now';
      if (ll) this.add(ll); else this.update();
    },
    add(ll) {
      this.pts.push([ll.lat, ll.lng]); this.line.setLatLngs(this.pts);
      L.circleMarker(ll, { radius: 5, color: '#0b7285', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(this.marks);
      this.update();
    },
    undo() { if (!this.pts.length) return; this.pts.pop(); this.line.setLatLngs(this.pts); const ls = this.marks.getLayers(); this.marks.removeLayer(ls[ls.length - 1]); this.update(); },
    stop() {
      this.active = false; this.line?.remove(); this.marks?.remove(); this.line = this.marks = null; this.pts = [];
      $('#route-panel')?.classList.add('hidden'); $('#v-carte')?.classList.remove('route-open');
    },
    tideTime() {
      const p0 = this.pts[0] || [0, 0], port = Depth.port(p0[0], p0[1]), now = mapT();
      if (this.when === 'now') return { t: now, port, label: S.mapTime == null ? `Maintenant (${fmtTime(now)})` : `À l'heure affichée (${whenTxt(now)})` };
      const e = Tides.extremes(port, now, now + 13 * H).find(x => x.type === (this.when === 'bm' ? 'BM' : 'PM'));
      return e ? { t: e.t, port, label: `À la ${this.when === 'bm' ? 'basse mer' : 'pleine mer'} de ${fmtTime(e.t)}` } : { t: now, port, label: 'Maintenant' };
    },
    async update() {
      const tok = ++this.token, info = $('#rt-info');
      if (this.pts.length < 2) { info.textContent = 'Touchez la carte pour ajouter les points du trajet (départ depuis la plage).'; this.draw([], 0); return; }
      let dist = 0; const samples = [];
      for (let k = 1; k < this.pts.length; k++) {
        const a = this.pts[k - 1], b = this.pts[k], L_ = haversine(a, b), n = Math.max(1, Math.ceil(L_ / 10));
        for (let i = (k === 1 ? 0 : 1); i <= n; i++) samples.push({ d: dist + L_ * i / n, lat: a[0] + (b[0] - a[0]) * i / n, lon: a[1] + (b[1] - a[1]) * i / n });
        dist += L_;
      }
      const tt = this.tideTime(), th = Tides.height(tt.port, tt.t) ?? 0;
      for (const s of samples) { const d = await Depth.at(s.lat, s.lon); s.v = d ? d.sond + th : null; }
      if (tok !== this.token) return;
      const vals = samples.filter(s => s.v != null).map(s => s.v);
      const dry = samples.filter(s => s.v != null && s.v < 0.05).length * 10;
      const min = Math.round(dist / 25);
      info.innerHTML = `<b>${dist >= 1000 ? fr1(dist / 1000) + ' km' : Math.round(dist) + ' m'}</b> · ≈ ${min < 2 ? '1 min' : min + ' min'} de palmes (1,5 km/h)${vals.length ? ` · profondeur ${fr1(Math.max(0, Math.min(...vals)))} à ${fr1(Math.max(...vals))} m` : ''}${dry ? ` · <span class="bad">≈ ${dry} m à sec</span>` : ''}<br><span class="small muted">${esc(tt.label)}, marée ${esc(Tides.ports[tt.port]?.name || tt.port)}</span>`;
      this.draw(samples, dist);
    },
    draw(samples, dist) {
      const cv = $('#rt-canvas'), dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 320, Hh = 120;
      cv.width = W * dpr; cv.height = Hh * dpr;
      const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, Hh);
      const vals = samples.filter(s => s.v != null);
      if (vals.length < 2) return;
      const lo = Math.min(-0.5, ...vals.map(s => s.v)), hi = Math.max(2, ...vals.map(s => s.v));
      const X = d => 30 + d / dist * (W - 38), Y = v => 8 + (v - lo) / (hi - lo) * (Hh - 28);
      g.font = '11px system-ui'; g.fillStyle = '#5b6b76'; g.strokeStyle = '#d9e2e8';
      const st = hi > 20 ? 10 : hi > 8 ? 4 : 2;
      for (let v = 0; v <= hi; v += st) { g.beginPath(); g.moveTo(30, Y(v)); g.lineTo(W - 8, Y(v)); g.stroke(); g.fillText(v + ' m', 0, Y(v) + 4); }
      g.fillText(dist >= 1000 ? fr1(dist / 1000) + ' km' : Math.round(dist) + ' m', W - 44, Hh - 4);
      g.fillStyle = 'rgba(25,113,194,.18)';
      g.fillRect(30, Y(0), W - 38, Y(hi) - Y(0));
      g.beginPath(); g.moveTo(X(vals[0].d), Y(hi));
      for (const s of vals) g.lineTo(X(s.d), Y(s.v));
      g.lineTo(X(vals[vals.length - 1].d), Y(hi)); g.closePath(); g.fillStyle = '#c8b28a'; g.fill();
      g.beginPath(); vals.forEach((s, i) => i ? g.lineTo(X(s.d), Y(s.v)) : g.moveTo(X(s.d), Y(s.v))); g.strokeStyle = '#7a5a3a'; g.lineWidth = 2; g.stroke();
      g.strokeStyle = '#1971c2'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(30, Y(0)); g.lineTo(W - 8, Y(0)); g.stroke();
    },
  };

  // ------------------------------------------------------------------ hors ligne
  const IGN_URL = (z, x, y) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`;
  function tileRange(lat, lon, r, z) {
    const dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180)), n = 2 ** z;
    const tx = lo => Math.floor((lo + 180) / 360 * n);
    const ty = la => { const t = la * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(t) + 1 / Math.cos(t)) / Math.PI) / 2 * n); };
    const out = [];
    for (let x = tx(lon - dLon); x <= tx(lon + dLon); x++) for (let y = ty(lat + dLat); y <= ty(lat - dLat); y++) out.push([z, x, y]);
    return out;
  }
  async function prepareOffline(o) {
    if (!navigator.onLine) return toast('Pas de réseau : préparez la zone avant de partir');
    const tiles = [...[12, 13, 14, 15, 16].flatMap(z => tileRange(o.lat, o.lon, 2500, z)), ...tileRange(o.lat, o.lon, 1000, 17)];
    const urls = tiles.map(([z, x, y]) => IGN_URL(z, x, y));
    const dt = new Set();
    if (Depth.idx) for (let la = o.lat - 0.03; la <= o.lat + 0.03; la += 0.01) for (let lo = o.lon - 0.045; lo <= o.lon + 0.045; lo += 0.015) { const [i, j] = Depth.tileOf(la, lo); if (Depth.have.has(i + '_' + j)) dt.add(`data/depth/${i}_${j}.png`); }
    let done = 0, fail = 0, stop = false;
    const total = urls.length + dt.size + 2;
    openModal(`<h2>Préparer hors ligne</h2><p>${esc(o.label)} : photo aérienne sur 2,5 km autour, profondeurs, météo${o.spot ? ', accès' : ''}.</p>
      <div class="progress"><span id="of-bar"></span></div><p id="of-txt" class="small">0 / ${total}</p>
      <div class="actions"><button class="btn" id="of-stop" type="button">Arrêter</button></div>`, box => { $('#of-stop', box).onclick = () => { stop = true; closeModal(); }; });
    const prog = () => { const b = $('#of-bar'), t = $('#of-txt'); if (b) b.style.width = `${Math.round(100 * done / total)}%`; if (t) t.textContent = `${done} / ${total}${fail ? ` (${fail} échecs)` : ''}`; };
    const cache = await caches.open('offline-v1');
    const queue = [...urls];
    const worker = async () => {
      while (queue.length && !stop) {
        const u = queue.shift();
        try {
          if (!(await cache.match(u))) {
            let r; try { r = await fetch(u, { mode: 'cors' }); } catch { r = await fetch(u, { mode: 'no-cors' }); }
            if (r.ok || r.type === 'opaque') await cache.put(u, r); else fail++;
          }
        } catch { fail++; }
        done++; prog();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    for (const u of dt) { if (stop) break; try { await Depth.tile(...u.match(/(\d+)_(\d+)/).slice(1).map(Number)); await fetch(u); } catch { fail++; } done++; prog(); }
    if (!stop) { try { await Wx.load(true); } catch { fail++; } done++; prog(); }
    if (!stop && o.spot) { try { await Access.get(o.spot); } catch { fail++; } }
    done = total; prog();
    if (stop) return;
    const list = (await kvGet('offline', [])).filter(z => z.label !== o.label);
    list.push({ label: o.label, lat: o.lat, lon: o.lon, at: Date.now(), n: urls.length });
    await kvSet('offline', list.slice(-12));
    closeModal(); toast(fail ? `Zone prête (${fail} éléments manquants)` : 'Zone prête pour une sortie sans réseau', 4000);
    renderOfflineList();
  }
  async function renderOfflineList() {
    const el = $('#s-offline'); if (!el) return;
    const list = await kvGet('offline', []);
    el.innerHTML = list.length ? list.map(z => `${esc(z.label)} <span class="muted">(${fmtDate(z.at)}, ${z.n} images)</span>`).join('<br>') : '<span class="muted">Aucune zone préparée.</span>';
  }

  // ------------------------------------------------------------------ accès depuis la terre (OpenStreetMap)
  async function overpass(q) { // réponse JSON, ou null si aucun serveur ne répond
    for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
      try {
        const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (r.ok) return await r.json();
      } catch { }
    }
    return null;
  }
  const Access = {
    async get(p, force) {
      const key = 'acc:' + p.id, c = await kvGet(key, null);
      if (c && !force && Date.now() - c.at < 60 * 24 * H) return c.v;
      const A = `(around:2500,${p.lat.toFixed(5)},${p.lon.toFixed(5)})`;
      const q = `[out:json][timeout:25];(nwr["amenity"~"^(parking|toilets|shower|drinking_water)$"]${A};nwr["leisure"="slipway"]${A};);out center tags;(way["natural"="beach"]${A};relation["natural"="beach"]${A};);out geom tags;`;
      const js = await overpass(q);
      if (!js) { if (c) return c.v; throw new Error('OpenStreetMap indisponible'); }
      const v = this.analyse(p, js.elements || []);
      await kvSet(key, { at: Date.now(), v });
      return v;
    },
    analyse(p, els) {
      const here = [p.lat, p.lon];
      const pt = e => e.center ? [e.center.lat, e.center.lon] : e.lat != null ? [e.lat, e.lon] : null;
      const closest = e => {
        let best = null, bd = 1e12;
        const geoms = e.geometry ? [e.geometry] : (e.members || []).map(m => m.geometry).filter(Boolean);
        for (const g of geoms) for (const q of g) { if (q?.lat == null) continue; const d = haversine(here, [q.lat, q.lon]); if (d < bd) { bd = d; best = [q.lat, q.lon]; } }
        return best;
      };
      const entries = [];
      for (const e of els) {
        const t = e.tags || {};
        if (t.natural === 'beach') { const q = closest(e); if (q) entries.push({ kind: 'plage', name: t.name || '', pos: q }); }
        if (t.leisure === 'slipway') { const q = pt(e) || closest(e); if (q) entries.push({ kind: 'cale', name: t.name || '', pos: q }); }
      }
      for (const en of entries) en.d = Math.round(haversine(here, en.pos));
      entries.sort((a, b) => a.d - b.d);
      const entry = entries[0] || null, ref = entry ? entry.pos : here;
      const amen = els.filter(e => e.tags?.amenity).map(e => ({ kind: e.tags.amenity, name: e.tags.name || '', fee: e.tags.fee || '', pos: pt(e) })).filter(a => a.pos);
      for (const a of amen) a.d = Math.round(haversine(ref, a.pos));
      const nearest = (k, max) => amen.filter(a => a.kind === k && a.d <= max).sort((a, b) => a.d - b.d)[0] || null;
      return { entry, parking: nearest('parking', 2500), toilets: nearest('toilets', 800), shower: nearest('shower', 800), water: nearest('drinking_water', 800) };
    },
  };
  const swimTime = m => { const t = Math.round(m / 25); return t < 2 ? 'quelques minutes' : `≈ ${t} min de palmes`; };
  async function fillAccess(p) {
    const el = $('#acc-card'); if (!el) return;
    const id = p.id;
    let v;
    try { v = await Access.get(p); } catch { if ($('#acc-card') === el) el.innerHTML = `<b>Accès depuis la terre</b> : <span class="small">non disponible sans réseau (pas encore consulté). Le bord est à ≈ ${p.shore_m} m.</span>`; return; }
    if ($('#acc-card') !== el || $('#sheet').classList.contains('hidden')) return;
    const nm = (x, def) => x.name ? `« ${esc(x.name)} »` : def;
    const entryName = e => !e.name ? e.kind : e.name.toLowerCase().startsWith(e.kind) ? esc(e.name) : `${e.kind} « ${esc(e.name)} »`;
    const lines = [];
    if (v.entry) lines.push(`Mise à l'eau : ${entryName(v.entry)} à ${v.entry.d} m du spot (${swimTime(v.entry.d)})`);
    else lines.push(`Pas de plage ni de cale répertoriée à moins de 2,5 km : accès par les rochers, à repérer sur place (bord à ≈ ${p.shore_m} m).`);
    if (v.parking) lines.push(`Parking ${nm(v.parking, '')} à ${v.parking.d} m ${v.entry ? 'de la mise à l\'eau' : 'du spot'}${v.parking.fee === 'yes' ? ' (payant)' : v.parking.fee === 'no' ? ' (gratuit)' : ''}`);
    const amen = [v.toilets && `toilettes ${v.toilets.d} m`, v.shower && `douche ${v.shower.d} m`, v.water && `point d'eau ${v.water.d} m`].filter(Boolean);
    if (amen.length) lines.push('Sur place : ' + amen.join(' · '));
    el.innerHTML = `<b>Accès depuis la terre</b><br>${lines.map(l => `<span class="small">${l}</span>`).join('<br>')}
      <div class="small muted">D'après OpenStreetMap : vérifiez l'accès sur place.</div>`;
    const itin = $('#itin');
    const dest = v.parking ? v.parking.pos : v.entry ? v.entry.pos : null;
    if (itin && dest) { itin.href = `https://www.google.com/maps/dir/?api=1&destination=${dest[0]},${dest[1]}`; itin.textContent = v.parking ? 'Itinéraire (parking)' : 'Itinéraire (plage)'; }
    accessLayer.clearLayers();
    if (S.byId.get(id) && !$('#sheet').classList.contains('hidden')) {
      if (v.entry) {
        L.polyline([v.entry.pos, [p.lat, p.lon]], { color: '#0b7285', weight: 3, dashArray: '4 6' }).addTo(accessLayer);
        L.marker(v.entry.pos, { icon: L.divIcon({ className: '', html: '<div class="acc-ico">⚑</div>', iconSize: [26, 26] }) }).bindPopup(`Mise à l'eau : ${v.entry.kind} ${esc(v.entry.name)}`).addTo(accessLayer);
      }
      if (v.parking) L.marker(v.parking.pos, { icon: L.divIcon({ className: '', html: '<div class="acc-ico p">P</div>', iconSize: [26, 26] }) }).bindPopup(`Parking ${esc(v.parking.name)}`).addTo(accessLayer);
    }
  }

  // ------------------------------------------------------------------ prises : position, conditions, analyse
  const SP_TYPE = { sj: 'sj', homard: 'homard', tourteau: 'homard', araignee: 'homard', etrille: 'homard' };
  const typeOfSpecies = sp => SP_TYPE[sp] || 'poisson';
  function indexCatches() { // jours de prises par spot, pour le Conseil
    const days = new Map();
    for (const c of S.catches) {
      let id = c.spot;
      if (!id && c.lat != null) id = nearestSpotId(c.lat, c.lon);
      if (!id) continue;
      const sp = S.byId.get(id)?.properties; if (sp && sp.type !== typeOfSpecies(c.species)) continue;
      if (!days.has(id)) days.set(id, new Set());
      days.get(id).add(ymd(c.date));
    }
    S.catchIdx = new Map([...days].map(([k, v]) => [k, v.size]));
  }
  function catchBonus(p) { const n = S.catchIdx.get(p.id); return n ? 0.05 * Math.min(3, n) : 0; }
  function positionAt(t, only) {
    for (const o of only ? [only] : S.outings) {
      const tr = o.track; if (!tr?.length || tr[0][2] == null) continue;
      if (t < tr[0][2] - 10 * 60000 || t > tr[tr.length - 1][2] + 10 * 60000) continue;
      let k = 1; while (k < tr.length && tr[k][2] < t) k++;
      if (k >= tr.length) return { lat: tr[tr.length - 1][0], lon: tr[tr.length - 1][1], outing: o.id };
      const a = tr[k - 1], b = tr[k], f = b[2] > a[2] ? clamp((t - a[2]) / (b[2] - a[2]), 0, 1) : 0;
      return { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, outing: o.id };
    }
    return null;
  }
  function locateCatch(c, allowSpot, outing) {
    const cur = S.current;
    if (cur && c.date >= cur.start && cur.track.length) {   // sortie en cours : point GPS du moment
      const f = S.lastFix, tr = cur.track, last = tr[tr.length - 1];
      const pos = f && f[2] >= last[2] && c.date >= last[2] ? { lat: f[0], lon: f[1] }
        : c.date >= last[2] ? { lat: last[0], lon: last[1] } : positionAt(c.date, cur);
      if (pos) { c.lat = pos.lat; c.lon = pos.lon; c.pos = 'gps'; c.outing = c.outing || cur.id; return true; }
    }
    const pos = (outing && positionAt(c.date, outing)) || positionAt(c.date);
    if (pos) { c.lat = pos.lat; c.lon = pos.lon; c.pos = 'trace'; c.outing = c.outing || pos.outing; return true; }
    if (allowSpot && c.spot) {
      const p = S.byId.get(c.spot)?.properties || S.myspots.find(x => x.id === c.spot);
      if (p) { c.lat = p.lat; c.lon = p.lon; c.pos = 'spot'; return true; }
    }
    return false;
  }
  async function placeCatches(o) { // après une sortie GPS ou un import GPX : place les prises de la période sur la trace
    if (!o.track?.length || o.track[0][2] == null) return 0;
    let n = 0;
    for (const c of S.catches) {
      if (c.date < o.start - 10 * 60000 || c.date > o.end + 10 * 60000 || c.pos === 'trace') continue;
      if (locateCatch(c, false, o)) { if (!c.spot) c.spot = nearestSpotId(c.lat, c.lon); await setCatchDepth(c); c.cond = conditionsAt(c); await DB.put('catches', c); n++; }
    }
    if (n) { indexCatches(); renderCatches(); }
    return n;
  }
  function conditionsAt(c) {
    const p0 = c.spot ? (S.byId.get(c.spot)?.properties || null) : null;
    const lat = c.lat ?? p0?.lat, lon = c.lon ?? p0?.lon;
    if (lat == null) return null;
    const p = p0 || { id: 'pt', lat, lon, sector: sectorOf(lat, lon), port: Depth.port(lat, lon), vmax: 1, sond_med: 4, bottom: {}, fetch: null };
    const t = c.date, port = p.port || 'cherbourg';
    const ex = Tides.extremes(port, t - 7 * H, t + 7 * H).filter(e => e.type === 'BM');
    const lw = ex.sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    const w = Wx.at_(p.sector || sectorOf(lat, lon), t) || {};
    const cur = Cur.ready ? Cur.at(p, t) : null;
    const vis = Wx.data ? visiAt(p, t) : null;
    return { coef: Tides.coefAt(t), lw: lw ? Math.round((t - lw.t) / 60000) : null, ws: w.ws ?? null, wd: w.wd ?? null, hs: w.hs ?? null, cur: cur ? Math.round(cur.kn * 10) / 10 : null, vis: vis ? Math.round(vis.idx) : null };
  }
  const SP_COLOR = { sj: '#e0a100', homard: '#d9480f', poisson: '#1971c2' };
  function renderCatches() {
    if (!catchesLayer) return;
    catchesLayer.clearLayers();
    for (const c of S.catches) {
      if (c.lat == null) continue;
      const m = L.circleMarker([c.lat, c.lon], { radius: 6, color: '#fff', weight: 2, fillColor: SP_COLOR[typeOfSpecies(c.species)], fillOpacity: 0.95 });
      m.bindPopup(`<b>${esc(ruleOf(c.species).nom)}</b> × ${c.count || 1}${c.size ? ` · ${fr1(c.size)} cm` : ''}<br><span class="small">${fmtDT(c.date)}${c.pos === 'spot' ? ' · position du spot' : ''}${catchDepthTxt(c) ? '<br>' + catchDepthTxt(c) + ' à cette heure' : ''}</span><div class="pop-photo" data-photo="${esc(c.photo || '')}"></div>`);
      m.on('popupopen', ev => { const d = ev.popup.getElement()?.querySelector('[data-photo]'); if (d?.dataset.photo) photoURL(d.dataset.photo).then(u => { if (u) d.innerHTML = `<img src="${u}" alt="" style="max-width:220px;border-radius:8px;margin-top:6px">`; }); });
      if (c.outing && (c.outing === S.current?.id || c.outing === S.focusOuting))
        m.bindTooltip(`${c.count || 1} ${esc(shortName(c.species))}${c.fond >= 0.3 ? ` · ${fr1(c.fond)} m` : ''}`, { permanent: true, direction: 'right', offset: [6, 0], className: 'catch-lab' });
      m.addTo(catchesLayer);
    }
  }
  function renderAnalyse() {
    const el = $('#k-analyse'); if (!el) return;
    if (!S.catches.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const tot = {}; for (const c of S.catches) tot[c.species] = (tot[c.species] || 0) + (c.count || 1);
    const bySpot = {}; for (const c of S.catches) { const id = c.spot || (c.lat != null ? nearestSpotId(c.lat, c.lon) : null); if (id) bySpot[id] = (bySpot[id] || 0) + (c.count || 1); }
    const topSpots = Object.entries(bySpot).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const withC = S.catches.filter(c => c.cond);
    const bins = (f, defs) => defs.map(([label, test]) => [label, withC.filter(c => test(f(c))).reduce((a, c) => a + (c.count || 1), 0)]);
    const groups = [
      ['Coefficient', bins(c => c.cond.coef, [['< 60', v => v != null && v < 60], ['60–80', v => v >= 60 && v <= 80], ['> 80', v => v > 80]])],
      ['Marée', bins(c => c.cond.lw, [['BM ± 1 h', v => v != null && Math.abs(v) <= 60], ['BM ± 1 à 3 h', v => v != null && Math.abs(v) > 60 && Math.abs(v) <= 180], ['vers la PM', v => v != null && Math.abs(v) > 180]])],
      ['Vent', bins(c => c.cond.ws, [['< 15 km/h', v => v != null && v < 15], ['15–25', v => v >= 15 && v <= 25], ['> 25', v => v > 25]])],
      ['Visibilité', bins(c => c.cond.vis, [['bonne', v => v != null && v >= 70], ['moyenne', v => v >= 48 && v < 70], ['médiocre ou mauvaise', v => v != null && v < 48]])],
    ];
    const bar = n => `<span class="minibar" style="width:${Math.min(100, n * 12)}px"></span>`;
    const best = groups.map(([g, b]) => { const m = b.reduce((x, y) => y[1] > x[1] ? y : x, ['', 0]); return m[1] ? `${g.toLowerCase()} ${m[0]}` : null; }).filter(Boolean);
    el.innerHTML = `<b>Statistiques</b>
      <div class="small">${Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(ruleOf(k).nom)} : <b>${n}</b>`).join(' · ')}</div>
      ${topSpots.length ? `<div class="small" style="margin-top:6px">Meilleurs spots : ${topSpots.map(([id, n]) => `${esc(spotName(id))} (${n})`).join(', ')}</div>` : ''}
      ${withC.length >= 5 ? `<div style="margin-top:8px"><b class="small">Vos conditions de réussite</b>${groups.map(([g, b]) => `<div class="small">${g} : ${b.map(([l, n]) => `${l} ${bar(n)} ${n}`).join(' · ')}</div>`).join('')}
        <div class="small" style="margin-top:4px">Vous prenez le plus avec : ${best.join(', ')}.</div></div>`
      : `<div class="small muted" style="margin-top:6px">Les conditions (coefficient, marée, vent, visibilité) sont notées à chaque prise ; l'analyse apparaît à partir de 5 prises.</div>`}`;
  }

  // ------------------------------------------------------------------ branchements
  async function initExtras() {
    S.depart = await kvGet('depart', null);
    if (S.depart && Date.now() - S.depart.ret > 24 * H) { S.depart = null; DB.del('kv', 'depart').catch(() => { }); }
    S.fam = await kvGet('fam', null);
    departBanner();
    setInterval(departBanner, 60000);
    famSync().then(departBanner).catch(e => console.warn('alerte en famille', e));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') famSync().then(departBanner).catch(() => { }); });
    try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { }
    $('#o-depart').onclick = () => {
      if (!navigator.geolocation) return departDialog({ name: 'Ma position', lat: map.getCenter().lat, lon: map.getCenter().lng });
      navigator.geolocation.getCurrentPosition(p => {
        const id = nearestSpotId(p.coords.latitude, p.coords.longitude);
        departDialog({ name: id ? spotName(id) : 'Ma position', lat: p.coords.latitude, lon: p.coords.longitude });
      }, () => { const c = map.getCenter(); departDialog({ name: 'Zone affichée sur la carte', lat: c.lat, lon: c.lng }); }, { enableHighAccuracy: true, timeout: 10000 });
    };
    $('#o-offline').onclick = () => { const c = map.getCenter(); prepareOffline({ lat: c.lat, lon: c.lng, label: `Zone ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}` }); };
    $('#s-backup').onclick = backupNow;
    $('#s-alert').onchange = e => alertToggle(e.target.checked);
    $('#s-alert-type').onchange = () => { S.settings.alert = { ...(S.settings.alert || {}), type: $('#s-alert-type').value }; kvSet('settings', S.settings); runnerSync(); };
    $('#s-alert-test').onclick = () => testAlert('weekend');
    $('#s-green').onchange = e => greenToggle(e.target.checked);
    $('#s-green-test').onclick = () => testAlert('green');
    $('#s-pied').onchange = e => piedToggle(e.target.checked);
    $('#s-pied-type').onchange = e => piedToggle(piedOn(), e.target.value);
    $('#s-pied-test').onclick = () => { const p = Core.piedPlan(Pied.data?.lieux || [], Date.now(), piedWant(), 10, homeKm)[0]; if (p) piedNotif({ ...p, extra: { jours: p.jours } }); else toast('Aucune grande marée à annoncer pour l\'instant.'); };
    $('#s-offline-clear').onclick = async () => { if (!confirm('Supprimer les zones téléchargées pour le hors ligne ?')) return; await caches.delete('offline-v1'); await kvSet('offline', []); renderOfflineList(); toast('Zones hors ligne supprimées'); };
    $('#rt-undo').onclick = () => Route.undo();
    $('#rt-close').onclick = () => Route.stop();
    $('#rt-when').onchange = e => { Route.when = e.target.value; Route.update(); };
    navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.notif) showNotif(e.data.notif); else if (e.data?.go) showView(e.data.go); });
    if (Native.isNative) initNative();
    if (location.hash === '#conseil') showView('v-conseil');
    const qn = new URLSearchParams(location.search).get('notif');   // notification touchée, app fermée (version web)
    if (qn) { try { showNotif(JSON.parse(qn)); } catch { } history.replaceState(null, '', location.pathname + location.hash); }
  }

  // ------------------------------------------------------------------ app Android (Capacitor)
  function initNative() {
    $('#o-gps-note').textContent = 'Dans l\'app Android, la trace continue écran éteint (notification « Sortie en cours ») : le téléphone peut rester dans son boîtier étanche sur la bouée. Les réglages d\'Android qui pourraient la couper sont vérifiés au départ. Vous pouvez aussi importer le GPX d\'une montre.';
    document.body.classList.add('native');
    Native.systemBars();
    Native.onNotifTap(showNotif);   // notification touchée : fenêtre avec son contenu complet
    // liens externes (itinéraires, sites) : ouverts dans l'appli correspondante
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href^="http"]');
      if (!a || !(a.target === '_blank' || new URL(a.href).origin !== location.origin)) return;
      e.preventDefault(); Native.openUrl(a.href);
    }, true);
    // bouton retour : ferme ce qui est ouvert avant de quitter
    Native.onBack(() => {
      if (!$('#modal').classList.contains('hidden')) return modalBack ? modalBack() : closeModal();
      if (document.querySelector('.leaflet-popup')) return map.closePopup();
      if (Route.active) return Route.stop();
      if (!$('#sheet').classList.contains('hidden')) return closeSheet();
      if ($('#v-famille').classList.contains('active')) return showView('v-conseil');
      if (!$('#v-carte').classList.contains('active')) return showView('v-carte');
      Native.minimize();
    });
    // sauvegarde automatique dans Documents/SpotsChasse, 20 s après la dernière modification
    let tmr = null;
    window.addEventListener('spots-data', () => { clearTimeout(tmr); tmr = setTimeout(autoBackup, 20000); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && tmr) { clearTimeout(tmr); tmr = null; autoBackup(); } });
    // la tâche de fond suit les favoris et le niveau
    window.addEventListener('spots-data', e => { if (e.detail.store === 'edits' || (e.detail.store === 'kv' && /^(favs|settings)$/.test(e.detail.key))) runnerSync(); });
    runnerSync();
  }
  async function autoBackup() {
    try {
      const json = await backupData(), day = ymd(Date.now());
      await Native.saveFile('sauvegarde-auto.json', json);
      const last = await kvGet('autoBackup', null);
      if (!last || last.day !== day) await Native.saveFile(`sauvegarde-${day}.json`, json);
      await kvSet('autoBackup', { at: Date.now(), day, sig: dataSig() });
      backupBanner('#k-backup'); backupBanner('#o-backup');
    } catch (e) { console.warn('sauvegarde automatique', e); }
  }

  // ------------------------------------------------------------------ navigation
  function showView(id) {
    $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
    $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === (id === 'v-famille' ? 'v-conseil' : id)));
    if (id === 'v-carte') setTimeout(() => map.invalidateSize(), 50);
    if (id === 'v-carnet') renderCarnet();
    if (id === 'v-sorties') renderSorties();
    if (id === 'v-especes') renderEspeces().catch(e => { $('#e-list').innerHTML = `<p class="muted">Fiches indisponibles : ${esc(e.message || e)}</p>`; });
    if (id === 'v-reglages') renderSettings();
    if (id === 'v-famille') renderFamille();
    if (id === 'v-conseil') { renderPiedCard(); if (!$('#c-results').children.length) runConseil(); }
  }

  // ------------------------------------------------------------------ démarrage
  async function boot() {
    initMap();
    $('#tabs').onclick = e => { const b = e.target.closest('button[data-view]'); if (b) showView(b.dataset.view); };
    $('#btn-settings').onclick = () => showView('v-reglages');
    try {
      S.settings = { ...S.settings, ...(await kvGet('settings', {})) };
      S.rules = loadRules(await kvGet('rules', null), await kvGet('rulesVersion', null));
      const fl = await kvGet('filters', null);
      if (fl) { S.filters.types = new Set(fl.types); S.filters.levels = new Set(fl.levels); S.filters.shallow = !!fl.shallow; S.filters.verified = !!fl.verified; S.filters.favs = !!fl.favs; S.filters.labels = fl.labels || 'visi'; }
      for (const e of await DB.all('edits')) S.edits.set(e.id, e);
      S.myspots = await DB.all('myspots');
      S.catches = await DB.all('catches');
      S.outings = await DB.all('outings');
      S.favs = new Set(await kvGet('favs', []));
      const unfinished = S.outings.find(o => !o.end);
      const lastT = unfinished && (unfinished.track.length ? unfinished.track[unfinished.track.length - 1][2] : unfinished.start);
      if (unfinished && Date.now() - lastT < RESUME_MAX) S.resume = unfinished;   // reprise une fois la carte prête
      else if (unfinished) { unfinished.end = lastT; unfinished.dist = trackDistance(unfinished.track); unfinished.spots = visitedSpots(unfinished.track); DB.put('outings', unfinished); }
    } catch (e) { toast('Stockage local indisponible : vos données ne seront pas conservées'); }
    $('#c-level').value = S.settings.level;
    applyLayers();
    const [spots, tides, zones, epaves, cables, currents] = await Promise.all(['data/spots.geojson', 'data/tides.json', 'data/zones.geojson', 'data/epaves.geojson', 'data/cables.geojson', 'data/currents.json'].map(u => fetch(u).then(r => r.json())));
    Tides.init(tides);
    try {   // gisements de Saint-Jacques : la plus récente des deux versions, celle de l'appli ou la dernière reçue
      const [g, k] = await Promise.all([fetch('data/gisements.json').then(r => r.json()), kvGet('gis', null)]);
      Core.Gis.init(k && (k.maj || '') > (g.maj || '') ? k : g);
    } catch (e) { console.warn('gisements', e); }
    try { Cur.init(currents); CurAnim.layer?.draw(); } catch (e) { console.warn('courants', e); }
    fetch('data/webcams.json').then(r => r.json()).then(j => { S.webcams = j.webcams || []; }).catch(() => { });
    Depth.init();
    S.spots = spots.features; S.retires = spots.meta?.retires || {};   // spots supprimés : leur nom reste lisible dans le carnet
    for (const f of S.spots) { f.properties.sector = sectorOf(f.properties.lat, f.properties.lon); Core.Gis.tag(f.properties); S.byId.set(f.properties.id, f); }
    zonesLayer.addData(zones); epavesLayer.addData(epaves); cablesLayer.addData(cables);
    buildFilters(); refreshSpots(); renderMySpots(); renderTracks(); fillDays(); renderCurrent();
    initTimeBar();
    $('#e-q').addEventListener('input', e => { Esp.q = e.target.value; renderEspeces(); });
    $('#e-mode').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { Esp.mode = b.dataset.mode; renderEspeces(); } });
    if (S.resume) { const o = S.resume; S.resume = null; resumeOuting(o).catch(e => console.warn('reprise de la sortie', e)); }
    Wx.load().then(() => { computeStrip(); drawTimeBar(); renderLabels(); updateLegend(); }).catch(() => { });
    indexCatches(); renderCatches();
    try { initExtras(); } catch (e) { console.error('compléments', e); }
    loadClarte().catch(e => console.warn('clarté satellite', e));
    $('#c-go').onclick = runConseil;
    $('#c-fam').onclick = () => showView('v-famille');
    initFamille();
    piedLoad().then(() => { renderPiedCard(); return piedSync(); }).catch(e => console.warn('grandes marées', e))
      .then(() => navigator.onLine && refreshGis()).catch(() => { });
    $('#c-dist').value = S.settings.maxDist || '';
    $('#c-dist').onchange = () => { S.settings.maxDist = $('#c-dist').value; kvSet('settings', S.settings); if (S.settings.maxDist && !S.settings.home) homeDialog(); };
    $('#c-home-note').onclick = e => { if (e.target.closest('[data-act=home]')) { e.preventDefault(); homeDialog(); } };
    $('#s-home-set').onclick = () => homeDialog();
    renderHome();
    $('#c-level').onchange = () => { S.settings.level = $('#c-level').value; kvSet('settings', S.settings); };
    $('#k-add').onclick = () => S.current ? quickCatch() : catchDialog();
    $('#o-catch').onclick = quickCatch; $('#m-catch').onclick = quickCatch;
    $('#o-catches').onclick = e => { const li = e.target.closest('[data-catch]'); if (li) catchDialog({ edit: li.dataset.catch }); };
    renderOutingCatches();
    (async () => {   // prises enregistrées avant cette version : profondeur ajoutée une fois
      const old = S.catches.filter(c => c.lat != null && c.pos !== 'spot' && c.fond === undefined);
      for (const c of old) { await setCatchDepth(c); await DB.put('catches', c); }
      if (old.length) catchesChanged();
    })().catch(() => { });
    $('#o-start').onclick = () => S.current ? stopOuting() : startOuting();
    $('#o-gpx').onchange = e => { const f = e.target.files[0]; if (f) importGPX(f); e.target.value = ''; };
    $('#s-level').onchange = e => { S.settings.level = e.target.value; $('#c-level').value = e.target.value; kvSet('settings', S.settings); };
    $('#s-export').onclick = exportAll;
    $('#s-csv').onclick = exportCSV;
    $('#s-import').onchange = e => { const f = e.target.files[0]; if (f) importAll(f); e.target.value = ''; };
    $('#s-rules-save').onclick = async () => {
      try { const r = JSON.parse($('#s-rules').value); if (!Array.isArray(r) || !r.every(x => x.id && x.nom)) throw 0; S.rules = r; await kvSet('rules', r); await kvSet('rulesVersion', RULES_CHECKED); toast('Règles enregistrées'); }
      catch { toast('Format invalide : chaque règle doit avoir au moins « id » et « nom »'); }
    };
    $('#s-rules-reset').onclick = async () => { S.rules = DEFAULT_RULES; await kvSet('rules', DEFAULT_RULES); await kvSet('rulesVersion', RULES_CHECKED); renderSettings(); toast('Règles par défaut rétablies'); };
    $('#s-wipe').onclick = async () => {
      if (!confirm('Effacer définitivement prises, sorties, spots et observations de ce téléphone ?')) return;
      for (const s of DB.STORES) await DB.clear(s);
      localStorage.clear(); location.reload();
    };
    document.addEventListener('visibilitychange', async () => { if (!Native.isNative && document.visibilityState === 'visible' && S.current && !S.wakeLock) { try { S.wakeLock = await navigator.wakeLock?.request('screen'); } catch { } } });
    setInterval(() => { if (S.current) renderCurrent(); }, 30000);
    if (Native.isNative) majStart().catch(e => console.warn('mise à jour', e));
    // retour depuis les réglages d'Android : l'état de la trace écran éteint est relu
    document.addEventListener('visibilitychange', () => { if (Native.isNative && document.visibilityState === 'visible' && $('#v-reglages').classList.contains('active')) renderReliability(); });
  }

  // hors ligne / installation
  const net = () => $('#net').classList.toggle('hidden', navigator.onLine);
  addEventListener('online', net); addEventListener('offline', net); net();
  let installEvt = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#btn-install').classList.remove('hidden'); });
  $('#btn-install').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btn-install').classList.add('hidden'); };
  if (Native.isNative) navigator.serviceWorker?.getRegistrations?.().then(rs => rs.forEach(r => r.unregister())).catch(() => { });
  else if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) navigator.serviceWorker.register('sw.js').catch(() => { });

  // exposé pour les tests
  window.__app = { S, Tides, Wx, Cur, Sat, Depth, Route, Access, scoreAt, visiAt, sectorOf, seasonState, catchWarnings, runConseil, openSpot, showView, depthPopup, conditionsAt, placeCatches, positionAt, quickCatch, backupNow, Fam, famDialog, famListe, famInteret, famGouts, famOsm, famSync, departBanner, Pied, piedDialog, piedSync, piedNotif, showNotif, refreshGis, renderPied, Maj, majCheck, majUse, majDialog,
    get map() { return map; }, especeDialog, renderEspeces, Esp, loadRules, RULES_CHECKED, reliabilityIssues, resumeOuting, live, setMapTime, mapT, filtersDialog, renderLabels, TB, computeStrip, weekendNow: () => weekendCompute(), greenNow: () => greenCompute(), loadClarte, updateSatPairs, reportDialog, spotTimes, calendarDialog, seasonHtml, edgeAt, CurAnim, applyLayers };
  boot().catch(e => { console.error(e); toast('Erreur au démarrage : ' + e.message, 8000); });
})();
