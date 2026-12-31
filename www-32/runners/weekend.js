/* Généré par scripts/build-www.mjs : runners/amorce.js, core.js et runners/weekend.js. Ne pas modifier ici. */
const VERSION_APK = 32;
function CODE_APK() {
const VERSION_ALERTES = 32;
/* Spots chasse – cœur de calcul commun à l'app, au service worker et à la tâche de fond Android :
 * marée, courants (atlas Shom), météo, visibilité estimée, score des spots, meilleurs créneaux du week-end.
 * Aucune dépendance au DOM ; fonctionne aussi sans Intl ni atob (moteur JavaScript de la tâche de fond). */
'use strict';
(() => {
  const G = typeof self !== 'undefined' ? self : globalThis;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TZ = 'Europe/Paris';
  const H = 3600000;
  const HAS_INTL = (() => { try { return typeof Intl !== 'undefined' && new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit' }).format(0).length > 0; } catch { return false; } })();
  const pad2 = n => String(n).padStart(2, '0');
  const fr1 = v => (v == null || isNaN(v)) ? '–' : String(Math.round(v * 10) / 10).replace('.', ',');
  function parisOffset(ms) { // sans Intl : heure d'été européenne, du dernier dimanche de mars au dernier dimanche d'octobre à 01:00 UTC
    const y = new Date(ms).getUTCFullYear();
    const lastSunday = m => { const d = new Date(Date.UTC(y, m + 1, 0)); return Date.UTC(y, m, d.getUTCDate() - d.getUTCDay(), 1); };
    return ms >= lastSunday(2) && ms < lastSunday(9) ? 120 : 60;
  }
  function b64bytes(s) { // base64 -> Uint8Array (avec ou sans atob)
    if (typeof atob === 'function') { const bin = atob(s), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }
    const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', L = new Uint8Array(256);
    for (let i = 0; i < 64; i++) L[T.charCodeAt(i)] = i;
    const n = s.replace(/=+$/, '').length, out = new Uint8Array(Math.floor(n * 3 / 4));
    for (let i = 0, o = 0; i < n; i += 4) {
      const v = (L[s.charCodeAt(i)] << 18) | (L[s.charCodeAt(i + 1)] << 12) | ((L[s.charCodeAt(i + 2)] || 0) << 6) | (L[s.charCodeAt(i + 3)] || 0);
      if (o < out.length) out[o++] = (v >> 16) & 255; if (o < out.length) out[o++] = (v >> 8) & 255; if (o < out.length) out[o++] = v & 255;
    }
    return out;
  }
  const tzMemo = new Map();
  function tzOffset(ms) { // décalage de Paris (min) : constant dans une heure UTC, donc gardé en mémoire (Intl prenait 80 % du temps de calcul des notes)
    if (!HAS_INTL) return parisOffset(ms);
    const k = Math.floor(ms / H), v = tzMemo.get(k); if (v !== undefined) return v;
    if (tzMemo.size > 20000) tzMemo.clear();
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
    const o = Math.round((Date.UTC(+p.year, p.month - 1, +p.day, p.hour % 24, +p.minute, +p.second) - ms) / 60000);
    tzMemo.set(k, o); return o;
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
  const mmdd = ms => ymd(ms).slice(5);
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const local = ms => new Date(ms + tzOffset(ms) * 60000);
  const fmtTime = ms => { const d = local(ms); return pad2(d.getUTCHours()) + 'h' + pad2(d.getUTCMinutes()); };
  const weekday = ms => JOURS[local(ms).getUTCDay()];
  function haversine(a, b) { // [lat, lon] -> m
    const R = 6371000, r = Math.PI / 180;
    const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  const DIRS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const DIRS8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const dirName = deg => DIRS16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  const LEVEL = { debutant: 'Débutant', intermediaire: 'Intermédiaire', confirme: 'Confirmé' };
  const LV_ORDER = ['debutant', 'intermediaire', 'confirme'];
  const TYPE_LABEL = { sj: 'Saint-Jacques', homard: 'homard', poisson: 'poisson' };

  async function getJSON(url) { // fetch du navigateur ou de la tâche de fond Android (Response réduite)
    const r = await fetch(url);
    if (r.ok === false || (typeof r.status === 'number' && r.status >= 400)) throw new Error('HTTP ' + r.status + ' ' + url.split('?')[0]);
    return typeof r.json === 'function' ? r.json() : JSON.parse(await r.text());
  }

  // ------------------------------------------------------------------ marée
  const Tides = {
    init(t) {
      this.t0 = Date.parse(t.start); this.step = t.step_min * 60000; this.note = t.note; this.ports = {};
      for (const [k, p] of Object.entries(t.ports)) {
        this.ports[k] = { ...p, data: undefined, h: new Int16Array(b64bytes(p.data).buffer) };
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
    coefLow(ms) { // coefficient d'une basse mer : celui de la pleine mer de Brest qui la précède (8,6 à 12,2 h plus tôt selon le port), celui qui explique le mieux sa hauteur
      const target = (ms - 6 * H - this.c0) / 60000; let lo = 0, hi = this.coef.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.coef[m][0] <= target) lo = m; else hi = m - 1; }
      const d = target - this.coef[lo][0]; return d >= 0 && d < 9 * 60 ? this.coef[lo][1] : null;
    },
    nextLow(port, ms) {
      const ex = this.extremes(port, ms, ms + 26 * H).filter(e => e.type === 'BM');
      return ex[0] || null;
    },
  };


  // ------------------------------------------------------------------ courants (atlas Shom, PM Cherbourg ± 6 h)
  const Cur = {
    ready: false,
    init(c) {
      this.uv = new Int16Array(b64bytes(c.uv_cms).buffer);
      [this.np, this.nc, this.nt] = c.shape;
      this.pts = c.pts; this.min = c.minutes; this.coefs = c.coefs; this.step = c.minutes[1] - c.minutes[0];
      this.vmax95 = new Float32Array(this.np);
      for (let k = 0; k < this.np; k++) {
        let m = 0;
        for (let t = 0; t < this.nt; t++) { const o = ((k * this.nc + 1) * this.nt + t) * 2; m = Math.max(m, Math.hypot(this.uv[o], this.uv[o + 1])); }
        this.vmax95[k] = m / 100 * 1.94384;
      }
      this._pm = null; this.ready = true;
    },
    pm() { // pleines mers de Cherbourg et coefficients, calculés une fois
      if (!this._pm) {
        const ex = Tides.extremes('cherbourg', Tides.t0 + 3 * H, Tides.end - 3 * H).filter(e => e.type === 'PM');
        this._pm = ex.map(e => e.t); this._pc = ex.map(e => Tides.coefAt(e.t) ?? 70);
      }
      return this._pm;
    },
    nearest(lat, lon) {
      let best = -1, bd = 1e12; const cl = Math.cos(lat * Math.PI / 180);
      for (let k = 0; k < this.np; k++) {
        const dy = (this.pts[k][0] - lat) * 111.2, dx = (this.pts[k][1] - lon) * 111.2 * cl, d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = k; }
      }
      return [best, Math.sqrt(bd)];
    },
    link(p) { // point d'atlas le plus proche et facteur ramenant la force du courant à celle du spot (vitesse max Shom)
      if (p._cp != null) return;
      const [k, d] = this.nearest(p.lat, p.lon); p._cp = k; p._cd = d;
      const vm = this.vmax95[k];
      p._ck = p.vmax != null && vm > 0.3 ? clamp(p.vmax / vm, 0.1, 1.5) : 1;
    },
    when(ms) { // position dans l'atlas : écart à la pleine mer de Cherbourg la plus proche et coefficient
      if (!this.ready) return null;
      const pm = this.pm(); if (!pm.length) return null;
      let lo = 0, hi = pm.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (pm[m] < ms) lo = m + 1; else hi = m; }
      let i = lo; if (i > 0 && Math.abs(pm[i - 1] - ms) < Math.abs(pm[i] - ms)) i--;
      if (Math.abs(pm[i] - ms) > 8 * H) return null;
      const dt = clamp((ms - pm[i]) / 60000, this.min[0], this.min[this.nt - 1]);
      const coef = this._pc[i];
      const f = (dt - this.min[0]) / this.step, i0 = Math.min(this.nt - 2, Math.floor(f));
      return { dt, coef, pmT: pm[i], i0, fr: f - i0, w: (clamp(coef, 20, 120) - this.coefs[0]) / (this.coefs[1] - this.coefs[0]) };
    },
    uvK(k, q) { // courant brut de l'atlas au point k (cm/s)
      const uv = this.uv, nc = this.nc, nt = this.nt, i0 = q.i0, fr = q.fr;
      const g = (c, comp) => uv[((k * nc + c) * nt + i0) * 2 + comp] * (1 - fr) + uv[((k * nc + c) * nt + i0 + 1) * 2 + comp] * fr;
      return [g(0, 0) + (g(1, 0) - g(0, 0)) * q.w, g(0, 1) + (g(1, 1) - g(0, 1)) * q.w];
    },
    at(p, ms) {
      const q = this.when(ms); if (!q) return null;
      this.link(p);
      const [u, v] = this.uvK(p._cp, q);
      return { kn: Math.hypot(u, v) / 100 * 1.94384 * p._ck, dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, dt: q.dt, coef: q.coef };
    },
    frame(ms) { // tous les points de l'atlas à l'instant ms (animation) : vitesse en nœuds et direction (vers)
      const q = this.when(ms); if (!q) return null;
      const kn = new Float32Array(this.np), dir = new Float32Array(this.np);
      for (let k = 0; k < this.np; k++) {
        const [u, v] = this.uvK(k, q);
        kn[k] = Math.hypot(u, v) / 100 * 1.94384; dir[k] = (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
      }
      return { kn, dir, dt: q.dt, coef: q.coef, pmT: q.pmT };
    },
    series(p, a, b, stepMin = 10) {
      const out = [];
      for (let t = a; t <= b; t += stepMin * 60000) { const c = this.at(p, t); if (c) out.push({ t, ...c }); }
      return out;
    },
    slacks(ser) { // minima nets du courant (étales ou courant le plus faible)
      const out = [];
      for (let i = 1; i < ser.length - 1; i++) {
        const s = ser[i];
        if (!(s.kn <= ser[i - 1].kn && s.kn < ser[i + 1].kn)) continue;
        let l = 0, r = 0;
        for (let j = Math.max(0, i - 24); j < i; j++) l = Math.max(l, ser[j].kn);
        for (let j = i + 1; j < Math.min(ser.length, i + 25); j++) r = Math.max(r, ser[j].kn);
        if (s.kn < 0.3 || s.kn < 0.55 * Math.min(l || 9, r || 9)) out.push(s);
      }
      return out;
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
    { id: 'rozel', name: 'Le Rozel – Carteret', lat: 49.44, lon: -1.90 },
    { id: 'portbail', name: 'Portbail – Saint-Germain-sur-Ay', lat: 49.28, lon: -1.80 },
    { id: 'utah', name: 'Saint-Marcouf – Utah Beach', lat: 49.46, lon: -1.12 },
  ];
  function sectorOf(lat, lon) {
    if (lon > -1.45 && lat < 49.515) return 'utah';            // côte est au sud de Quinéville, îles Saint-Marcouf
    if (lon < -1.55 && lat < 49.36) return 'portbail';         // côte ouest au sud de Carteret
    if (lon < -1.55 && lat < 49.505) return 'rozel';           // côte ouest, de Sciotot au cap de Carteret
    if (lon < -1.80 && lat < 49.665) return 'vauville';
    if (lon < -1.88) return 'hague_o';
    if (lon < -1.76) return 'hague_n';
    if (lon < -1.60) return 'nacq';
    if (lon < -1.40) return 'levi';
    return lat >= 49.685 ? 'gatt' : 'vaast';
  }
  const WX_MODELS = ['meteofrance_seamless', 'ecmwf_ifs025'], WX_DAYS = 7;
  const WX_LOAD = WX_DAYS + 2; // jours demandés : aujourd'hui en heure GMT (encore hier jusqu'à 1 h ou 2 h du matin), puis 7 jours entiers
  const Wx = {
    data: null, at: 0,
    load(force) {
      if (!force && this.data && Date.now() - this.at < 45 * 60000) return Promise.resolve(this.data);
      if (!this.pending) this.pending = this._load().finally(() => { this.pending = null; });
      return this.pending;
    },
    async _load() {
      const lat = SECTORS.map(s => s.lat).join(','), lon = SECTORS.map(s => s.lon).join(',');
      // Météo-France (AROME puis ARPEGE, environ 4 jours), complété par ECMWF au-delà
      const fu = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,temperature_2m,weather_code&daily=sunrise,sunset&models=${WX_MODELS.join(',')}&timezone=GMT&timeformat=unixtime&past_days=6&forecast_days=${WX_LOAD}&wind_speed_unit=kmh`;
      const mu = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&hourly=wave_height,wave_direction,wave_period,sea_surface_temperature&timezone=GMT&timeformat=unixtime&past_days=7&forecast_days=${WX_LOAD}`;
      const pick = (h, k) => { // variable d'un modèle, ou fusion des modèles demandés (le premier qui a une valeur)
        if (!h) return [];
        if (h[k]) return h[k];
        const arrs = WX_MODELS.map(m => h[k + '_' + m]).filter(Boolean);
        if (!arrs.length) return [];
        return arrs[0].map((v, i) => { for (const a of arrs) if (a[i] != null) return a[i]; return null; });
      };
      const vent = h => { // vent, direction et rafales pris dans le même modèle : mélangés, ils se contredisent (6 km/h de vent avec 50 de rafales)
        const K = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'], one = K.map(k => pick(h, k)), ms = WX_MODELS.map(m => K.map(k => h?.[k + '_' + m])).filter(a => a.every(Boolean));
        if (ms.length > 1) one[0].forEach((_, i) => { const a = ms.find(a => a.every(v => v[i] != null)); if (a) a.forEach((v, j) => { one[j][i] = v[i]; }); });
        return one;
      };
      try {
        const [fr, mr] = await Promise.all([getJSON(fu), getJSON(mu)]);
        const fa = Array.isArray(fr) ? fr : [fr], ma = Array.isArray(mr) ? mr : [mr];
        const data = {};
        SECTORS.forEach((s, i) => {
          const f = fa[i] || {}, m = ma[i] || {}, fh = f.hourly, fd = f.daily, [ws, wd, wg] = vent(fh);
          data[s.id] = {
            t: (fh?.time || []).map(x => x * 1000), ws, wd, wg,
            pr: pick(fh, 'precipitation'), t2: pick(fh, 'temperature_2m'), wc: pick(fh, 'weather_code'),
            rise: pick(fd, 'sunrise').map(x => x * 1000), set: pick(fd, 'sunset').map(x => x * 1000),
            mt: (m.hourly?.time || []).map(x => x * 1000), hs: m.hourly?.wave_height || [], hd: m.hourly?.wave_direction || [], tp: m.hourly?.wave_period || [], sst: m.hourly?.sea_surface_temperature || [],
          };
        });
        this.data = data; this.at = Date.now();
        try { if (typeof localStorage !== 'undefined') localStorage.setItem('wx', JSON.stringify({ at: this.at, data })); } catch { }
        return data;
      } catch (e) {
        try {
          const c = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('wx') || 'null') : null;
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
        ws: i >= 0 ? d.ws[i] : null, wd: i >= 0 ? d.wd[i] : null, wg: i >= 0 ? d.wg[i] : null, pr: i >= 0 ? d.pr[i] : null, t2: i >= 0 ? d.t2[i] : null, wc: i >= 0 && d.wc ? d.wc[i] : null,
        hs: j >= 0 ? d.hs[j] : null, hd: j >= 0 ? d.hd[j] : null, tp: j >= 0 ? d.tp[j] : null, sst: j >= 0 ? d.sst[j] : null,
      };
    },
    hasDay(dayStr) { // prévision de vent disponible pour ce jour (créneaux de jour)
      const d = this.data && Object.values(this.data)[0]; if (!d || !d.t.length) return false;
      const a = midnight(dayStr) + 9 * H; let n = 0;
      for (let t = a; t <= a + 8 * H; t += H) { const i = this.idx(d.t, t); if (i >= 0 && d.ws[i] != null) n++; }
      return n >= 6;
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
  function nearbyObs(p, ms, ctx) { // dernière visibilité notée sur ce spot ou un spot voisin (< 4 j)
    let best = null;
    if (!ctx?.edits) return null;
    for (const [id, e] of ctx.edits) {
      const f = ctx.byId.get(id); if (!f) continue;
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
  function visiModel(p, ms) { // estimation par la météo, la marée et la saison seules (indice 0-100)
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
    return { idx: 100 * (1 - swellPen) * (1 - rainPen) * (1 - coefPen) * (1 - bloom), factors, wx: !!d };
  }
  function visiAt(p, ms, ctx) {
    const m = visiModel(p, ms), factors = m.factors;
    let idx = m.idx;
    // clarté mesurée par satellite (profondeur de Secchi), prolongée jusqu'à l'heure dite par l'évolution du modèle
    const sat = Sat.reading(p, ms);
    if (sat) {
      if (!p._sm || p._sm.t !== sat.t || p._sm.at !== Wx.at) p._sm = { t: sat.t, at: Wx.at, idx: visiModel(p, sat.t).idx };
      const ageH = Math.max(0, (ms - sat.t) / H);
      const w = 0.85 * Math.exp(-ageH / 96) * (sat.gapfree ? 0.6 : 1) * (sat.dist > 2000 ? 0.75 : 1);
      sat.vis = sat.zsd * Sat.k;
      const idxSat = clamp(visToIdx(sat.vis) + (m.idx - p._sm.idx), 0, 100);
      idx = idx * (1 - w) + idxSat * w;
      sat.w = w;
      factors.unshift(`satellite : eau claire jusqu'à ${fr1(sat.zsd)} m (Secchi) ${ageText(sat.t, ms)}${sat.dist >= 500 ? `, à ${fr1(sat.dist / 1000)} km` : ''}${sat.gapfree ? ' (image comblée)' : ''}`);
    }
    const obs = nearbyObs(p, ms, ctx);
    if (obs) {
      idx = idx * (1 - obs.w) + visToIdx(obs.visi) * obs.w;
      factors.unshift(`votre observation : ${fr1(obs.visi)} m ${ageText(obs.date, ms)}${obs.name !== p.name ? ` (${obs.name})` : ''}`);
    }
    return { idx, cat: visCat(idx), m: idxToVis(idx), factors, wx: m.wx, obs, sat };
  }
  // ------------------------------------------------------------------ clarté satellite (Copernicus, calculée chaque jour par GitHub)
  const Sat = {
    data: null, days: [], layers: [], k: 0.6, kN: 0,
    init(j) {
      this.data = j && j.spots ? j : null;
      this.days = (j?.days || []).map(d => Date.parse(d + 'T12:00:00Z'));
      this.layers = j?.layers || [];
    },
    reading(p, ms) { // lecture la plus récente avant l'heure dite (6 jours au plus)
      const r = this.data?.spots?.[p.id]; if (!r) return null;
      for (const [di, z, dh, li] of r) {
        const t = this.days[di];
        if (t == null || t > ms + 6 * H) continue;
        if (ms - t > 5 * 24 * H) return null;
        const L = this.layers[li] || {};
        return { t, zsd: z / 10, dist: dh * 100, gapfree: !!L.gapfree, res: L.res_km };
      }
      return null;
    },
  };
  function idxToVis(idx) { // indice -> visibilité horizontale approchée (m), inverse de visToIdx
    const X = [0, 1.5, 3, 5, 8], Y = [5, 28, 48, 70, 95];
    if (idx <= Y[0]) return 0.5;
    if (idx >= 95) return 8;
    let k = 0; while (idx > Y[k + 1]) k++;
    return Math.max(0.5, X[k] + (X[k + 1] - X[k]) * (idx - Y[k]) / (Y[k + 1] - Y[k]));
  }
  const visTxt = m => m >= 8 ? 'plus de 8 m' : `≈ ${fr1(Math.round(m * 2) / 2)} m`;

  // ------------------------------------------------------------------ gisements de Saint-Jacques, ouverts ou fermés (data/gisements.json, rafraîchi en ligne)
  // Fermé aux bateaux de pêche, fermé aussi à la pêche de loisir, à pied comme en apnée (code rural et de la pêche maritime, art. R. 921-84).
  const Gis = {
    d: null, z: {},
    init(j) {
      if (!j || !j.zones) return false;
      this.d = j; this.z = {};
      for (const k of Object.keys(j.zones)) { const v = j.zones[k]; this.z[k] = { ...v, id: k, t0: midnight(v.du), t1: midnight(v.au) + 24 * H, tx: v.doute ? midnight(v.doute) : Infinity, tf: v.fin ? midnight(v.fin) + 24 * H : Infinity }; }   // fin : dernier jour ouvert, quand la fermeture est annoncée
      return true;
    },
    of(lat, lon) { // baie de Seine au sud puis au nord du parallèle 49°32' N, côte ouest, côte nord
      if (lon > -1.35 && lat < 49 + 32 / 60) return 'b1s';
      if (lon > -1.3 && lat < 49.7) return 'b1n';
      return lon < -1.93 || (lon < -1.75 && lat < 49.68) || (lon < -1.5 && lat < 49.6) ? 'ouest' : 'nord';
    },
    tag(p) { if (p.type === 'sj') p.gis = this.of(p.lat, p.lon); return p; },
    state(id, ms) { // s : 'ouvert', 'ferme' ou 'inconnu' (saison pas encore publiée) ; avant : ouverture à venir ; doute : fermeture anticipée possible
      const z = this.z[id];
      if (!z || ms >= z.t1) return { s: 'inconnu', z };
      if (z.ferme || ms < z.t0 || ms >= z.tf) return { s: 'ferme', z, avant: !z.ferme && ms < z.t0 };
      return { s: 'ouvert', z, doute: ms >= z.tx && z.tf === Infinity };
    },
  };

  const LV = { debutant: { lo: 1.5, hi: 6, hs: 0.5, cur: 1.0 }, intermediaire: { lo: 2, hi: 10, hs: 0.8, cur: 2.0 }, confirme: { lo: 2.5, hi: 15, hs: 1.2, cur: 3.5 } };
  function scoreAt(spot, ms, level, ctx) {
    const L = LV[level];
    if (spot.gis && Gis.state(spot.gis, ms).s === 'ferme') return null;   // Saint-Jacques : gisement fermé à la pêche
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
    const cc = Cur.at(spot, ms);
    const cur = cc ? cc.kn : spot.vmax * clamp(coef / 95, 0.35, 1.25);
    const curPen = clamp((cur - L.cur) / L.cur, 0, 1);
    const vis = visiAt(spot, ms, ctx);
    let score = 100 * depthS * (1 - windPen) * (1 - wavePen) * (1 - curPen) * (0.5 + 0.5 * vis.idx / 100)
      * (1 - 0.12 * o * clamp((w.ws ?? 10) / 20, 0, 1)) * (1 - 0.04 * clamp(cur, 0, 3));
    const ed = ctx?.edits?.get(spot.id)?.last;
    if (ed) {
      if (spot.type === 'sj' && ['roche'].includes(ed.fond)) score *= 0.3;
      if (spot.type !== 'sj' && ['sable', 'vase'].includes(ed.fond)) score *= 0.4;
      const want = { sj: ['sj'], homard: ['homard', 'tourteau', 'araignee', 'etrille'], poisson: ['bar', 'lieu', 'vieille', 'poissons'] }[spot.type];
      if ((ed.vus || []).some(v => want.includes(v))) score = Math.min(100, score * 1.15);
    }
    if (spot.chenal_m === 0) score *= 0.5; // dans un chenal ou une zone portuaire : passage de bateaux
    if (spot.canton) score *= 0.5; // peut-être dans un cantonnement (pêche sous-marine interdite), limites à demander
    const bonus = ctx?.bonus ? ctx.bonus(spot) : 0;
    if (bonus) score = Math.min(100, score * (1 + bonus));
    return { score, tide, dmed, dlo, dhi, w, o, ow, hsEff, cur, curDir: cc?.dir, coef, vis, windPen, wavePen, curPen, offshore, bonus };
  }


  // ------------------------------------------------------------------ meilleurs créneaux d'un jour / du week-end
  function dayBest(spots, dayStr, level, ctx, opt = {}) {
    const a = midnight(dayStr), out = [];
    for (const p of spots) {
      const sun = Wx.sun(p.sector, a) || { rise: a + 8.5 * H, set: a + 17.5 * H };
      const t0 = Math.max(sun.rise + 30 * 60000, opt.from || 0), t1 = sun.set - 30 * 60000;
      let best = null;
      for (let t = Math.ceil(t0 / (30 * 60000)) * 30 * 60000; t <= t1; t += 30 * 60000) {
        const s = scoreAt(p, t, level, ctx); if (!s) continue;
        if (!best || s.score > best.score) best = { ...s, t };
      }
      if (best && best.score >= (opt.min ?? 5)) out.push({ p, best });
    }
    return out.sort((x, y) => y.best.score - x.best.score);
  }
  function weekendDays(now) { // samedi et dimanche à venir (ou en cours)
    const out = [];
    for (let k = 0; k < 7 && out.length < 2; k++) {
      const d = ymd(now + k * 24 * H), wd = new Date(midnight(d) + 12 * H).getUTCDay();
      if (wd === 6 || wd === 0) out.push(d);
      if (wd === 0 && out.length) break;
    }
    return out;
  }
  function weekendSummary(spots, level, ctx, now = Date.now()) {
    const days = weekendDays(now).filter(d => midnight(d) + 24 * H > now);
    const res = [];
    for (const d of days) {
      const top = dayBest(spots, d, level, ctx, { min: 30, from: now }).slice(0, 3);
      if (top.length) res.push({ day: d, top });
    }
    return res;
  }
  function summaryText(sum) {
    if (!sum.length) return 'Rien de favorable ce week-end sur vos spots, pour votre niveau.';
    return sum.map(d => {
      const b = d.top[0];
      return `${weekday(midnight(d.day) + 12 * H)} ${fmtTime(b.best.t)} : ${b.p.name} (${Math.round(b.best.score)}/100, visibilité ${visTxt(b.best.vis.m)})`;
    }).join(' · ');
  }

  // textes de notification : l'essentiel dans le titre, Android n'affichant qu'une ligne de texte
  function notifWeekend(sum) {
    if (!sum.length) return { title: 'Ce week-end', body: 'Rien de favorable sur vos spots, pour votre niveau.' };
    const it = sum.map(d => { const b = d.top[0]; return `${weekday(midnight(d.day) + 12 * H).slice(0, 3)}. ${fmtTime(b.best.t)} ${b.p.name} (${Math.round(b.best.score)}/100)`; });
    return { title: 'Ce week-end : ' + it[0], body: it.length > 1 ? it.slice(1).join(' · ') : `Visibilité ${visTxt(sum[0].top[0].best.vis.m)}` };
  }
  function notifGreen(list) {
    if (!list.length) return { title: 'Ça passe au vert', body: 'Aucun créneau favorable dans les 4 prochains jours.' };
    const g = list[0], n = list.length - 1;
    return { title: `Ça passe au vert : ${g.p.name}`, body: `${dayLabel(g.best.t)} à ${fmtTime(g.best.t)}, ${Math.round(g.best.score)}/100, visibilité ${visTxt(g.best.vis.m)}` + (n ? ` · et ${n} autre${n > 1 ? 's' : ''}` : '') };
  }

  // contenu complet d'une alerte, joint à la notification : l'app l'affiche en entier quand on touche la notification
  function notifData(kind, n, list, now = Date.now()) {
    return { v: 1, kind, at: now, title: n.title, body: n.body,
      items: list.slice(0, 12).map(x => ({ id: x.p.id, name: x.p.name, t: x.best.t, score: Math.round(x.best.score), vis: x.best.vis ? x.best.vis.m : null })) };
  }

  // lever et coucher du soleil (UTC, ms) sans réseau : équation du lever du soleil (précision de l'ordre de la minute)
  function sunTimes(lat, lon, dayMs) {
    const rad = Math.PI / 180, jd = Math.floor(dayMs / 86400000) + 0.5 + 2440587.5;
    const n = Math.round(jd - 2451545.0 + 0.0008), js = n - lon / 360;
    const M = (357.5291 + 0.98560028 * js) % 360, Mr = M * rad;
    const C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
    const lam = ((M + C + 180 + 102.9372) % 360) * rad;
    const jt = 2451545.0 + js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * lam);
    const sd = Math.sin(lam) * Math.sin(23.4397 * rad), cd = Math.cos(Math.asin(sd));
    const cw = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * sd) / (Math.cos(lat * rad) * cd);
    if (cw <= -1 || cw >= 1) return null;
    const w = Math.acos(cw) / rad / 360, toMs = j => (j - 2440587.5) * 86400000;
    return { rise: toMs(jt - w), set: toMs(jt + w) };
  }

  // ------------------------------------------------------------------ bande des 300 m (comptée depuis le bord de l'eau)
  const EDGE_H = [0, 1.5, 3, 4.5, 6];
  function edgeAt(p, ms) { // distance (m) du spot au bord de l'eau à l'heure dite
    if (!p.edge) return p.shore_m ?? null;
    const h = Tides.height(p.port, ms); if (h == null) return null;
    const E = p.edge;
    if (h <= 0) return E[0];
    for (let i = 1; i < EDGE_H.length; i++) if (h <= EDGE_H[i]) return Math.round(E[i - 1] + (E[i] - E[i - 1]) * (h - EDGE_H[i - 1]) / (EDGE_H[i] - EDGE_H[i - 1]));
    return Math.round(E[4] + (Math.max(E[4], p.shore_m) - E[4]) * clamp((h - 6) / 1.2, 0, 1));
  }

  // ------------------------------------------------------------------ verdict du jour, bandeau 7 jours, « ça passe au vert »
  const GREEN = 50, ORANGE = 30;
  function verdict(score) {
    if (score == null) return { key: 'na', label: 'pas de prévision', color: '#adb5bd' };
    if (score >= GREEN) return { key: 'vert', label: 'favorable', color: '#2b8a3e' };
    if (score >= ORANGE) return { key: 'orange', label: 'moyen', color: '#f59f00' };
    return { key: 'rouge', label: 'défavorable', color: '#e03131' };
  }
  function daysStrip(spots, level, ctx, now = Date.now(), n = WX_DAYS) {
    const out = [];
    for (let k = 0; k < n; k++) {
      const d = ymd(now + k * 24 * H), wx = Wx.hasDay(d);
      const top = wx ? dayBest(spots, d, level, ctx, { min: 0, from: k === 0 ? now : 0 })[0] || null : null;
      out.push({ day: d, top, wx, v: wx ? verdict(top ? top.best.score : 0) : verdict(null) });
    }
    return out;
  }
  function greenSlots(spots, level, ctx, now = Date.now(), days = 4) { // créneaux favorables à venir, jour par jour
    const out = [];
    for (let k = 0; k < days; k++) {
      const d = ymd(now + k * 24 * H);
      if (!Wx.hasDay(d)) continue;
      for (const r of dayBest(spots, d, level, ctx, { min: GREEN, from: now })) out.push({ day: d, p: r.p, best: r.best, key: r.p.id + '@' + d });
    }
    return out.sort((a, b) => a.best.t - b.best.t);
  }
  function dayLabel(t) { const j = +ymd(t).slice(8); return `${weekday(t)} ${j === 1 ? '1er' : j}`; }
  function greenText(list) {
    return list.slice(0, 3).map(g => `${g.p.name} : ${dayLabel(g.best.t)} à ${fmtTime(g.best.t)} (${Math.round(g.best.score)}/100, visibilité ${visTxt(g.best.vis.m)})`).join(' · ')
      + (list.length > 3 ? ` · et ${list.length - 3} autre${list.length > 4 ? 's' : ''}` : '');
  }

  // ------------------------------------------------------------------ pêche à pied en famille (jeunes enfants)
  // Consigne des Sauveteurs en mer : l'heure de la basse mer est le signal pour remonter. On arrive donc une heure avant et on repart à la basse mer.
  // Tous les jours, de jour ; « semaine » : mercredis et week-ends seulement, au choix. Plages et zones : data/famille.json (pipeline/famille.py).
  const FAM = { stay: 60, min: 20, from: 9, to: 18.5, semaine: [3, 6, 0], larg: 50, step: 0.5, horizon: 200, grande: 90, tot: 90 }; // grande : coefficient qui découvre le bas de plage à l'heure où l'on remonte ; tot : minutes d'avance acceptées sur la basse mer
  // Coefficient de marée à partir duquel une espèce se ramasse à pied : [possible, mieux]. 0 : à toutes les basses mers.
  // Ce sont des repères : guides la-peche-a-pied.fr et monestran.fr, recoupés avec les hauteurs d'eau d'ici. Seul celui de l'ormeau (100) est fixé par arrêté.
  const COEF = { bigorneau: [0], patelle: [0], crabe_vert: [0], crevette_grise: [0, 70], moule: [50, 70], coque: [70], bouquet: [70, 90], palourde: [75, 90], huitre: [85, 95], etrille: [80, 90],
    couteau: [90, 95], sj: [95, 105], amande: [95], araignee: [95], ormeau: [100], tourteau: [100], homard: [105] };
  const coefFit = new Map();
  function coefLine(port) { // lien entre hauteur de basse mer et coefficient dans ce port : droite ajustée sur 60 jours (écart habituel : 2 à 5 points)
    const k = port + Tides.t0; let f = coefFit.get(k);
    if (!f) {
      const e = Tides.extremes(port, Tides.t0 + 24 * H, Tides.t0 + 61 * 24 * H).filter(x => x.type === 'BM').map(x => [x.h, Tides.coefLow(x.t)]).filter(x => x[1] != null), n = e.length || 1;
      const mh = e.reduce((s, x) => s + x[0], 0) / n, mc = e.reduce((s, x) => s + x[1], 0) / n, v = e.reduce((s, x) => s + (x[0] - mh) ** 2, 0);
      f = { b: v ? e.reduce((s, x) => s + (x[0] - mh) * (x[1] - mc), 0) / v : 0, mh, mc }; coefFit.set(k, f);
    }
    return f;
  }
  function coefSea(port, h) { const f = coefLine(port); return clamp(Math.round(f.mc + f.b * (h - f.mh)), 0, 120); }   // coefficient dont la basse mer descend à la hauteur h
  function seaCoef(port, c) { const f = coefLine(port); return f.b ? Math.max(0, f.mh + (c - f.mc) / f.b) : null; }   // hauteur de la basse mer à ce coefficient
  function coefNext(min, now, ok = () => true) { // prochaine basse mer de jour qui atteint ce coefficient (heure de Cherbourg), à une date où la pêche est permise
    const noon = midnight(ymd(now)) + 12 * H, mn = 60000;
    for (let k = 0; k < PIED.horizon; k++) {
      const day = ymd(noon + k * 24 * H); if (midnight(day) + 24 * H > Tides.end) break;
      const sun = sunTimes(49.65, -1.62, midnight(day) + 12 * H);
      for (const e of famLows('cherbourg', day)) { const c = Tides.coefLow(e.t); if (c >= min && e.t > now && e.t >= sun.rise + 30 * mn && e.t <= sun.set - PIED.nuit * mn && ok(e.t)) return { day, t: e.t, h: e.h, coef: c }; }
    }
    return null;
  }
  const M5 = 5 * 60000;
  const hourOf = ms => { const d = local(ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };
  function feels(t, ws) { // température ressentie : refroidissement éolien, à partir de 10 °C et moins et 4,8 km/h de vent
    if (t == null || ws == null || t > 10 || ws < 4.8) return t;
    const k = ws ** 0.16;
    return 13.12 + 0.6215 * t - 11.37 * k + 0.3965 * t * k;
  }
  function famSea(b, h) { // distance (m) de la mer au haut de plage quand l'eau est à la hauteur h
    const L = b.larg; if (!L || h == null) return null;
    const x = clamp(h / FAM.step, 0, L.length - 1), i = Math.min(L.length - 2, Math.floor(x));
    return Math.round((L[i] + (L[i + 1] - L[i]) * (x - i)) / 10) * 10;
  }
  function famWx(b, a, r) { // le moins bon de la météo entre l'arrivée et le retour ; null sans prévision
    const sid = b.sector || sectorOf(b.lat, b.lon), o = { t: null, tf: null, ws: null, wd: null, wg: null, pr: null, hs: null, wc: null };
    const max = (k, v) => { if (v != null && (o[k] == null || v > o[k])) o[k] = v; }, min = (k, v) => { if (v != null && (o[k] == null || v < o[k])) o[k] = v; };
    for (const t of [a, (a + r) / 2, r]) {
      const w = Wx.at_(sid, t); if (!w || w.ws == null) continue;
      if (o.ws == null || w.ws > o.ws) { o.ws = w.ws; o.wd = w.wd; }
      min('t', w.t2); min('tf', feels(w.t2, w.ws)); max('wg', w.wg); max('pr', w.pr); max('wc', w.wc);
      if (w.hs != null) max('hs', w.hs * (0.25 + 0.75 * openness(b, w.hd)));
    }
    if (o.ws == null) return null;
    o.shelter = o.wd != null && openness(b, o.wd) < 0.15;
    return o;
  }
  function famVerdict(w) { // 0 favorable, 1 moyen, 2 à reporter ; seuils pensés pour des petits qui restent une heure les mains dans l'eau
    if (!w) return { lv: null, label: 'météo pas encore connue', color: '#adb5bd', why: [] };
    const why = [], ws = w.ws * (w.shelter ? 0.7 : 1), wg = (w.wg || 0) * (w.shelter ? 0.8 : 1);
    const add = (v, l2, l1, t2, t1) => { if (v == null) return; if (v >= l2) why.push([2, t2]); else if (v >= l1) why.push([1, t1]); };
    if (w.wc != null && w.wc >= 95) why.push([2, 'orage']);
    add(w.pr, 1, 0.2, 'pluie', 'un peu de pluie');
    if (ws >= 40 || wg >= 60) why.push([2, 'vent fort']); else if (ws >= 25 || wg >= 42) why.push([1, 'du vent']);
    const tf = w.tf == null ? null : Math.round(w.tf);
    if (tf != null && tf < 2) why.push([2, 'froid vif']); else if (tf != null && tf < 8) why.push([1, 'froid']);
    add(w.hs, 1.2, 0.7, 'grosses vagues', 'des vagues');
    return verdictOf(why);
  }
  function verdictOf(why) { // [[gravité, texte], …] -> avis
    const lv = why.reduce((m, x) => Math.max(m, x[0]), 0), txt = why.filter(x => x[0] === lv).map(x => x[1]).join(', ');
    return { lv, why: why.map(x => x[1]), label: lv === 2 ? 'à reporter : ' + txt : lv === 1 ? 'possible, mais ' + txt : 'favorable', color: ['#2b8a3e', '#f59f00', '#e03131'][lv] };
  }
  const famBM = new Map();
  function famLows(port, day) { // basses mers de la journée, gardées en mémoire (5 ports, quelques semaines)
    const k = port + day + Tides.t0; let r = famBM.get(k);
    if (!r) { const a = midnight(day); r = Tides.extremes(port, a + 6 * H, a + 22 * H).filter(e => e.type === 'BM'); famBM.set(k, r); }
    return r;
  }
  function famSlot(b, day, now = 0) { // créneau d'une plage ce jour-là, ou null
    // Si la nuit (ou 18h30) arrive avant la basse mer, on vient plus tôt : la mer descend encore pendant tout le créneau, et la plage doit déjà être assez large.
    const mn = 60000, midi = midnight(day) + 12 * H, sun = sunTimes(b.lat, b.lon, midi), soir = midi + (FAM.to - hourOf(midi)) * H, nuit = sun ? sun.set - 30 * mn : Infinity;
    for (const e of famLows(b.port, day)) {
      const bm = Math.floor(e.t / M5) * M5, ret = Math.floor(Math.min(bm, soir, nuit) / M5) * M5, arr = ret - FAM.stay * mn, tot = Math.round((bm - ret) / mn);
      if (tot > FAM.tot || hourOf(arr) < FAM.from || ret - now < FAM.min * mn || (sun && arr < sun.rise + 15 * mn)) continue;
      const sea = famSea(b, tot ? Tides.height(b.port, ret) : e.h), small = sea != null && sea < FAM.larg;
      if (tot > 10 && small) continue;
      const wx = famWx(b, Math.max(arr, now), ret), coef = Tides.coefLow(e.t), eq = tot > 10 ? Math.min(coef ?? 120, coefSea(b.port, Tides.height(b.port, ret))) : coef;   // eq : à l'heure où l'on remonte, la mer est aussi basse qu'avec ce coefficient
      return { b, day, t: e.t, h: e.h, arr, ret, coef, eq, sea, small, wx, v: famVerdict(wx), ...(tot > 10 ? { tot, [nuit < soir ? 'nuit' : 'soir']: true } : {}), grande: eq >= FAM.grande };
    }
    return null;
  }
  const famDay = (day, days) => !days || days.includes(new Date(midnight(day) + 12 * H).getUTCDay());
  function famDates(bs, now, n, km = () => 0, days = null, juge = null) { // les n prochaines dates, chacune avec ses plages : la météo d'abord, puis la plage découverte, puis la distance
    // juge(s) -> { ok, note } : seules les plages où il y a quelque chose à ramasser sont gardées, la meilleure note d'abord (2 km comptent pour un point) ; avant : jours écartés juste avant cette date
    const out = [], noon = midnight(ymd(now)) + 12 * H; let avant = [];
    for (let k = 0; k < FAM.horizon && out.length < n; k++) {
      const day = ymd(noon + k * 24 * H);
      if (!famDay(day, days) || midnight(day) + 24 * H > Tides.end) continue;
      const it = bs.map(b => famSlot(b, day, now)).filter(Boolean);
      if (!it.length) continue;
      const cost = s => (s.v.lv || 0) * 1000 + s.v.why.length * 100 + (s.small ? 300 : 0) + (km(s.b) || 0), tri = l => l.sort((x, y) => cost(x) - cost(y));
      if (!juge) { out.push({ day, items: tri(it) }); continue; }
      for (const s of it) s.i = juge(s);
      const bons = it.filter(s => s.i.ok), rang = s => (km(s.b) || 0) / 2 - s.i.note;
      if (bons.length) { out.push({ day, items: bons.sort((x, y) => rang(x) - rang(y)), avant }); avant = []; } else avant.push({ day, items: tri(it) });
    }
    return out;
  }
  function famNext(b, now, n = 4, ok = () => true, days = null) { // prochains créneaux d'une plage
    const out = [], noon = midnight(ymd(now)) + 12 * H;
    for (let k = 0; k < FAM.horizon && out.length < n; k++) {
      const day = ymd(noon + k * 24 * H); if (!famDay(day, days) || midnight(day) + 24 * H > Tides.end) continue;
      const s = famSlot(b, day, now); if (s && ok(s)) out.push(s);
    }
    return out;
  }

  // ------------------------------------------------------------------ Saint-Jacques et huîtres à pied, entre adultes (data/apied.json, pipeline/apied.py)
  // Un jour est retenu si la mer descend assez bas, de jour, pendant au moins une demi-heure, là où la pêche est ouverte.
  // On remonte à la basse mer, ou un quart d'heure avant le coucher du soleil. especes.h : hauteur d'eau à ne pas dépasser à la basse mer, par lieu.
  const PIED = { max: 90, utile: 30, marge: 0.15, nuit: 15, tard: 75, horizon: 260, huitre: ['09-01', '04-30'], avant: 3, heure: 18, ids: [4000000, 4199999] };   // ids : numéros réservés à ces alertes
  const PIED_ESP = { sj: 'Saint-Jacques', huitre: 'huîtres' };
  function piedOpen(l, e, t) { // l'espèce est-elle permise à cet endroit, ce jour-là ? doute : la fermeture peut avancer ; why : raison
    const al = (Gis.d && Gis.d.alertes || []).find(a => a.lieu === l.id && (!a.especes || a.especes.includes(e)) && t >= midnight(a.du) && (!a.au || t < midnight(a.au) + 24 * H));
    if (al) return { ok: false, why: al.txt };
    if (e === 'sj') { const g = Gis.state(l.gis, t); return { ok: g.s === 'ouvert', doute: !!g.doute, why: g.z ? g.z.note : '' }; }
    const md = mmdd(t), [a, b] = PIED.huitre; return { ok: md >= a || md <= b };
  }
  function piedSlots(l, day, now = 0) { // créneaux d'un lieu ce jour-là
    const sun = sunTimes(l.lat, l.lon, midnight(day) + 12 * H), out = [], mn = 60000;
    if (!sun) return out;
    for (const e of famLows(l.port, day)) {
      const ret = Math.floor(Math.min(e.t, sun.set - PIED.nuit * mn) / M5) * M5, tot = sun.rise + 10 * mn;
      if (ret < e.t - PIED.tard * mn || ret - now < PIED.utile * mn) continue;   // nuit trop tôt, ou créneau passé
      const esp = []; let u = 0, doute = false;
      for (const k of Object.keys(l.especes)) {
        const x = l.especes[k], o = e.h <= x.h ? piedOpen(l, k, e.t) : null;
        if (!o || !o.ok) continue;
        let n = 0; for (let t = ret; t >= tot && n < PIED.max && Tides.height(l.port, t) <= x.h + PIED.marge; t -= M5) n += 5;   // minutes où l'eau est assez basse
        if (n < PIED.utile) continue;
        esp.push(k); u = Math.max(u, n); doute = doute || !!o.doute;
      }
      if (!esp.length) continue;
      const walk = Math.round((l.dist ? (l.dist[0] + l.dist[1]) / 2 : 400) / 50 / 5) * 5;   // descente à pied, environ 3 km/h
      const arr = Math.max(Math.ceil(tot / M5) * M5, ret - (u + walk) * mn), x = l.especes[esp[0]], wx = famWx(l, Math.max(arr, now), ret);
      out.push({ l, b: l, day, t: e.t, h: e.h, coef: Tides.coefLow(e.t), arr, ret, esp, doute, belle: e.h <= x.belle, nuit: ret < e.t - 20 * mn, wx, v: piedVerdict(wx) });
    }
    return out;
  }
  function piedVerdict(w) { // 0 favorable, 1 moyen, 2 à reporter : on est loin du bord, avec de l'eau jusqu'aux cuisses
    if (!w) return { lv: null, label: 'météo pas encore connue', color: '#adb5bd', why: [] };
    const why = [], ws = w.ws * (w.shelter ? 0.7 : 1), wg = (w.wg || 0) * (w.shelter ? 0.8 : 1);
    if (w.wc != null && w.wc >= 95) why.push([2, 'orage']);
    if (w.wc === 45 || w.wc === 48) why.push([2, 'brouillard']);
    if (w.hs >= 1) why.push([2, 'grosses vagues']); else if (w.hs >= 0.6) why.push([1, 'des vagues']);
    if (ws >= 45 || wg >= 65) why.push([2, 'vent fort']); else if (ws >= 30 || wg >= 50) why.push([1, 'du vent']);
    if (w.pr >= 2) why.push([1, 'pluie']);
    return verdictOf(why);
  }
  function piedDays(ls, now, n, want = null, km = () => 0) { // les n prochains jours, chacun avec ses lieux (Saint-Jacques d'abord, puis la plus belle marée, le plein jour et la distance)
    const out = [], noon = midnight(ymd(now)) + 12 * H, cost = s => (s.esp.includes('sj') ? 0 : 1000) + (s.belle ? 0 : 300) + (s.nuit ? 200 : 0) + (km(s.l) || 0);
    for (let k = 0; k < PIED.horizon && out.length < n; k++) {
      const day = ymd(noon + k * 24 * H); if (midnight(day) + 24 * H > Tides.end) break;
      const it = ls.reduce((a, l) => a.concat(piedSlots(l, day, now)), []).filter(s => !want || s.esp.some(e => want.includes(e)));
      if (it.length) out.push({ day, items: it.sort((x, y) => cost(x) - cost(y)), sj: it.some(s => s.esp.includes('sj')), huitre: it.some(s => s.esp.includes('huitre')) });
    }
    return out;
  }
  function piedGroups(days) { // jours qui se suivent (un jour manquant au plus) = une grande marée
    const g = [];
    for (const d of days) { const l = g[g.length - 1], p = l && l[l.length - 1]; if (p && midnight(d.day) - midnight(p.day) <= 2.1 * 24 * H) l.push(d); else g.push([d]); }
    return g;
  }
  const piedTxt = d => d.sj && d.huitre ? 'Saint-Jacques et huîtres' : d.sj ? 'Saint-Jacques' : 'Huîtres';
  const piedHrs = s => `${s.l.nom} ${fmtTime(s.arr)} → ${fmtTime(s.ret)}`;
  function piedNote(d) { // valeur d'un jour, pour choisir le meilleur d'une grande marée
    return Math.max(...d.items.map(s => { const x = s.l.especes[s.esp[0]]; return (s.esp.includes('sj') ? 10 : 0) + (x.h - s.h) / x.h - (s.nuit ? 0.4 : 0); }));
  }
  function piedPlan(ls, now, want = null, max = 10, km = () => 0) { // alertes datées d'avance : 3 jours avant la grande marée, puis la veille du meilleur jour
    const out = [], at = (day, k) => midnight(ymd(midnight(day) + 12 * H - k * 24 * H)) + PIED.heure * H, noon = day => midnight(day) + 12 * H, num = (day, k) => PIED.ids[0] + 2 * Math.round(midnight(day) / 864e5) + k;
    piedGroups(piedDays(ls, now, 60, want, km)).slice(0, max).forEach(g => {
      const sj = g.filter(d => d.sj), best = (sj.length ? sj : g).slice().sort((x, y) => piedNote(y) - piedNote(x))[0], b = best.items[0], quoi = sj.length ? 'Saint-Jacques' : 'Huîtres';
      out.push({ id: num(g[0].day, 0), at: at(g[0].day, PIED.avant), day: g[0].day, jours: g.map(d => d.day), title: `${quoi} à pied dès ${dayLabel(noon(g[0].day))}`,
        body: g.slice(0, 6).map(d => `${weekday(noon(d.day)).slice(0, 3)}. ${+d.day.slice(8)} : ${d.items.map(s => piedHrs(s) + (sj.length && !s.esp.includes('sj') ? ' (huîtres)' : '')).join(', ')}`).join('\n') + (g.some(d => d.items.some(s => s.doute)) ? '\nSaint-Jacques : ouverture à confirmer avant d\'y aller.' : '') });
      out.push({ id: num(best.day, 1), at: at(best.day, 1), day: best.day, jours: [best.day], title: `Demain : ${best.sj ? 'Saint-Jacques' : 'huîtres'} à pied à ${b.l.nom}`,
        body: `On arrive à ${fmtTime(b.arr)}, on remonte à ${fmtTime(b.ret)} (coef. ${b.coef}).${best.items.length > 1 ? ` Aussi : ${best.items.slice(1).map(piedHrs).join(', ')}.` : ''} Vérifiez la météo, et que la pêche est ouverte.` });
    });
    return out.filter(x => x.at > now + 60000).sort((x, y) => x.at - y.at);
  }

  G.Core = { getJSON, clamp, TZ, H, fr1, tzOffset, ymd, midnight, mmdd, fmtTime, haversine, DIRS16, DIRS8, dirName, LEVEL, LV_ORDER, TYPE_LABEL,
    Tides, Cur, SECTORS, sectorOf, Wx, openness, exposureText, currentText, VIS_CAT, visCat, visToIdx, ageText, nearbyObs, visiAt, LV, scoreAt,
    dayBest, weekendDays, weekendSummary, summaryText, visiModel, Sat, idxToVis, visTxt, edgeAt, GREEN, ORANGE, verdict, daysStrip, greenSlots, greenText, dayLabel, weekday, WX_DAYS, WX_LOAD, notifWeekend, notifGreen, notifData, sunTimes,
    COEF, coefSea, seaCoef, coefNext, FAM, feels, famSea, famWx, famVerdict, famDay, famSlot, famDates, famNext, Gis, PIED, PIED_ESP, piedOpen, piedSlots, piedVerdict, piedDays, piedGroups, piedPlan, piedTxt };
})();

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

}
/* Point d'entrée de la tâche de fond : le module Background Runner lit ce script dans l'APK (assemblé par scripts/build-www.mjs).
 * Après une mise à jour légère, l'appli est plus récente que son APK : Maj.java laisse alors le code des alertes de cette version
 * dans les préférences de la tâche (clé « code »), pour que les alertes et l'appli calculent de la même façon. */
(function () {
  var recu = null;
  try { var r = CapacitorKV.get('code'); recu = JSON.parse((r && typeof r === 'object' ? r.value : r) || 'null'); } catch (e) { }
  if (recu && recu.n > VERSION_APK) {
    try { (0, eval)(recu.js); return; } catch (e) { console.error('alertes : code reçu inutilisable, ' + (e && e.message || e)); }
  }
  CODE_APK();
})();
