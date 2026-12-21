"""Séries horaires de hauteur d'eau (cm au-dessus du zéro hydro) pour les ports de l'app.

Cherbourg et Diélette : analyse harmonique des observations REFMAR (Shom), calée sur le
niveau moyen des RAM. Omonville, Barfleur, Saint-Vaast : corrections de ports rattachés à
Cherbourg. Goury : courbe de Diélette ramenée aux niveaux RAM de Goury (heures approximatives).
Extension (déc. 2026) : Carteret, Portbail, Saint-Germain-sur-Ay rattachés à Diélette ; îles
Saint-Marcouf et baie des Veys (entrée du chenal de Carentan) rattachées à Cherbourg ; corrections
(et celles de Saint-Vaast) calées par tides_calib.py sur les prédictions Shom publiées de déc. 2026 :
écart médian ≤ 5 min et ≤ 7 cm, maximum 16 min et 29 cm.
Coefficients : estimés à partir du marnage prédit à Brest.
"""
import json, base64, numpy as np, datetime as dt, utide, glob, warnings
from scipy.interpolate import CubicSpline
warnings.filterwarnings('ignore')

START = dt.datetime(2026, 12, 1)
END = dt.datetime(2030, 1, 1)
N = int((END - START).total_seconds() // 3600)
ram = {f['properties']['site']: f['properties'] for f in json.load(open('/home/claude/data/ram.json'))['features']}


def analyse(sid, lat):
    t, h = [], []
    for f in sorted(glob.glob(f'/home/claude/data/refmar/{sid}_*.json')):
        for r in json.load(open(f))['data']:
            if r['value'] is not None:
                t.append(np.datetime64(dt.datetime.strptime(r['timestamp'], '%Y/%m/%d %H:%M:%S')))
                h.append(r['value'])
    t = np.array(t).astype('datetime64[s]'); h = np.array(h, float)
    _, i = np.unique(t, return_index=True); t, h = t[i], h[i]
    ok = (h > -1) & (h < 15)
    coef = utide.solve(t[ok], h[ok], lat=lat, method='ols', conf_int='none', trend=False, verbose=False)
    # 2 h de marge de chaque côté pour les décalages des ports rattachés
    tp = (np.datetime64(START - dt.timedelta(hours=6)) + np.arange(N + 12) * np.timedelta64(1, 'h')).astype('datetime64[s]')
    return utide.reconstruct(tp, coef, verbose=False).h, float(coef['mean'])


ref = {}
for key, sid, lat, site in (('cherbourg', 13, 49.6514, 'Cherbourg'), ('dielette', 628, 49.5525, 'Diélette'), ('brest', 3, 48.3829, None)):
    h, mean = analyse(sid, lat)
    if site:
        h = h + (ram[site]['nm'] - mean)          # calage sur le niveau moyen officiel (RAM)
    ref[key] = h
hours = np.arange(-6, N + 6, dtype=float)       # heures depuis START


def extremes(h):
    cs = CubicSpline(hours, h)
    fine = np.arange(hours[0] + 1, hours[-1] - 1, 1 / 30)   # pas de 2 min
    v = cs(fine)
    d = np.diff(v)
    idx = np.nonzero(np.sign(d[:-1]) != np.sign(d[1:]))[0] + 1
    ex = [(float(fine[i]), float(v[i]), 'PM' if d[i - 1] > 0 else 'BM') for i in idx]
    # filtre : alternance PM/BM et écart minimal (évite les micro-oscillations / tenues du plein)
    out = []
    for e in ex:
        if out and out[-1][2] == e[2]:
            if (e[2] == 'PM' and e[1] > out[-1][1]) or (e[2] == 'BM' and e[1] < out[-1][1]):
                out[-1] = e
            continue
        if out and abs(e[0] - out[-1][0]) < 3:
            continue
        out.append(e)
    return out, cs


def secondary(ref_h, corr, me_range, ve_range):
    """corr = dict(pm_dt=(VE, ME) min, bm_dt=(VE, ME) min, pm_dh=(VE, ME) m, bm_dh=(VE, ME) m)."""
    ex, cs = extremes(ref_h)
    sec = []
    for k, (t, h, typ) in enumerate(ex):
        nb = [e for e in ex[max(0, k - 1):k + 2] if e[2] != typ]
        rng = abs(h - np.mean([e[1] for e in nb])) if nb else (me_range + ve_range) / 2
        w = float(np.clip((rng - me_range) / (ve_range - me_range), -0.3, 1.3))
        dtm = corr['pm_dt' if typ == 'PM' else 'bm_dt']
        dhm = corr['pm_dh' if typ == 'PM' else 'bm_dh']
        dt_h = (dtm[1] + w * (dtm[0] - dtm[1])) / 60
        dh = dhm[1] + w * (dhm[0] - dhm[1])
        sec.append((t + dt_h, h + dh, t, h))
    out = np.zeros(N)
    j = 0
    for i in range(N):
        tau = float(i)
        while j < len(sec) - 2 and sec[j + 1][0] <= tau:
            j += 1
        a, b = sec[j], sec[j + 1]
        f = (tau - a[0]) / (b[0] - a[0])
        tref = a[2] + f * (b[2] - a[2])
        href = float(cs(tref))
        out[i] = a[1] + (href - a[3]) * (b[1] - a[1]) / (b[3] - a[3]) if b[3] != a[3] else a[1]
    return out


R = lambda s: (ram[s]['pmme'] - ram[s]['bmme'], ram[s]['pmve'] - ram[s]['bmve'])
me_c, ve_c = R('Cherbourg')
me_d, ve_d = R('Diélette')
series = {
    'cherbourg': ref['cherbourg'][6:6 + N],
    'dielette': ref['dielette'][6:6 + N],
    'omonville': secondary(ref['cherbourg'], dict(pm_dt=(-10, -10), bm_dt=(-15, -15), pm_dh=(-0.10, -0.10), bm_dh=(0.0, 0.0)), me_c, ve_c),
    'barfleur': secondary(ref['cherbourg'], dict(pm_dt=(55, 70), bm_dt=(50, 50), pm_dh=(0.10, 0.25), bm_dh=(0.05, 0.0)), me_c, ve_c),
    'saintvaast': secondary(ref['cherbourg'], dict(pm_dt=(50, 70), bm_dt=(75, 69), pm_dh=(0.31, 0.39), bm_dh=(-0.13, -0.16)), me_c, ve_c),
    'goury': secondary(ref['dielette'], dict(pm_dt=(0, 0), bm_dt=(0, 0),
                                              pm_dh=(ram['Goury']['pmve'] - ram['Diélette']['pmve'], ram['Goury']['pmme'] - ram['Diélette']['pmme']),
                                              bm_dh=(ram['Goury']['bmve'] - ram['Diélette']['bmve'], ram['Goury']['bmme'] - ram['Diélette']['bmme'])), me_d, ve_d),
    # extension : corrections calées par tides_calib.py
    'carteret': secondary(ref['dielette'], dict(pm_dt=(-12, -18), bm_dt=(0, -10), pm_dh=(0.95, 0.70), bm_dh=(0.07, 0.33)), me_d, ve_d),
    'portbail': secondary(ref['dielette'], dict(pm_dt=(-13, -19), bm_dt=(2, -9), pm_dh=(1.62, 1.27), bm_dh=(0.11, 0.50)), me_d, ve_d),
    'saintgermain': secondary(ref['dielette'], dict(pm_dt=(-14, -24), bm_dt=(7, -12), pm_dh=(1.89, 1.41), bm_dh=(0.19, 0.57)), me_d, ve_d),
    # îles Saint-Marcouf : tables publiées sur deux semaines seulement (coef. 60 à 99) ; elles suivent Grandcamp à
    # +1 min / -0,165 m (PM) et -3 min / -0,06 m (BM) sur toute la plage : corrections de Grandcamp ainsi décalées
    'saintmarcouf': secondary(ref['cherbourg'], dict(pm_dt=(57, 71), bm_dt=(81, 71), pm_dh=(0.46, 0.61), bm_dh=(0.05, 0.01)), me_c, ve_c),
    'veys': secondary(ref['cherbourg'], dict(pm_dt=(56, 70), bm_dt=(84, 74), pm_dh=(0.62, 0.77), bm_dh=(0.11, 0.07)), me_c, ve_c),
}

# coefficients : marnage de Brest / 6,28 m (calé sur les coefficients officiels de déc. 2026)
exb, _ = extremes(ref['brest'])
coef = []
for k, (t, h, typ) in enumerate(exb):
    if typ != 'PM' or k == 0 or k == len(exb) - 1:
        continue
    rng = h - (exb[k - 1][1] + exb[k + 1][1]) / 2
    if 0 <= t < N:
        coef.append([int(round(t * 60)), int(round(100 * rng / 6.28))])

PORTS = {
    'cherbourg': dict(name='Cherbourg', lat=49.6514, lon=-1.6355, src='observations REFMAR (analyse harmonique)'),
    'omonville': dict(name='Omonville-la-Rogue', lat=49.7138, lon=-1.8347, src='Cherbourg + corrections de port rattaché'),
    'barfleur': dict(name='Barfleur', lat=49.6667, lon=-1.25, src='Cherbourg + corrections de port rattaché'),
    'saintvaast': dict(name='Saint-Vaast-la-Hougue', lat=49.5877, lon=-1.2643, src='Cherbourg + corrections calées sur les prédictions Shom'),
    'dielette': dict(name='Diélette', lat=49.5544, lon=-1.8639, src='observations REFMAR (analyse harmonique)'),
    'goury': dict(name='Goury', lat=49.7142, lon=-1.9487, src='Diélette ramené aux niveaux de Goury (heures ±30 min)'),
    'carteret': dict(name='Carteret', lat=49.3728, lon=-1.787, src='Diélette + corrections calées sur les prédictions Shom'),
    'portbail': dict(name='Portbail', lat=49.3068, lon=-1.7447, src='Diélette + corrections calées sur les prédictions Shom'),
    'saintgermain': dict(name='Saint-Germain-sur-Ay', lat=49.2, lon=-1.6667, src='Diélette + corrections calées sur les prédictions Shom'),
    'saintmarcouf': dict(name='Îles Saint-Marcouf', lat=49.5, lon=-1.1333, src='Cherbourg + corrections calées sur les prédictions Shom'),
    'veys': dict(name='Baie des Veys (chenal de Carentan)', lat=49.4202, lon=-1.0866, src='Cherbourg + corrections calées sur les prédictions Shom'),
}
out = dict(start=START.strftime('%Y-%m-%dT%H:%M:%SZ'), step_min=60, unit='cm/ZH', ports={},
           coef_start=START.strftime('%Y-%m-%dT%H:%M:%SZ'), coef=coef,
           note='Estimation non officielle, à vérifier avec l\'annuaire des marées du Shom.')
for k, s in series.items():
    arr = np.round(np.asarray(s) * 100).astype('<i2')
    out['ports'][k] = dict(PORTS[k], data=base64.b64encode(arr.tobytes()).decode())
    print(k, 'min/max', arr.min() / 100, arr.max() / 100)
json.dump(out, open('/home/claude/data/tides.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print('coefficients', len(coef), coef[:3])
