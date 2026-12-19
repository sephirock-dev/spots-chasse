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
  function tzOffset(ms) {
    if (!HAS_INTL) return parisOffset(ms);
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
    at(p, ms) {
      if (!this.ready) return null;
      this.link(p);
      const pm = this.pm(); if (!pm.length) return null;
      let lo = 0, hi = pm.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (pm[m] < ms) lo = m + 1; else hi = m; }
      let i = lo; if (i > 0 && Math.abs(pm[i - 1] - ms) < Math.abs(pm[i] - ms)) i--;
      if (Math.abs(pm[i] - ms) > 8 * H) return null;
      const dt = clamp((ms - pm[i]) / 60000, this.min[0], this.min[this.nt - 1]);
      const coef = this._pc[i];
      const f = (dt - this.min[0]) / this.step, i0 = Math.min(this.nt - 2, Math.floor(f)), fr = f - i0;
      const w = (clamp(coef, 20, 120) - this.coefs[0]) / (this.coefs[1] - this.coefs[0]);
      const k = p._cp, uv = this.uv, nc = this.nc, nt = this.nt;
      const g = (c, comp) => uv[((k * nc + c) * nt + i0) * 2 + comp] * (1 - fr) + uv[((k * nc + c) * nt + i0 + 1) * 2 + comp] * fr;
      const u = g(0, 0) + (g(1, 0) - g(0, 0)) * w, v = g(0, 1) + (g(1, 1) - g(0, 1)) * w;
      return { kn: Math.hypot(u, v) / 100 * 1.94384 * p._ck, dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, dt, coef };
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
      const fu = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,temperature_2m&daily=sunrise,sunset&models=meteofrance_seamless&timezone=GMT&timeformat=unixtime&past_days=2&forecast_days=5&wind_speed_unit=kmh`;
      const mu = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&hourly=wave_height,wave_direction,wave_period,sea_surface_temperature&timezone=GMT&timeformat=unixtime&past_days=3&forecast_days=5`;
      try {
        const [fr, mr] = await Promise.all([getJSON(fu), getJSON(mu)]);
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
  function visiAt(p, ms, ctx) {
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
    const obs = nearbyObs(p, ms, ctx);
    if (obs) {
      idx = idx * (1 - obs.w) + visToIdx(obs.visi) * obs.w;
      factors.unshift(`votre observation : ${fr1(obs.visi)} m ${ageText(obs.date, ms)}${obs.name !== p.name ? ` (${obs.name})` : ''}`);
    }
    return { idx, cat: visCat(idx), factors, wx: !!d, obs };
  }

  const LV = { debutant: { lo: 1.5, hi: 6, hs: 0.5, cur: 1.0 }, intermediaire: { lo: 2, hi: 10, hs: 0.8, cur: 2.0 }, confirme: { lo: 2.5, hi: 15, hs: 1.2, cur: 3.5 } };
  function scoreAt(spot, ms, level, ctx) {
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
      return `${weekday(midnight(d.day) + 12 * H)} ${fmtTime(b.best.t)} : ${b.p.name} (${Math.round(b.best.score)}/100, visibilité ${b.best.vis.cat.label})`;
    }).join(' · ');
  }

  G.Core = { getJSON, clamp, TZ, H, fr1, tzOffset, ymd, midnight, mmdd, fmtTime, haversine, DIRS16, DIRS8, dirName, LEVEL, LV_ORDER, TYPE_LABEL,
    Tides, Cur, SECTORS, sectorOf, Wx, openness, exposureText, currentText, VIS_CAT, visCat, visToIdx, ageText, nearbyObs, visiAt, LV, scoreAt,
    dayBest, weekendDays, weekendSummary, summaryText };
})();
