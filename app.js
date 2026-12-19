/* Spots chasse – Nord-Cotentin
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
  const fmtDay = ms => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
  const fmtDate = ms => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);
  const fmtDT = ms => `${fmtDate(ms)} ${fmtTime(ms)}`;
  function tzOffset(ms) {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
    return Math.round((Date.UTC(+p.year, p.month - 1, +p.day, p.hour % 24, +p.minute, +p.second) - ms) / 60000);
  }
  function ymd(ms) { // AAAA-MM-JJ (heure de Paris)
    const d = new Date(ms + tzOffset(ms) * 60000);
    return d.toISOString().slice(0, 10);
  }
  function midnight(dateStr) { // ms UTC de 00h00 heure de Paris
    const [y, m, d] = dateStr.split('-').map(Number);
    const guess = Date.UTC(y, m - 1, d);
    return guess - tzOffset(guess - 2 * H) * 60000;
  }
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
      put: (s, v) => run(s, 'readwrite', o => req(o.put(v))),
      del: (s, id) => run(s, 'readwrite', o => req(o.delete(id))),
      clear: s => run(s, 'readwrite', o => req(o.clear())),
    };
  })();
  async function kvGet(k, def) { try { const r = await DB.get('kv', k); return r ? r.v : def; } catch { return def; } }
  const kvSet = (k, v) => DB.put('kv', { k, v });

  // ------------------------------------------------------------------ règles de pêche (modifiables)
  const DEFAULT_RULES = [
    { id: 'sj', nom: 'Coquille Saint-Jacques', taille_min_cm: 11, quota_jour: 30, ouverture: '10-01', fermeture: '05-14', note: 'Quota par pêcheur, pied et apnée cumulés.' },
    { id: 'homard', nom: 'Homard', taille_min_cm: 9, mesure: 'céphalothorax', quota_jour: 2, note: 'À la main uniquement. Marquage obligatoire (queue).' },
    { id: 'tourteau', nom: 'Tourteau', taille_min_cm: 15, quota_jour: null, note: 'À la main uniquement.' },
    { id: 'araignee', nom: 'Araignée', taille_min_cm: 12, quota_jour: null, note: 'À la main uniquement. Période à vérifier.' },
    { id: 'etrille', nom: 'Étrille', taille_min_cm: 6.5, quota_jour: null, note: 'À la main uniquement.' },
    { id: 'bar', nom: 'Bar', taille_min_cm: 42, quota_jour: 3, fermeture_debut: '02-01', fermeture_fin: '03-31', note: 'Marquage et déclaration RecFishing.' },
    { id: 'lieu', nom: 'Lieu jaune', taille_min_cm: 42, quota_jour: 2, fermeture_debut: '01-01', fermeture_fin: '04-30', note: 'Déclaration RecFishing.' },
    { id: 'vieille', nom: 'Vieille', taille_min_cm: null, quota_jour: null },
    { id: 'dorade', nom: 'Dorade grise', taille_min_cm: null, quota_jour: null, note: 'Taille minimale à vérifier.' },
    { id: 'mulet', nom: 'Mulet', taille_min_cm: null, quota_jour: null, note: 'Taille minimale à vérifier.' },
    { id: 'seiche', nom: 'Seiche', taille_min_cm: null, quota_jour: null },
    { id: 'autre', nom: 'Autre', taille_min_cm: null, quota_jour: null },
  ];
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
    rules: DEFAULT_RULES, filters: { types: new Set(['sj', 'homard', 'poisson']), shallow: false, levels: new Set(['debutant', 'intermediaire', 'confirme']), verified: false },
    current: null, watchId: null, wakeLock: null, zones: null, epaves: null, cables: null,
  };
  const TYPE = { sj: { label: 'Saint-Jacques', color: '#e0a100' }, homard: { label: 'Homard', color: '#d9480f' }, poisson: { label: 'Poisson', color: '#1971c2' } };
  const LEVEL = { debutant: 'Débutant', intermediaire: 'Intermédiaire', confirme: 'Confirmé' };
  const LV_ORDER = ['debutant', 'intermediaire', 'confirme'];
  const BOTTOM_COL = { roche: '#7a5a3a', cailloutis: '#a08c78', gravier: '#d8b45a', sable: '#f1d98a', 'sable fin': '#f7ecc3', vase: '#8aa0a8', inconnu: '#cfd6db' };
  const DIRS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const DIRS8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const dirName = deg => DIRS16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

  // ------------------------------------------------------------------ marée
  const Tides = {
    init(t) {
      this.t0 = Date.parse(t.start); this.step = t.step_min * 60000; this.note = t.note; this.ports = {};
      for (const [k, p] of Object.entries(t.ports)) {
        const bin = atob(p.data); const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        this.ports[k] = { ...p, data: undefined, h: new Int16Array(u8.buffer) };
      }
      this.coef = t.coef; this.c0 = Date.parse(t.coef_start);
      this.end = this.t0 + (this.ports.cherbourg.h.length - 3) * this.step;
    },
    height(port, ms) {
      const p = this.ports[port] || this.ports.cherbourg;
      const x = (ms - this.t0) / this.step, i = Math.floor(x);
      if (i < 1 || i >= p.h.length - 2) return null;
      const f = x - i, y0 = p.h[i - 1], y1 = p.h[i], y2 = p.h[i + 1], y3 = p.h[i + 2];
      return 0.5 * (2 * y1 + (-y0 + y2) * f + (2 * y0 - 5 * y1 + 4 * y2 - y3) * f * f + (-y0 + 3 * y1 - 3 * y2 + y3) * f * f * f) / 100;
    },
    extremes(port, a, b) {
      const st = 6 * 60000, out = [];
      let prev = this.height(port, a - st), cur = this.height(port, a);
      for (let t = a; t <= b; t += st) {
        const nx = this.height(port, t + st);
        if (prev != null && cur != null && nx != null) {
          const isMax = cur > prev && cur >= nx, isMin = cur < prev && cur <= nx;
          if (isMax || isMin) {
            const den = prev - 2 * cur + nx;
            const dt = den !== 0 ? 0.5 * (prev - nx) / den : 0;
            const tt = t + dt * st;
            out.push({ t: tt, h: this.height(port, tt), type: isMax ? 'PM' : 'BM' });
          }
        }
        prev = cur; cur = nx;
      }
      return out;
    },
    coefAt(ms) { // coefficient (estimé) de la marée de Brest associée (~4 h avant)
      const target = (ms - 4 * H - this.c0) / 60000;
      let lo = 0, hi = this.coef.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.coef[m][0] < target) lo = m + 1; else hi = m; }
      let best = null, bd = 1e12;
      for (const k of [lo - 1, lo, lo + 1]) {
        if (k < 0 || k >= this.coef.length) continue;
        const d = Math.abs(this.coef[k][0] - target);
        if (d < bd) { bd = d; best = this.coef[k][1]; }
      }
      return bd < 9 * 60 ? best : null;
    },
    nextLow(port, ms) {
      const ex = this.extremes(port, ms, ms + 26 * H).filter(e => e.type === 'BM');
      return ex[0] || null;
    },
  };

  // ------------------------------------------------------------------ météo (Open-Meteo)
  const SECTORS = [
    { id: 'vauville', name: 'Vauville – Diélette', lat: 49.58, lon: -1.95 },
    { id: 'hague_o', name: 'Goury – Jobourg', lat: 49.69, lon: -2.00 },
    { id: 'hague_n', name: 'Omonville – Landemer', lat: 49.74, lon: -1.82 },
    { id: 'nacq', name: 'Querqueville – Urville', lat: 49.71, lon: -1.72 },
    { id: 'levi', name: 'Bretteville – Cap Lévi', lat: 49.72, lon: -1.50 },
    { id: 'gatt', name: 'Fermanville – Gatteville', lat: 49.72, lon: -1.33 },
    { id: 'vaast', name: 'Barfleur – Saint-Vaast', lat: 49.62, lon: -1.20 },
  ];
  function sectorOf(lat, lon) {
    if (lon < -1.80 && lat < 49.665) return 'vauville';
    if (lon < -1.88) return 'hague_o';
    if (lon < -1.76) return 'hague_n';
    if (lon < -1.60) return 'nacq';
    if (lon < -1.40) return 'levi';
    return lat >= 49.685 ? 'gatt' : 'vaast';
  }
  const Wx = {
    data: null, at: 0,
    load(force) {
      if (!force && this.data && Date.now() - this.at < 45 * 60000) return Promise.resolve(this.data);
      if (!this.pending) this.pending = this._load().finally(() => { this.pending = null; });
      return this.pending;
    },
    async _load() {
      const lat = SECTORS.map(s => s.lat).join(','), lon = SECTORS.map(s => s.lon).join(',');
      const fu = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,temperature_2m&daily=sunrise,sunset&models=meteofrance_seamless&timezone=GMT&timeformat=unixtime&past_days=2&forecast_days=3&wind_speed_unit=kmh`;
      const mu = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&hourly=wave_height,wave_direction,wave_period,sea_surface_temperature&timezone=GMT&timeformat=unixtime&past_days=3&forecast_days=3`;
      try {
        const [fr, mr] = await Promise.all([fetch(fu).then(r => { if (!r.ok) throw new Error('météo ' + r.status); return r.json(); }),
          fetch(mu).then(r => { if (!r.ok) throw new Error('mer ' + r.status); return r.json(); })]);
        const fa = Array.isArray(fr) ? fr : [fr], ma = Array.isArray(mr) ? mr : [mr];
        const data = {};
        SECTORS.forEach((s, i) => {
          const f = fa[i] || {}, m = ma[i] || {};
          data[s.id] = {
            t: (f.hourly?.time || []).map(x => x * 1000), ws: f.hourly?.wind_speed_10m || [], wd: f.hourly?.wind_direction_10m || [], wg: f.hourly?.wind_gusts_10m || [],
            pr: f.hourly?.precipitation || [], t2: f.hourly?.temperature_2m || [],
            rise: (f.daily?.sunrise || []).map(x => x * 1000), set: (f.daily?.sunset || []).map(x => x * 1000),
            mt: (m.hourly?.time || []).map(x => x * 1000), hs: m.hourly?.wave_height || [], hd: m.hourly?.wave_direction || [], tp: m.hourly?.wave_period || [], sst: m.hourly?.sea_surface_temperature || [],
          };
        });
        this.data = data; this.at = Date.now();
        try { localStorage.setItem('wx', JSON.stringify({ at: this.at, data })); } catch { }
        return data;
      } catch (e) {
        try {
          const c = JSON.parse(localStorage.getItem('wx') || 'null');
          if (c) { this.data = c.data; this.at = c.at; this.stale = true; return c.data; }
        } catch { }
        throw e;
      }
    },
    idx(arr, ms) {
      if (!arr.length) return -1;
      const i = Math.round((ms - arr[0]) / H);
      return i >= 0 && i < arr.length ? i : -1;
    },
    at_(sid, ms) {
      const d = this.data?.[sid]; if (!d) return null;
      const i = this.idx(d.t, ms), j = this.idx(d.mt, ms);
      return {
        ws: i >= 0 ? d.ws[i] : null, wd: i >= 0 ? d.wd[i] : null, wg: i >= 0 ? d.wg[i] : null, pr: i >= 0 ? d.pr[i] : null, t2: i >= 0 ? d.t2[i] : null,
        hs: j >= 0 ? d.hs[j] : null, hd: j >= 0 ? d.hd[j] : null, tp: j >= 0 ? d.tp[j] : null, sst: j >= 0 ? d.sst[j] : null,
      };
    },
    sun(sid, dayMs) {
      const d = this.data?.[sid]; if (!d) return null;
      for (let k = 0; k < d.rise.length; k++) if (d.rise[k] >= dayMs && d.rise[k] < dayMs + 24 * H) return { rise: d.rise[k], set: d.set[k] };
      return null;
    },
  };

  // ------------------------------------------------------------------ calculs spot
  function openness(spot, dir) {
    const f = spot.fetch; if (!f || dir == null) return 0.5;
    const k = Math.round((((dir % 360) + 360) % 360) / 22.5) % 16;
    const v = (2 * f[k] + f[(k + 1) % 16] + f[(k + 15) % 16]) / 4;
    return clamp((v - 400) / 4000, 0, 1);
  }
  function exposureText(spot) {
    const f = spot.fetch; if (!f) return '–';
    const open = [], shel = [];
    DIRS8.forEach((n, i) => { const v = (2 * f[2 * i] + f[(2 * i + 15) % 16] + f[(2 * i + 1) % 16]) / 4; (v >= 3000 ? open : shel).push(n); });
    return `ouvert au ${open.join(', ') || '–'} · abrité du ${shel.join(', ') || '–'}`;
  }
  function currentText(v) {
    if (v >= 3) return `fort (jusqu'à ${fr1(v)} nd en vives-eaux) : seulement à l'étale, confirmé`;
    if (v >= 2) return `marqué (jusqu'à ${fr1(v)} nd) : préférer l'étale`;
    if (v >= 1) return `modéré (jusqu'à ${fr1(v)} nd)`;
    return 'faible';
  }
  // ------------------------------------------------------------------ visibilité estimée
  const VIS_CAT = [
    { min: 70, key: 'bonne', label: 'bonne', hint: 'souvent plus de 5 m', color: '#2b8a3e', cls: 'ok' },
    { min: 48, key: 'moyenne', label: 'moyenne', hint: 'de l\'ordre de 3 à 5 m', color: '#f2b300', cls: 'warn' },
    { min: 28, key: 'mediocre', label: 'médiocre', hint: 'de l\'ordre de 1,5 à 3 m', color: '#f76707', cls: 'warn' },
    { min: -1, key: 'mauvaise', label: 'mauvaise', hint: 'souvent moins de 1,5 m', color: '#e03131', cls: 'bad' },
  ];
  const visCat = idx => VIS_CAT.find(c => idx >= c.min);
  function visToIdx(v) { // visibilité observée (m) -> indice : 1,5 m = 28, 3 m = 48, 5 m = 70
    const X = [0, 1.5, 3, 5, 8], Y = [5, 28, 48, 70, 95];
    if (v >= 8) return 95;
    let k = 0; while (v > X[k + 1]) k++;
    return Y[k] + (Y[k + 1] - Y[k]) * (v - X[k]) / (X[k + 1] - X[k]);
  }
  function ageText(t, ms) {
    const h = (ms - t) / H;
    if (h < 1) return 'à l\'instant';
    if (h < 20) return `il y a ${Math.round(h)} h`;
    if (h < 40) return 'hier';
    return `il y a ${Math.round(h / 24)} j`;
  }
  function nearbyObs(p, ms) { // dernière visibilité notée sur ce spot ou un spot voisin (< 4 j)
    let best = null;
    for (const [id, e] of S.edits) {
      const f = S.byId.get(id); if (!f) continue;
      const q = f.properties;
      const dist = id === p.id ? 0 : haversine([p.lat, p.lon], [q.lat, q.lon]);
      if (dist > 8000) continue;
      for (const o of e.history) {
        if (o.visi == null || o.date > ms + H || o.date < ms - 96 * H) continue;
        const w = 0.85 * Math.exp(-Math.max(0, ms - o.date) / (36 * H)) * Math.exp(-dist / 3000);
        if (!best || w > best.w) best = { w, visi: o.visi, date: o.date, name: q.name };
      }
    }
    return best && best.w >= 0.08 ? best : null;
  }
  function visiAt(p, ms) {
    const d = Wx.data?.[p.sector], factors = [];
    const fine = ((p.bottom['sable fin'] || 0) + (p.bottom.vase || 0)) / 100, rock = (p.bottom.roche || 0) / 100;
    let swellPen = 0, rainPen = 0;
    if (d && d.mt.length) { // houle des 72 h passées sur le spot, pondérée par l'ancienneté
      let num = 0, den = 0, peak = 0, peakT = null;
      for (let k = 0; k < d.mt.length; k++) {
        const t = d.mt[k];
        if (t > ms || t < ms - 72 * H || d.hs[k] == null) continue;
        const w = Math.exp(-(ms - t) / (24 * H)), he = d.hs[k] * (0.3 + 0.7 * openness(p, d.hd[k]));
        num += w * he * he; den += w;
        if (he > peak) { peak = he; peakT = t; }
      }
      if (den) {
        const e = Math.sqrt(num / den);
        const sed = 0.75 + 0.5 * fine - 0.25 * rock, shallow = clamp(1.3 - p.sond_med / 10, 0.7, 1.3);
        swellPen = clamp(clamp((e - 0.3) / 1.1, 0, 1) * sed * shallow, 0, 0.95);
        if (peak >= 0.5) factors.push(`houle jusqu'à ${fr1(peak)} m sur le spot (${ageText(peakT, ms)})`);
        else factors.push('mer peu agitée ces trois derniers jours');
      }
    }
    if (d && d.t.length) { // pluie des 48 h (ruissellement)
      let r = 0;
      for (let k = 0; k < d.t.length; k++) if (d.t[k] <= ms && d.t[k] > ms - 48 * H && d.pr[k] != null) r += d.pr[k];
      rainPen = clamp((r - 8) / 40, 0, 0.4) * (p.shore_m < 300 ? 1 : 0.5);
      if (r >= 5) factors.push(`${Math.round(r)} mm de pluie en 48 h`);
    }
    const coef = Tides.coefAt(ms) ?? 70;
    const coefPen = clamp((coef - 65) / 45, 0, 1) * 0.35 * (0.7 + 0.6 * fine - 0.2 * rock);
    if (coef >= 80) factors.push(`vives-eaux (coef. ${coef}) : courant qui remet le fond en suspension`);
    else if (coef <= 50) factors.push(`mortes-eaux (coef. ${coef})`);
    const month = +mmdd(ms).slice(0, 2);
    const bloom = { 3: 0.08, 4: 0.25, 5: 0.25, 6: 0.2, 7: 0.08 }[month] || 0;
    if (bloom >= 0.2) factors.push('saison du plancton : eau souvent verte');
    if (fine >= 0.5) factors.push('fond de sable fin, vite remis en suspension');
    else if (rock >= 0.6) factors.push('fond rocheux, se trouble moins vite');
    let idx = 100 * (1 - swellPen) * (1 - rainPen) * (1 - coefPen) * (1 - bloom);
    const obs = nearbyObs(p, ms);
    if (obs) {
      idx = idx * (1 - obs.w) + visToIdx(obs.visi) * obs.w;
      factors.unshift(`votre observation : ${fr1(obs.visi)} m ${ageText(obs.date, ms)}${obs.name !== p.name ? ` (${obs.name})` : ''}`);
    }
    return { idx, cat: visCat(idx), factors, wx: !!d, obs };
  }

  const LV = { debutant: { lo: 1.5, hi: 6, hs: 0.5, cur: 1.0 }, intermediaire: { lo: 2, hi: 10, hs: 0.8, cur: 2.0 }, confirme: { lo: 2.5, hi: 15, hs: 1.2, cur: 3.5 } };
  function scoreAt(spot, ms, level) {
    const L = LV[level];
    const tide = Tides.height(spot.port, ms); if (tide == null) return null;
    const dmed = spot.sond_med + tide, dlo = spot.sond_p10 + tide, dhi = spot.sond_p90 + tide;
    const lo = spot.type === 'homard' ? 0.6 : L.lo, hi = L.hi;
    const ideal = spot.type === 'homard' ? Math.min(hi, lo + 2) : (lo + hi) / 2;
    let depthS = dmed >= lo && dmed <= hi ? 1 - 0.2 * Math.abs(dmed - ideal) / Math.max(1, (hi - lo) / 2)
      : dmed < lo ? clamp(1 - (lo - dmed) / 1.5, 0, 1) * 0.8 : clamp(1 - (dmed - hi) / 4, 0, 1) * 0.8;
    if (dlo < hi && dhi > lo) depthS = Math.max(depthS, 0.55);
    const sid = spot.sector, w = Wx.at_(sid, ms) || {};
    const o = openness(spot, w.wd);
    let windPen = w.ws == null ? 0 : o * clamp((w.ws - 8) / 25, 0, 1) + (w.wg > 45 ? 0.25 : 0);
    let offshore = false;
    if (w.ws != null && o < 0.15 && w.ws > 28) { windPen = Math.max(windPen, 0.35); offshore = true; }
    windPen = clamp(windPen, 0, 1);
    const ow = openness(spot, w.hd);
    const hsEff = w.hs == null ? 0 : w.hs * (0.25 + 0.75 * ow);
    const wavePen = clamp((hsEff - L.hs * 0.5) / L.hs, 0, 1);
    const coef = Tides.coefAt(ms) ?? 70;
    const cur = spot.vmax * clamp(coef / 95, 0.35, 1.25);
    const curPen = clamp((cur - L.cur) / L.cur, 0, 1);
    const vis = visiAt(spot, ms);
    let score = 100 * depthS * (1 - windPen) * (1 - wavePen) * (1 - curPen) * (0.5 + 0.5 * vis.idx / 100)
      * (1 - 0.12 * o * clamp((w.ws ?? 10) / 20, 0, 1)) * (1 - 0.04 * clamp(cur, 0, 3));
    const ed = S.edits.get(spot.id)?.last;
    if (ed) {
      if (spot.type === 'sj' && ['roche'].includes(ed.fond)) score *= 0.3;
      if (spot.type !== 'sj' && ['sable', 'vase'].includes(ed.fond)) score *= 0.4;
      const want = { sj: ['sj'], homard: ['homard', 'tourteau', 'araignee', 'etrille'], poisson: ['bar', 'lieu', 'vieille', 'poissons'] }[spot.type];
      if ((ed.vus || []).some(v => want.includes(v))) score = Math.min(100, score * 1.15);
    }
    return { score, tide, dmed, dlo, dhi, w, o, ow, hsEff, cur, coef, vis, windPen, wavePen, curPen, offshore };
  }

  // ------------------------------------------------------------------ carte
  let map, spotsLayer, mySpotsLayer, zonesLayer, epavesLayer, cablesLayer, tracksLayer, posMarker, liveTrack;
  const BASES = {
    ortho: { name: 'Photo aérienne (IGN)', layer: () => L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { maxZoom: 19, attribution: '© IGN' }) },
    osm: { name: 'Plan (OpenStreetMap)', layer: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© contributeurs OpenStreetMap' }) },
  };
  const OVERLAYS = {
    relief: { name: 'Relief du fond (Litto3D)', layer: () => L.tileLayer.wms('https://services.data.shom.fr/INSPIRE/wms/r', { layers: 'L3D_MAR_NHDF_2016_2018_PYR_3857_WMSR', format: 'image/png', transparent: true, version: '1.3.0', opacity: 0.85, maxZoom: 19, attribution: 'Litto3D © Shom' }) },
    ndf: { name: 'Natures de fond (Shom)', layer: () => L.tileLayer.wms('https://services.data.shom.fr/INSPIRE/wms/v', { layers: 'NDF_BDD_WLD_WGS84G_WMS', format: 'image/png', transparent: true, version: '1.3.0', opacity: 0.6, maxZoom: 19, attribution: 'Natures de fond © Shom' }) },
    secchi: { name: 'Transparence de l\'eau (satellite)', layer: () => secchiLayer() },
    seamark: { name: 'Balisage (OpenSeaMap)', layer: () => L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenSeaMap' }) },
    spots: { name: 'Spots', layer: () => spotsLayer },
    myspots: { name: 'Mes spots', layer: () => mySpotsLayer },
    zones: { name: 'Zones réglementées', layer: () => zonesLayer },
    epaves: { name: 'Épaves et obstructions', layer: () => epavesLayer },
    cables: { name: 'Câbles sous-marins', layer: () => cablesLayer },
    tracks: { name: 'Mes sorties', layer: () => tracksLayer },
  };
  const SECCHI = 'OCEANCOLOUR_ATL_BGC_L3_NRT_009_111/cmems_obs-oc_atl_bgc-transp_nrt_l3-multi-1km_P1D_202311/ZSD';
  const WMTS_CMEMS = 'https://wmts.marine.copernicus.eu/teroWmts';
  function secchiLayer() {
    const url = st => `${WMTS_CMEMS}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${encodeURIComponent(SECCHI)}&STYLE=${encodeURIComponent(st)}&TILEMATRIXSET=EPSG:3857&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png`;
    const l = L.tileLayer(url('cmap:viridis,range:0/10'), { maxNativeZoom: 10, maxZoom: 19, opacity: 0.75, attribution: 'E.U. Copernicus Marine Service' });
    let fallback = false;
    l.on('tileerror', () => { if (!fallback) { fallback = true; l.setUrl(url('cmap:viridis')); } });
    return l;
  }
  async function secchiAt(p) { // dernière mesure satellite (≤ 7 j) près du spot, si le service le permet
    const z = 10, pts = [[p.lat, p.lon]];
    const f = p.fetch; if (f) { const k = f.indexOf(Math.max(...f)), b = k * 22.5 * Math.PI / 180; pts.push([p.lat + 1500 * Math.cos(b) / 111320, p.lon + 1500 * Math.sin(b) / (111320 * Math.cos(p.lat * Math.PI / 180))]); }
    const SKIP = /^(geometry|coordinates|bbox|crs|time|date|lat|lon|latitude|longitude|x|y|i|j|depth|elevation)$/i;
    const find = (o, key) => { // valeur numérique sous une clé « value » ou « ZSD », sans prendre les coordonnées
      if (o == null) return null;
      if (typeof o === 'number') return key && !SKIP.test(key) && isFinite(o) ? o : null;
      if (typeof o === 'string') { const n = key && /^(value|zsd)$/i.test(key) ? parseFloat(o) : NaN; return isFinite(n) ? n : null; }
      if (Array.isArray(o)) { for (const v of o) { const r = find(v, key); if (r != null) return r; } return null; }
      if (typeof o === 'object') {
        for (const k of Object.keys(o)) if (/^(value|zsd)$/i.test(k)) { const r = find(o[k], k); if (r != null) return r; }
        for (const k of Object.keys(o)) if (!SKIP.test(k) && o[k] && typeof o[k] === 'object') { const r = find(o[k], null); if (r != null) return r; }
      }
      return null; };
    let answered = false;
    for (let dd = 1; dd <= 5; dd++) {
      const day = ymd(Date.now() - dd * 24 * H);
      for (const [la, lo] of pts) {
        const n = 2 ** z * 256, x = (lo + 180) / 360 * n, lr = la * Math.PI / 180;
        const y = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n;
        const u = `${WMTS_CMEMS}?SERVICE=WMTS&REQUEST=GetFeatureInfo&VERSION=1.0.0&LAYER=${encodeURIComponent(SECCHI)}&STYLE=cmap:viridis&TILEMATRIXSET=EPSG:3857&TILEMATRIX=${z}&TILEROW=${Math.floor(y / 256)}&TILECOL=${Math.floor(x / 256)}&I=${Math.floor(x % 256)}&J=${Math.floor(y % 256)}&INFOFORMAT=application/json&TIME=${day}`;
        const r = await fetch(u); if (!r.ok) continue;
        let j; try { j = await r.json(); } catch { continue; }
        answered = true;
        const v = find(j, null);
        if (v != null && v > 0 && v < 60) return { zsd: v, day, offshore: la !== p.lat };
      }
    }
    if (!answered) throw new Error('satellite indisponible');
    return null;
  }
  const live = {};
  function layerOf(key, def) { if (!live[key]) live[key] = def.layer(); return live[key]; }

  function spotStyle(f) {
    const p = f.properties, ed = S.edits.get(p.id);
    if (S.filters.visi && p._vis) {
      const c = p._vis.cat.color;
      return { color: c, weight: ed ? 3 : 1.6, opacity: 0.95, fillColor: c, fillOpacity: 0.45 };
    }
    const op = { debutant: 0.38, intermediaire: 0.26, confirme: 0.14 }[p.level];
    return {
      color: TYPE[p.type].color, weight: ed ? 3 : 1.6, opacity: 0.95, fillColor: TYPE[p.type].color, fillOpacity: op,
      dashArray: !ed && p.bottom_conf === 'relief' ? '5 4' : null,
    };
  }
  function spotVisible(p) {
    const F = S.filters;
    if (F.shallow) { if (p.sond_med > 2) return false; } else if (!F.types.has(p.type)) return false;
    if (F.shallow && !F.types.has(p.type)) return false;
    if (!F.levels.has(p.level)) return false;
    if (F.verified && !S.edits.has(p.id)) return false;
    return true;
  }
  function refreshSpots() {
    const feats = S.spots.filter(f => spotVisible(f.properties));
    if (S.filters.visi) { const now = Date.now(); for (const f of feats) f.properties._vis = visiAt(f.properties, now); }
    spotsLayer.clearLayers();
    spotsLayer.addData({ type: 'FeatureCollection', features: feats });
    const lg = $('#legend-count');
    if (S.filters.visi) {
      lg.innerHTML = `Visibilité estimée maintenant${Wx.data ? '' : ' (sans météo)'}<br>${VIS_CAT.map(c => `<span style="color:${c.color}">●</span>&nbsp;${c.label}`).join(' ')}`;
      lg.classList.add('two');
    } else { lg.textContent = `${feats.length} spots affichés`; lg.classList.remove('two'); }
  }
  async function toggleVisi() {
    S.filters.visi = !S.filters.visi;
    buildFilters();
    if (S.filters.visi) { try { await Wx.load(); } catch { toast('Météo indisponible : estimation à partir de la marée et de vos observations seulement'); } }
    refreshSpots();
  }
  function buildFilters() {
    const t = $('#f-type');
    t.innerHTML = Object.entries(TYPE).map(([k, v]) => `<button class="chip" data-type="${k}" aria-pressed="${S.filters.types.has(k)}" type="button"><span class="dot" style="background:${v.color}"></span>${v.label}</button>`).join('')
      + `<button class="chip" data-shallow="1" aria-pressed="${S.filters.shallow}" type="button">Faible profondeur</button>`
      + `<button class="chip" data-verified="1" aria-pressed="${S.filters.verified}" type="button">Vérifiés</button>`
      + `<button class="chip" data-visi="1" aria-pressed="${!!S.filters.visi}" type="button">Visibilité</button>`;
    const l = $('#f-level');
    l.innerHTML = LV_ORDER.map(k => `<button class="chip" data-level="${k}" aria-pressed="${S.filters.levels.has(k)}" type="button">${LEVEL[k]}</button>`).join('');
    t.onclick = l.onclick = e => {
      const b = e.target.closest('.chip'); if (!b) return;
      const F = S.filters;
      if (b.dataset.visi) return toggleVisi();
      if (b.dataset.type) { F.types.has(b.dataset.type) ? F.types.delete(b.dataset.type) : F.types.add(b.dataset.type); }
      if (b.dataset.shallow) F.shallow = !F.shallow;
      if (b.dataset.verified) F.verified = !F.verified;
      if (b.dataset.level) { F.levels.has(b.dataset.level) ? F.levels.delete(b.dataset.level) : F.levels.add(b.dataset.level); }
      buildFilters(); refreshSpots(); saveFilters();
    };
  }
  function saveFilters() {
    const F = S.filters;
    kvSet('filters', { types: [...F.types], levels: [...F.levels], shallow: F.shallow, verified: F.verified }).catch(() => { });
  }

  function initMap() {
    map = L.map('map', { zoomControl: false, preferCanvas: true, tapHold: true });
    let view = null;
    try { view = JSON.parse(localStorage.getItem('view') || 'null'); } catch { }
    if (view) map.setView([view.lat, view.lng], view.z); else map.fitBounds([[49.53, -1.98], [49.75, -1.20]]);
    map.on('moveend', () => { try { const c = map.getCenter(); localStorage.setItem('view', JSON.stringify({ lat: c.lat, lng: c.lng, z: map.getZoom() })); } catch { } });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
    spotsLayer = L.geoJSON(null, {
      style: spotStyle,
      onEachFeature: (f, layer) => layer.on('click', e => { L.DomEvent.stopPropagation(e); openSpot(f.properties.id); }),
    });
    mySpotsLayer = L.layerGroup();
    zonesLayer = L.geoJSON(null, {
      style: f => ({ color: f.properties.kind === 'interdit' || f.properties.kind === 'culture' ? '#c92a2a' : '#9c36b5', weight: 1.5, dashArray: f.properties.kind === 'info' ? '6 6' : null, fillOpacity: f.properties.kind === 'info' ? 0.03 : 0.18 }),
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 7, color: '#c92a2a', fillOpacity: 0.4 }),
      onEachFeature: (f, layer) => layer.bindPopup(`<b>${esc(f.properties.label)}</b>${f.properties.info ? `<br>${esc(f.properties.info)}` : ''}`),
    });
    epavesLayer = L.geoJSON(null, {
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 5, color: f.properties.wreck ? '#212529' : '#868e96', weight: 2, fillColor: '#fff', fillOpacity: 0.9 }),
      onEachFeature: (f, layer) => { const p = f.properties; layer.bindPopup(`<b>${esc(p.nom || (p.wreck ? 'Épave' : 'Obstruction'))}</b><br>${esc(p.type)}${p.brassiage != null ? `<br>Brassiage : ${fr1(p.brassiage)} m (sous le zéro)` : ''}`); },
    });
    cablesLayer = L.geoJSON(null, { style: { color: '#ae3ec9', weight: 2, dashArray: '2 6' }, onEachFeature: (f, l) => l.bindPopup('Câble ou conduite sous-marine : ne pas mouiller') });
    tracksLayer = L.layerGroup();
    applyLayers();
    map.on('click', () => closeSheet());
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
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#v-carte').classList.remove('sheet-open'); }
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
    const coef = low ? Tides.coefAt(low.t) : null;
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
    const why = { sj: 'Fond meuble (sable, gravier) peu accidenté : habitat de la coquille Saint-Jacques.', homard: 'Fond rocheux et accidenté : failles et trous à crustacés.', poisson: 'Roche avec relief marqué (tombants, têtes) : poste à poissons.' }[p.type];
    const edHtml = ed ? `<div class="card"><b>Mes observations</b> (${fmtDate(ed.last.date)})<br>
        ${ed.last.fond ? `Fond observé : <b>${esc(ed.last.fond)}</b><br>` : ''}
        ${(ed.last.vus || []).length ? `Vu : ${ed.last.vus.map(v => esc(VUS[v] || v)).join(', ')}<br>` : ''}
        ${ed.last.visi ? `Visibilité : ${fr1(ed.last.visi)} m<br>` : ''}${ed.last.prof ? `Profondeur relevée : ${fr1(ed.last.prof)} m<br>` : ''}
        ${ed.last.courant ? `Courant ressenti : ${esc(ed.last.courant)}<br>` : ''}${ed.last.note ? esc(ed.last.note) : ''}
        ${ed.history.length > 1 ? `<div class="small muted">${ed.history.length} observations enregistrées</div>` : ''}</div>` : '';
    openSheet(`<h2>${esc(p.name)}</h2>
      <div>${typeTag}${lvl}${conf}${cur}</div>
      <p class="small">${why}</p>
      ${depthNowHtml(p)}
      <div class="card" id="visi-card"><b>Visibilité estimée</b> : calcul…</div>
      <dl class="kv">
        <dt>Sonde (carte)</dt><dd>médiane ${fr1(p.sond_med)} m, de ${fr1(p.sond_min)} à ${fr1(p.sond_max)} m sous le zéro</dd>
        <dt>Fond</dt><dd>${bottomBar(p.bottom)}</dd>
        <dt>Relief</dt><dd>${Math.round(p.rough * 100)} % de zones rugueuses, pente ${fr1(p.slope)}°</dd>
        <dt>Courant</dt><dd>${currentText(p.vmax)}</dd>
        <dt>Exposition</dt><dd>${exposureText(p)}</dd>
        <dt>Rivage</dt><dd>à ≈ ${p.shore_m} m</dd>
        <dt>Surface</dt><dd>${(p.area / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ha</dd>
      </dl>
      ${edHtml}
      <div class="actions">
        <button class="btn primary" data-act="obs" type="button">Après plongée : mettre à jour</button>
        <button class="btn" data-act="catch" type="button">Ajouter une prise ici</button>
        <a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}" target="_blank" rel="noopener">Itinéraire</a>
      </div>
      <p class="small muted">Zones générées automatiquement à partir des données Shom : à confirmer sur place. Respectez la réglementation locale.</p>`);
    fillVisiCard(p);
    $('#sheet').onclick = e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'obs') obsDialog(id);
      if (a.dataset.act === 'catch') catchDialog({ spot: id });
    };
  }

  let visiToken = 0;
  async function fillVisiCard(p) {
    const token = ++visiToken;
    let wxErr = false;
    try { await Wx.load(); } catch { wxErr = true; }
    const el = $('#visi-card'); if (!el || token !== visiToken) return;
    const now = Date.now(), v = visiAt(p, now);
    const later = [1, 2].map(k => { const v2 = visiAt(p, midnight(ymd(now + k * 24 * H)) + 10 * H); return `${k === 1 ? 'demain' : 'après-demain'} <span style="color:${v2.cat.color}">●</span> ${v2.cat.label}`; });
    el.innerHTML = `<b>Visibilité estimée : <span style="color:${v.cat.color}">${v.cat.label}</span></b> <span class="small muted">(maintenant, ${v.cat.hint})</span>
      <br><span class="small">À 10h : ${later.join(' · ')}</span>
      ${v.factors.length ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${v.factors.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      ${wxErr && !Wx.data ? '<div class="small muted">Météo indisponible : estimation à partir de la marée, de la saison et de vos observations seulement.</div>' : ''}
      <div class="small" id="secchi-line"></div>
      <div class="small muted">Estimation, pas une mesure. Notez la visibilité après chaque plongée : elle sert aussi aux spots voisins pendant quelques jours.</div>`;
    if (!navigator.onLine) return;
    try {
      const s = await secchiAt(p);
      const line = $('#secchi-line'); if (!line || token !== visiToken) return;
      line.innerHTML = s ? `Satellite (Copernicus, maille 1 km) : profondeur de Secchi ≈ <b>${fr1(s.zsd)} m</b> le ${s.day.split('-').reverse().slice(0, 2).join('/')}${s.offshore ? ', mesurée un peu au large' : ''}. Près du bord, l'eau est souvent plus trouble.`
        : 'Satellite : pas de mesure exploitable ces 5 derniers jours (nuages).';
    } catch { }
  }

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
        closeModal(); refreshSpots(); openSpot(id); toast('Observation enregistrée');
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
      <div class="actions"><button class="btn" data-act="edit" type="button">Modifier</button><button class="btn" data-act="catch" type="button">Ajouter une prise ici</button>
      <a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}" target="_blank" rel="noopener">Itinéraire</a></div>`);
    $('#sheet').onclick = e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'edit') newSpotDialog(null, s);
      if (a.dataset.act === 'catch') catchDialog({ spot: s.id });
    };
  }
  function nearestPort(lat, lon) {
    let best = 'cherbourg', bd = 1e12;
    for (const [k, p] of Object.entries(Tides.ports)) { const d = haversine([lat, lon], [p.lat, p.lon]); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function spotName(id) {
    if (!id) return '';
    return S.byId.get(id)?.properties.name || S.myspots.find(x => x.id === id)?.name || '';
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
  function openModal(html, init) {
    const m = $('#modal'), box = $('.modal-box', m);
    box.innerHTML = html; m.classList.remove('hidden'); box.scrollTop = 0;
    box.onclick = e => { if (e.target.closest('[data-close]')) closeModal(); };
    m.onclick = e => { if (e.target === m) closeModal(); };
    if (init) init(box);
  }
  function closeModal() { $('#modal').classList.add('hidden'); $('.modal-box').innerHTML = ''; }

  // ------------------------------------------------------------------ carnet de prises
  const ruleOf = id => S.rules.find(r => r.id === id) || { id, nom: id };
  function catchWarnings(c, excludeId) {
    const r = ruleOf(c.species), w = [];
    if (r.taille_min_cm && c.size && c.size < r.taille_min_cm) w.push(`Sous la taille minimale (${String(r.taille_min_cm).replace('.', ',')} cm${r.mesure ? ', ' + r.mesure : ''}) : à remettre à l'eau.`);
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
  function catchDialog(opts = {}) {
    const ex = opts.edit ? S.catches.find(c => c.id === opts.edit) : null;
    const c = ex ? { ...ex } : { id: uid('prise'), date: Date.now(), species: 'sj', count: 1, size: null, weight: null, spot: opts.spot || null, outing: S.current?.id || null, note: '', photo: null };
    const spotOpts = [...S.myspots.map(s => [s.id, '★ ' + s.name]), ...S.spots.map(f => [f.properties.id, f.properties.name])];
    openModal(`<h2>${ex ? 'Modifier la prise' : 'Nouvelle prise'}</h2>
      <label class="field">Date et heure <input type="datetime-local" id="ca-date" value="${localInputValue(c.date)}"></label>
      <label class="field">Espèce <select id="ca-sp">${S.rules.map(r => `<option value="${esc(r.id)}" ${c.species === r.id ? 'selected' : ''}>${esc(r.nom)}</option>`).join('')}</select></label>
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
      <div id="ca-warn"></div>
      <div id="ca-rule" class="small muted"></div>
      <div class="actions"><button class="btn primary" id="ca-save" type="button">Enregistrer</button>
      ${ex ? '<button class="btn danger" id="ca-del" type="button">Supprimer</button>' : ''}<button class="btn" data-close type="button">Annuler</button></div>`, box => {
      const read = () => ({ ...c, date: fromLocalInput($('#ca-date', box).value) || Date.now(), species: $('#ca-sp', box).value, count: Math.max(1, parseInt($('#ca-n', box).value) || 1), size: parseFloat($('#ca-size', box).value) || null, weight: parseFloat($('#ca-w', box).value) || null, note: $('#ca-note', box).value.trim() });
      const upd = () => {
        const x = read(), r = ruleOf(x.species);
        $('#ca-warn', box).innerHTML = catchWarnings(x, ex?.id).map(w => `<div class="warnbox">${esc(w)}</div>`).join('');
        $('#ca-rule', box).textContent = [r.taille_min_cm ? `Taille min. ${String(r.taille_min_cm).replace('.', ',')} cm` : '', r.quota_jour ? `quota ${r.quota_jour}/jour` : '', r.note || ''].filter(Boolean).join(' · ');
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
        await DB.put('catches', x);
        S.catches = S.catches.filter(y => y.id !== x.id).concat(x);
        closeModal(); renderCarnet(); toast('Prise enregistrée');
        const w = catchWarnings(x, x.id); if (w.length) setTimeout(() => toast(w[0], 5000), 300);
      };
      const del = $('#ca-del', box);
      if (del) del.onclick = async () => {
        if (!confirm('Supprimer cette prise ?')) return;
        await DB.del('catches', c.id); if (c.photo) DB.del('photos', c.photo).catch(() => { });
        S.catches = S.catches.filter(y => y.id !== c.id); closeModal(); renderCarnet();
      };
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
      <span class="small muted">${fmtDT(c.date)}${c.spot ? ' · ' + esc(spotName(c.spot)) : ''}</span>
      ${catchWarnings(c, c.id).length ? '<br><span class="tag warn">À vérifier</span>' : ''}</div></li>`).join('') || '<li class="muted">Le carnet est vide. Ajoutez votre première prise avec « + Prise ».</li>';
    for (const img of $$('img[data-photo]', ul)) { if (img.dataset.photo) photoURL(img.dataset.photo).then(u => { if (u) { img.src = u; img.hidden = false; } }); }
    ul.onclick = e => { const li = e.target.closest('li[data-id]'); if (li) catchDialog({ edit: li.dataset.id }); };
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
  async function startOuting() {
    if (S.current) return;
    if (!navigator.geolocation) return toast('GPS indisponible sur cet appareil');
    S.current = { id: uid('sortie'), start: Date.now(), end: null, track: [], source: 'gps', note: '' };
    await DB.put('outings', S.current);
    S.watchId = navigator.geolocation.watchPosition(p => {
      const pt = [p.coords.latitude, p.coords.longitude, Date.now()];
      const tr = S.current.track, last = tr[tr.length - 1];
      if (!last || haversine(last, pt) > 6 || pt[2] - last[2] > 20000) {
        tr.push(pt);
        if (tr.length % 10 === 0) DB.put('outings', S.current).catch(() => { });
        if (!liveTrack) liveTrack = L.polyline([], { color: '#e8590c', weight: 4 }).addTo(map);
        liveTrack.addLatLng([pt[0], pt[1]]);
        renderCurrent();
      }
    }, e => toast('GPS : ' + e.message), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    try { S.wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
    renderSorties(); toast('Sortie démarrée : gardez l\'app ouverte, écran allumé');
  }
  async function stopOuting() {
    if (!S.current) return;
    if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId);
    S.watchId = null;
    try { await S.wakeLock?.release(); } catch { }
    S.wakeLock = null;
    const o = S.current; o.end = Date.now(); o.dist = trackDistance(o.track); o.spots = visitedSpots(o.track);
    await DB.put('outings', o);
    S.outings = S.outings.filter(x => x.id !== o.id).concat(o);
    S.current = null; if (liveTrack) { map.removeLayer(liveTrack); liveTrack = null; }
    renderSorties(); renderTracks(); toast('Sortie enregistrée');
  }
  function renderCurrent() {
    const el = $('#o-current');
    if (!S.current) { el.innerHTML = '<span class="muted">Aucune sortie en cours.</span>'; $('#o-start').textContent = 'Démarrer une sortie'; return; }
    const o = S.current;
    el.innerHTML = `<b>Sortie en cours</b> depuis ${fmtTime(o.start)} (${fmtDur(Date.now() - o.start)})<br>${o.track.length} points GPS · ${fr1(trackDistance(o.track) / 1000)} km`;
    $('#o-start').textContent = 'Terminer la sortie';
  }
  function renderSorties() {
    renderCurrent();
    const list = [...S.outings].filter(o => o.end).sort((a, b) => b.start - a.start);
    $('#o-list').innerHTML = list.map(o => {
      const n = S.catches.filter(c => c.outing === o.id || (c.date >= o.start && c.date <= o.end + 2 * H)).reduce((a, c) => a + (c.count || 1), 0);
      const names = (o.spots || []).slice(0, 3).map(spotName).filter(Boolean);
      return `<li data-id="${esc(o.id)}"><div class="grow"><b>${fmtDay(o.start)}</b> ${o.name ? '· ' + esc(o.name) : ''}<br>
        <span class="small muted">${fmtTime(o.start)}–${fmtTime(o.end)} · ${fmtDur(o.end - o.start)} · ${fr1((o.dist || 0) / 1000)} km · ${n} prise${n > 1 ? 's' : ''}${o.source === 'gpx' ? ' · GPX' : ''}</span>
        ${names.length ? `<br><span class="small">${names.map(esc).join(', ')}${(o.spots || []).length > 3 ? '…' : ''}</span>` : ''}${o.note ? `<br><span class="small">${esc(o.note)}</span>` : ''}</div>
        <button class="btn" data-act="map" type="button">Carte</button></li>`;
    }).join('') || '<li class="muted">Pas encore de sortie.</li>';
    $('#o-list').onclick = e => {
      const li = e.target.closest('li[data-id]'); if (!li) return;
      const o = S.outings.find(x => x.id === li.dataset.id);
      if (e.target.closest('[data-act=map]')) return showOuting(o);
      outingDialog(o);
    };
  }
  function outingDialog(o) {
    openModal(`<h2>Sortie du ${fmtDate(o.start)}</h2>
      <label class="field">Nom <input type="text" id="ou-name" value="${esc(o.name || '')}" placeholder="ex. Nacqueville, eau claire"></label>
      <label class="field">Notes (visibilité, température, conditions…) <textarea id="ou-note" rows="3" style="font-family:inherit;font-size:16px;min-height:80px">${esc(o.note || '')}</textarea></label>
      <div class="actions"><button class="btn primary" id="ou-save" type="button">Enregistrer</button><button class="btn" id="ou-map" type="button">Voir sur la carte</button>
      <button class="btn danger" id="ou-del" type="button">Supprimer</button><button class="btn" data-close type="button">Fermer</button></div>`, box => {
      $('#ou-save', box).onclick = async () => { o.name = $('#ou-name', box).value.trim(); o.note = $('#ou-note', box).value.trim(); await DB.put('outings', o); closeModal(); renderSorties(); };
      $('#ou-map', box).onclick = () => { closeModal(); showOuting(o); };
      $('#ou-del', box).onclick = async () => { if (!confirm('Supprimer cette sortie ?')) return; await DB.del('outings', o.id); S.outings = S.outings.filter(x => x.id !== o.id); closeModal(); renderSorties(); renderTracks(); };
    });
  }
  function renderTracks() {
    tracksLayer.clearLayers();
    for (const o of S.outings) if (o.track?.length > 1) L.polyline(o.track.map(p => [p[0], p[1]]), { color: '#e8590c', weight: 3, opacity: 0.8 }).bindPopup(`Sortie du ${fmtDate(o.start)}${o.name ? ' – ' + esc(o.name) : ''}`).addTo(tracksLayer);
  }
  function showOuting(o) {
    if (!o?.track?.length) return toast('Pas de trace GPS pour cette sortie');
    if (!S.settings.overlays.includes('tracks')) { S.settings.overlays.push('tracks'); applyLayers(); }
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
    renderSorties(); renderTracks(); toast(`Sortie importée : ${fr1(o.dist / 1000)} km, ${o.spots.length} spot(s) traversé(s)`);
  }

  // ------------------------------------------------------------------ conseil
  function fillDays() {
    const sel = $('#c-day'); const now = Date.now();
    sel.innerHTML = [0, 1, 2].map(k => { const d = ymd(now + k * 24 * H); const label = k === 0 ? "Aujourd'hui" : k === 1 ? 'Demain' : fmtDay(midnight(d) + 12 * H); return `<option value="${d}">${label}</option>`; }).join('');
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
  async function runConseil() {
    const day = $('#c-day').value, slot = $('#c-slot').value, type = $('#c-type').value, level = $('#c-level').value;
    const st = $('#c-status'); st.textContent = 'Récupération de la météo…';
    $('#c-results').innerHTML = '';
    let wxOk = true;
    try { await Wx.load(); } catch (e) { wxOk = false; }
    st.textContent = wxOk ? (Wx.stale ? `Météo hors ligne (données du ${fmtDT(Wx.at)}).` : `Météo AROME (Météo-France via Open-Meteo), mise à jour ${fmtTime(Wx.at)}.`) : 'Météo indisponible : classement sur la marée et le relief seulement.';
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
    const cands = S.spots.map(f => f.properties).filter(p => p.type === type && LV_ORDER.indexOf(p.level) <= lvIdx);
    const results = [];
    for (const p of cands) {
      const sun = Wx.sun(p.sector, a) || { rise: a + 8.5 * H, set: a + 17.5 * H };
      let t0 = sun.rise + 30 * 60000, t1 = sun.set - 30 * 60000;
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
      chips.push(`<span class="tag ${b.curPen > 0.3 ? 'warn' : ''}">Courant ≈ ${fr1(b.cur)} nd</span>`);
      chips.push(`<span class="tag ${b.vis.cat.cls}">Visibilité estimée : ${b.vis.cat.label}</span>`);
      const ed = S.edits.get(p.id); if (ed) chips.push(`<span class="tag ok">Vérifié${ed.last.visi ? ` · visi ${fr1(ed.last.visi)} m` : ''}</span>`);
      return `<li data-id="${esc(p.id)}"><div class="head"><span class="score">${Math.round(b.score)}</span><div><b>${esc(p.name)}</b><br>
        <span class="small">Meilleur créneau <b>${fmtTime(r.w0)}–${fmtTime(r.w1)}</b> · ${LEVEL[p.level]}</span></div></div>
        <div class="why">${chips.join('')}</div>
        <div class="actions"><button class="btn" data-act="map" type="button">Voir sur la carte</button></div></li>`;
    }).join('') || `<li>Aucun spot adapté sur ce créneau. Essayez un autre jour, un autre créneau ou un autre niveau.</li>`;
    $('#c-results').onclick = e => {
      const li = e.target.closest('li[data-id]'); if (!li || !e.target.closest('[data-act=map]')) return;
      const f = S.byId.get(li.dataset.id);
      showView('v-carte');
      if (!S.settings.overlays.includes('spots')) { S.settings.overlays.push('spots'); applyLayers(); }
      S.filters.types.add(f.properties.type); S.filters.levels.add(f.properties.level); buildFilters(); refreshSpots();
      map.fitBounds(L.geoJSON(f).getBounds(), { maxZoom: 16, padding: [40, 40] });
      openSpot(f.properties.id);
    };
    void rule;
  }

  // ------------------------------------------------------------------ réglages, sauvegarde
  function renderSettings() {
    $('#s-level').value = S.settings.level;
    $('#s-rules').value = JSON.stringify(S.rules, null, 1);
    $('#s-about').innerHTML = `
      <p><b>Spots</b> : générés automatiquement en croisant la carte des natures de fond au 1/50 000 et le relief Litto3D Normandie (lidar 2016-2018, maille 5 m) du Shom. Saint-Jacques = fond meuble peu accidenté de 0,5 à 14 m sous le zéro ; homard = roche accidentée de 0 à 10 m ; poisson = roche avec relief de 1 à 15 m. Les zones de cultures marines (+150 m), la rade de Cherbourg, les passes et les zones où la pêche ou la plongée sont interdites sont exclues. Un trait pointillé signale un fond déduit seulement du relief, à vérifier en plongée.</p>
      <p><b>Marée</b> : prédictions calculées à partir de trois ans d'observations des marégraphes de Cherbourg, Diélette et Brest (Shom, réseau REFMAR), et des corrections de ports rattachés pour Omonville, Barfleur et Saint-Vaast. Écart typique de quelques minutes et ±15 cm avec l'annuaire officiel ; Goury est approximatif. Valable jusqu'à fin 2029. ${esc(Tides.note)}</p>
      <p><b>Météo</b> : modèle AROME de Météo-France et modèles de vagues, via Open-Meteo.</p>
      <p><b>Visibilité estimée</b> : aucune prévision de visibilité n'existe. L'app l'estime à partir de la houle des 72 h passées sur le spot (selon son exposition, sa profondeur et son fond), de la pluie des 48 h, du coefficient et de la saison du plancton, puis la corrige avec vos observations récentes (même spot ou spots à moins de quelques km, sur 4 jours). La couche « Transparence de l'eau (satellite) » montre la profondeur de Secchi mesurée par satellite (Copernicus Marine, maille 1 km, image de la veille, souvent masquée par les nuages) : jaune = eau claire, violet = eau trouble.</p>
      <p><b>Licences</b> : natures de fond, Litto3D, limite terre-mer, références altimétriques, réglementation © Shom, Licence Ouverte 2.0 ; épaves et câbles © Shom, CC BY-SA 4.0 ; transparence satellite : E.U. Copernicus Marine Service Information ; fonds de carte © IGN, © contributeurs OpenStreetMap ; balisage © OpenSeaMap ; Leaflet (BSD-2).</p>
      <p class="muted">Ne pas utiliser pour la navigation. La réglementation (tailles, quotas, périodes, zones) évolue : vérifiez-la auprès de la DDTM de la Manche.</p>`;
  }
  async function exportAll() {
    const out = { app: 'spots-chasse', version: 1, date: new Date().toISOString() };
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots']) out[s] = await DB.all(s);
    const photos = await DB.all('photos');
    out.photos = await Promise.all(photos.map(p => new Promise(res => { const r = new FileReader(); r.onload = () => res({ id: p.id, data: r.result }); r.readAsDataURL(p.blob); })));
    download(`spots-chasse-sauvegarde-${ymd(Date.now())}.json`, JSON.stringify(out));
  }
  function exportCSV() {
    const rows = [['date', 'heure', 'espece', 'nombre', 'taille_cm', 'poids_g', 'spot', 'note']];
    for (const c of [...S.catches].sort((a, b) => a.date - b.date)) rows.push([fmtDate(c.date), fmtTime(c.date), ruleOf(c.species).nom, c.count || 1, c.size ?? '', c.weight ?? '', spotName(c.spot), c.note || '']);
    download(`prises-${ymd(Date.now())}.csv`, rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
  }
  async function importAll(file) {
    let d; try { d = JSON.parse(await file.text()); } catch { return toast('Fichier illisible'); }
    if (d.app !== 'spots-chasse') return toast('Ce fichier n\'est pas une sauvegarde de l\'app');
    if (!confirm('Remplacer les données de ce téléphone par celles de la sauvegarde ?')) return;
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots', 'photos']) await DB.clear(s);
    for (const s of ['kv', 'catches', 'outings', 'edits', 'myspots']) for (const v of d[s] || []) await DB.put(s, v);
    for (const p of d.photos || []) { const blob = await (await fetch(p.data)).blob(); await DB.put('photos', { id: p.id, blob }); }
    toast('Sauvegarde importée'); setTimeout(() => location.reload(), 800);
  }

  // ------------------------------------------------------------------ navigation
  function showView(id) {
    $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
    $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
    if (id === 'v-carte') setTimeout(() => map.invalidateSize(), 50);
    if (id === 'v-carnet') renderCarnet();
    if (id === 'v-sorties') renderSorties();
    if (id === 'v-reglages') renderSettings();
    if (id === 'v-conseil' && !$('#c-results').children.length) runConseil();
  }

  // ------------------------------------------------------------------ démarrage
  async function boot() {
    initMap();
    $('#tabs').onclick = e => { const b = e.target.closest('button[data-view]'); if (b) showView(b.dataset.view); };
    $('#btn-settings').onclick = () => showView('v-reglages');
    try {
      S.settings = { ...S.settings, ...(await kvGet('settings', {})) };
      S.rules = await kvGet('rules', DEFAULT_RULES);
      const fl = await kvGet('filters', null);
      if (fl) { S.filters.types = new Set(fl.types); S.filters.levels = new Set(fl.levels); S.filters.shallow = !!fl.shallow; S.filters.verified = !!fl.verified; }
      for (const e of await DB.all('edits')) S.edits.set(e.id, e);
      S.myspots = await DB.all('myspots');
      S.catches = await DB.all('catches');
      S.outings = await DB.all('outings');
      const unfinished = S.outings.find(o => !o.end);
      if (unfinished) { unfinished.end = unfinished.track.length ? unfinished.track[unfinished.track.length - 1][2] : unfinished.start; unfinished.dist = trackDistance(unfinished.track); unfinished.spots = visitedSpots(unfinished.track); DB.put('outings', unfinished); }
    } catch (e) { toast('Stockage local indisponible : vos données ne seront pas conservées'); }
    $('#c-level').value = S.settings.level;
    applyLayers();
    const [spots, tides, zones, epaves, cables] = await Promise.all(['data/spots.geojson', 'data/tides.json', 'data/zones.geojson', 'data/epaves.geojson', 'data/cables.geojson'].map(u => fetch(u).then(r => r.json())));
    Tides.init(tides);
    S.spots = spots.features;
    for (const f of S.spots) { f.properties.sector = sectorOf(f.properties.lat, f.properties.lon); S.byId.set(f.properties.id, f); }
    zonesLayer.addData(zones); epavesLayer.addData(epaves); cablesLayer.addData(cables);
    buildFilters(); refreshSpots(); renderMySpots(); renderTracks(); fillDays(); renderCurrent();
    $('#c-go').onclick = runConseil;
    $('#c-level').onchange = () => { S.settings.level = $('#c-level').value; kvSet('settings', S.settings); };
    $('#k-add').onclick = () => catchDialog();
    $('#o-start').onclick = () => S.current ? stopOuting() : startOuting();
    $('#o-gpx').onchange = e => { const f = e.target.files[0]; if (f) importGPX(f); e.target.value = ''; };
    $('#s-level').onchange = e => { S.settings.level = e.target.value; $('#c-level').value = e.target.value; kvSet('settings', S.settings); };
    $('#s-export').onclick = exportAll;
    $('#s-csv').onclick = exportCSV;
    $('#s-import').onchange = e => { const f = e.target.files[0]; if (f) importAll(f); e.target.value = ''; };
    $('#s-rules-save').onclick = async () => {
      try { const r = JSON.parse($('#s-rules').value); if (!Array.isArray(r) || !r.every(x => x.id && x.nom)) throw 0; S.rules = r; await kvSet('rules', r); toast('Règles enregistrées'); }
      catch { toast('Format invalide : chaque règle doit avoir au moins « id » et « nom »'); }
    };
    $('#s-rules-reset').onclick = async () => { S.rules = DEFAULT_RULES; await kvSet('rules', DEFAULT_RULES); renderSettings(); toast('Règles par défaut rétablies'); };
    $('#s-wipe').onclick = async () => {
      if (!confirm('Effacer définitivement prises, sorties, spots et observations de ce téléphone ?')) return;
      for (const s of DB.STORES) await DB.clear(s);
      localStorage.clear(); location.reload();
    };
    document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && S.current && !S.wakeLock) { try { S.wakeLock = await navigator.wakeLock?.request('screen'); } catch { } } });
    setInterval(() => { if (S.current) renderCurrent(); }, 30000);
  }

  // hors ligne / installation
  const net = () => $('#net').classList.toggle('hidden', navigator.onLine);
  addEventListener('online', net); addEventListener('offline', net); net();
  let installEvt = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#btn-install').classList.remove('hidden'); });
  $('#btn-install').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btn-install').classList.add('hidden'); };
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });

  // exposé pour les tests
  window.__app = { S, Tides, Wx, scoreAt, visiAt, sectorOf, seasonState, catchWarnings, runConseil, openSpot, showView };
  boot().catch(e => { console.error(e); toast('Erreur au démarrage : ' + e.message, 8000); });
})();
