"""Calage des ports rattachés des nouvelles côtes (déc. 2026).

Compare les pleines et basses mers publiées (prédictions Shom, décembre 2026, heure légale UTC+1,
recopiées dans /home/claude/data/shom_dec2026/*.csv, non diffusées) :
  - à nos séries de Cherbourg et Diélette (analyse harmonique REFMAR) : contrôle de qualité ;
  - entre chaque nouveau port et son port de référence : corrections d'heure et de hauteur
    en vives-eaux (VE) et mortes-eaux (ME), au format de tides_ports.secondary().
Affiche les corrections à recopier dans tides_ports.py, puis l'erreur de bout en bout.
"""
import csv, json, base64, datetime as dt, numpy as np
from scipy.interpolate import CubicSpline

D = '/home/claude/data/'
T = json.load(open(D + 'tides.json'))
START = dt.datetime(2026, 12, 1)
ram = {f['properties']['site']: f['properties'] for f in json.load(open(D + 'ext/ram.json'))['features']}
R = lambda s: (ram[s]['pmme'] - ram[s]['bmme'], ram[s]['pmve'] - ram[s]['bmve'])


def serie(port):
    return np.frombuffer(base64.b64decode(T['ports'][port]['data']), '<i2').astype(float) / 100


def table(name):
    out = []
    for day, typ, hhmm, h in csv.reader(open(D + f'shom_dec2026/{name}.csv')):
        if typ not in ('PM', 'BM'):
            continue
        t = dt.datetime(2026, 12, int(day), int(hhmm[:2]), int(hhmm[3:])) - dt.timedelta(hours=1)   # UTC+1 -> UTC
        out.append(((t - START).total_seconds() / 3600, float(h), typ))
    return sorted(out)


def extremes(h, hours):
    cs = CubicSpline(hours, h)
    fine = np.arange(hours[0] + 1, hours[-1] - 1, 1 / 30)
    v = cs(fine); d = np.diff(v)
    idx = np.nonzero(np.sign(d[:-1]) != np.sign(d[1:]))[0] + 1
    out = []
    for i in idx:
        e = (float(fine[i]), float(v[i]), 'PM' if d[i - 1] > 0 else 'BM')
        if out and out[-1][2] == e[2]:
            if (e[2] == 'PM' and e[1] > out[-1][1]) or (e[2] == 'BM' and e[1] < out[-1][1]):
                out[-1] = e
            continue
        if out and abs(e[0] - out[-1][0]) < 3:
            continue
        out.append(e)
    return out, cs


def secondary(ref_h, hours, corr, me_range, ve_range):
    """Même calcul que tides_ports.secondary() (séries sans marge)."""
    ex, cs = extremes(ref_h, hours)
    sec = []
    for k, (t, h, typ) in enumerate(ex):
        nb = [e for e in ex[max(0, k - 1):k + 2] if e[2] != typ]
        rng = abs(h - np.mean([e[1] for e in nb])) if nb else (me_range + ve_range) / 2
        w = float(np.clip((rng - me_range) / (ve_range - me_range), -0.3, 1.3))
        dtm = corr['pm_dt' if typ == 'PM' else 'bm_dt']; dhm = corr['pm_dh' if typ == 'PM' else 'bm_dh']
        sec.append((t + (dtm[1] + w * (dtm[0] - dtm[1])) / 60, h + dhm[1] + w * (dhm[0] - dhm[1]), t, h))
    out = np.full(len(hours), np.nan); j = 0
    for i, tau in enumerate(hours):
        if tau < sec[0][0] or tau > sec[-1][0]:
            continue
        while j < len(sec) - 2 and sec[j + 1][0] <= tau:
            j += 1
        a, b = sec[j], sec[j + 1]
        f = (tau - a[0]) / (b[0] - a[0]); tref = a[2] + f * (b[2] - a[2])
        out[i] = a[1] + (float(cs(tref)) - a[3]) * (b[1] - a[1]) / (b[3] - a[3]) if b[3] != a[3] else a[1]
    return out


def match(a, b, tol=3):
    """Associe chaque extrême de a à l'extrême de même type de b le plus proche (< tol h)."""
    pairs = []
    for t, h, typ in a:
        c = [e for e in b if e[2] == typ and abs(e[0] - t) < tol]
        if c:
            e = min(c, key=lambda e: abs(e[0] - t)); pairs.append(((t, h, typ), e))
    return pairs


def ranges(ex):
    out = {}
    for k, (t, h, typ) in enumerate(ex):
        nb = [e for e in ex[max(0, k - 1):k + 2] if e[2] != typ]
        out[t] = abs(h - np.mean([e[1] for e in nb])) if nb else np.nan
    return out


def stats(pairs, label):
    for typ in ('PM', 'BM'):
        p = [(x, y) for x, y in pairs if x[2] == typ]
        dtm = np.array([(y[0] - x[0]) * 60 for x, y in p]); dh = np.array([y[1] - x[1] for x, y in p])
        print(f'  {label} {typ}: n={len(p):3d}  écart heure médian {np.median(dtm):+5.0f} min (max {np.abs(dtm).max():3.0f})'
              f'  hauteur médiane {np.median(dh):+.2f} m (max {np.abs(dh).max():.2f})')


N = len(serie('cherbourg')); hours = np.arange(N, dtype=float)
REF = {'cherbourg': ('Cherbourg', serie('cherbourg')), 'dielette': ('Diélette', serie('dielette'))}
print('Contrôle de nos séries face aux prédictions publiées (décembre 2026) :')
_m, _ = extremes(serie('saintvaast'), hours); stats(match(table('saintvaast'), [e for e in _m if e[0] < 31 * 24]), 'Saint-Vaast (actuel)')
for key, (site, h) in REF.items():
    mine, _ = extremes(h, hours)
    shom = table(key)
    stats(match(shom, [e for e in mine if e[0] < 31 * 24]), site)

NEW = {'carteret': ('dielette', 'Carteret'), 'portbail': ('dielette', 'Portbail'),
       'saintgermain': ('dielette', 'Saint-Germain-sur-Ay'), 'saintmarcouf': ('cherbourg', 'Îles Saint-Marcouf'),
       'saintvaast': ('cherbourg', 'Saint-Vaast-la-Hougue'), 'grandcamp': ('cherbourg', 'Grandcamp (Entrée chenal de Carentan)')}
CORR = {}
print('\nCorrections ajustées (port rattaché - port de référence, d\'après les tables publiées) :')
for port, (ref, site) in NEW.items():
    me, ve = R(REF[ref][0])
    shom_ref = table(ref); rng = ranges(shom_ref)
    pairs = match(table(port), shom_ref)
    corr = {}
    for typ, key in (('PM', 'pm'), ('BM', 'bm')):
        p = [(x, y) for x, y in pairs if x[2] == typ and not np.isnan(rng[y[0]])]
        w = np.array([(rng[y[0]] - me) / (ve - me) for x, y in p])
        dtm = np.array([(x[0] - y[0]) * 60 for x, y in p]); dh = np.array([x[1] - y[1] for x, y in p])
        A = np.c_[np.ones_like(w), w]
        (a, b), *_ = np.linalg.lstsq(A, dtm, rcond=None)
        (c, d), *_ = np.linalg.lstsq(A, dh, rcond=None)
        rt = np.sqrt(np.mean((A @ [a, b] - dtm) ** 2)); rh = np.sqrt(np.mean((A @ [c, d] - dh) ** 2))
        corr[key + '_dt'] = (round(a + b), round(a)); corr[key + '_dh'] = (round(c + d, 2), round(c, 2))
        print(f'  {port:12s} {typ}: n={len(p):3d} w∈[{w.min():.2f},{w.max():.2f}]  dt VE {a + b:+5.1f} ME {a:+5.1f} min (rms {rt:.1f})'
              f'  dh VE {c + d:+.2f} ME {c:+.2f} m (rms {rh:.2f})')
    CORR[port] = corr

print('\nErreur de bout en bout (notre série de référence + corrections, face au port publié) :')
for port, (ref, site) in NEW.items():
    me, ve = R(REF[ref][0])
    s = secondary(REF[ref][1], hours, CORR[port], me, ve)
    ok = ~np.isnan(s)
    mine, _ = extremes(np.where(ok, s, np.interp(hours, hours[ok], s[ok])), hours)
    stats(match(table(port), [e for e in mine if 6 < e[0] < 31 * 24 - 6]), port)
json.dump(CORR, open(D + 'ext/tide_corr.json', 'w'), indent=1)
print('\n', json.dumps(CORR, ensure_ascii=False))
