"""Clarté de l'eau par satellite pour chaque spot : profondeur de Secchi (ZSD, m) de Copernicus Marine.

Lancé par GitHub Actions (.github/workflows/clarte.yml) plusieurs fois par jour ; le résultat est publié
sur la branche « clarte » (clarte.json), que l'app télécharge.

Méthode : service WMTS public de Copernicus Marine (sans compte). Pour chaque produit, les tuiles de la zone
sont demandées en niveaux de gris sur une échelle connue (lue dans la légende JSON), puis décodées en mètres.
Quelques points sont vérifiés avec GetFeatureInfo. Pour chaque spot : valeur du pixel, ou du pixel valide le
plus proche (nuages, bord de côte), d'abord dans le produit le plus fin et le plus récent, sinon dans le
produit « sans trous » à 4 km.
"""
import io, json, math, os, re, sys, time, datetime as dt
import xml.etree.ElementTree as ET
import numpy as np, requests
from PIL import Image

BASE = 'https://wmts.marine.copernicus.eu/teroWmts'
UA = {'User-Agent': 'spots-chasse/1.0 (+https://github.com/sephirock-dev/spots-chasse)'}
BBOX = (-1.98, 49.20, -1.05, 49.75)   # du havre de Saint-Germain-sur-Ay à Barfleur, baie des Veys comprise
MARGIN = 0.06
Z = 10
NDAYS = 6
RANGE = (0, 30)
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'
os.makedirs(OUT, exist_ok=True)
LOG = []
def log(*a):
    s = ' '.join(str(x) for x in a); print(s, flush=True); LOG.append(s)

S = requests.Session(); S.headers.update(UA)
def get(url, params=None, tries=3):
    for k in range(tries):
        try:
            r = S.get(url, params=params, timeout=60)
            return r
        except Exception as e:
            log('  erreur réseau', type(e).__name__, str(e)[:120]); time.sleep(3 * (k + 1))
    return None

# ------------------------------------------------------------------ produits candidats (du plus fin au plus complet)
PRODUCTS = ['OCEANCOLOUR_ATL_BGC_L3_NRT_009_111', 'OCEANCOLOUR_ATL_BGC_L4_NRT_009_116',
            'OCEANCOLOUR_GLO_BGC_L3_NRT_009_101', 'OCEANCOLOUR_GLO_BGC_L4_NRT_009_102']
NS = {'w': 'http://www.opengis.net/wmts/1.0', 'ows': 'http://www.opengis.net/ows/1.1'}

def layers_of(product):
    r = get(f'{BASE}/{product}', {'SERVICE': 'WMTS', 'version': '1.0.0', 'REQUEST': 'GetCapabilities'})
    if r is None or r.status_code != 200:
        log(product, ': capacités indisponibles', r.status_code if r is not None else '-'); return []
    try: root = ET.fromstring(r.content)
    except Exception as e: log(product, ': XML illisible', e); return []
    out = []
    for L in root.iter('{%s}Layer' % NS['w']):
        ident = L.findtext('ows:Identifier', namespaces=NS) or ''
        if not ident.endswith('/ZSD'): continue
        times = []
        for D in L.iter('{%s}Dimension' % NS['w']):
            if (D.findtext('ows:Identifier', namespaces=NS) or '').lower() != 'time': continue
            for V in D.findall('w:Value', NS):
                times.append(V.text.strip())
        out.append({'id': ident, 'times': times})
    log(product, ':', len(out), 'couche(s) ZSD :', ', '.join(o['id'].split('/')[1] for o in out))
    return out

def last_days(times, n):
    """Dates (AAAA-MM-JJ) disponibles les plus récentes, d'après la dimension « time » des capacités."""
    days = set()
    for v in times:
        if '/' in v:
            a, b, *_ = v.split('/')
            try:
                end = dt.date.fromisoformat(b[:10]); start = dt.date.fromisoformat(a[:10])
            except ValueError: continue
            d = end
            while d >= start and len(days) < 400:
                days.add(d.isoformat()); d -= dt.timedelta(days=1)
        else:
            for x in re.split(r'[,\s]+', v):
                if re.match(r'\d{4}-\d{2}-\d{2}', x): days.add(x[:10])
    return sorted(days, reverse=True)[:n]

def rank(layer_id):
    ds = layer_id.split('/')[1]
    if '_atl_' in ds and 'l3' in ds and '300m' in ds: return 1
    if '_atl_' in ds and 'l3' in ds: return 0
    if '_atl_' in ds and 'l4' in ds: return 2
    if '_glo_' in ds and 'l3' in ds: return 3
    return 4

def resol_km(layer_id):
    m = re.search(r'(\d+)(m|km)_', layer_id.split('/')[1] + '_')
    if not m: return 4
    return int(m.group(1)) / (1000 if m.group(2) == 'm' else 1)

# ------------------------------------------------------------------ tuiles
def tile_xy(lon, lat, z=Z):
    n = 2 ** z * 256
    x = (lon + 180) / 360 * n
    lr = math.radians(lat)
    y = (1 - math.log(math.tan(lr) + 1 / math.cos(lr)) / math.pi) / 2 * n
    return x, y

X0, Y0 = tile_xy(BBOX[0] - MARGIN, BBOX[3] + MARGIN)
X1, Y1 = tile_xy(BBOX[2] + MARGIN, BBOX[1] - MARGIN)
TX = range(int(X0 // 256), int(X1 // 256) + 1)
TY = range(int(Y0 // 256), int(Y1 // 256) + 1)
OX, OY = TX[0] * 256, TY[0] * 256

def legend(layer, style):
    r = get(BASE, {'SERVICE': 'WMTS', 'REQUEST': 'GetLegend', 'VERSION': '1.0.0', 'LAYER': layer, 'STYLE': style, 'FORMAT': 'application/json'})
    if r is None or r.status_code != 200: return None
    try: j = r.json()
    except Exception: return None
    c = j.get('continuous') if isinstance(j, dict) else None
    return c

def mosaic(layer, day, style):
    """Grille (m) de la zone pour une couche et un jour ; NaN = pas de donnée (nuage, terre)."""
    H, W = len(TY) * 256, len(TX) * 256
    g = np.full((H, W), np.nan, np.float32)
    got = 0
    for i, ty in enumerate(TY):
        for j, tx in enumerate(TX):
            r = get(BASE, {'SERVICE': 'WMTS', 'REQUEST': 'GetTile', 'VERSION': '1.0.0', 'LAYER': layer, 'STYLE': style,
                           'TILEMATRIXSET': 'EPSG:3857', 'TILEMATRIX': Z, 'TILEROW': ty, 'TILECOL': tx, 'FORMAT': 'image/png', 'TIME': day})
            if r is None or r.status_code != 200 or not r.headers.get('content-type', '').startswith('image'):
                if r is not None and got == 0 and i == 0 and j == 0: log('    tuile refusée', r.status_code, r.text[:200].replace('\n', ' '))
                continue
            im = np.asarray(Image.open(io.BytesIO(r.content)).convert('RGBA')).astype(np.float32)
            a = im[..., 3]; gray = im[..., 0]
            t = np.where(a > 0, gray, np.nan)  # niveau de gris brut 0-255, converti en mètres par calibrate()
            g[i * 256:(i + 1) * 256, j * 256:(j + 1) * 256] = t
            got += 1
    return g, got

def decode(t, cal):
    a, b = cal
    return np.maximum(a * t + b, 0.1)

def calibrate(lid, day, g, leg, n=24):
    """Relation niveau de gris -> mètres, mesurée avec GetFeatureInfo sur des pixels de niveaux variés.
    La palette « gray » du service n'est pas tout à fait linéaire sur l'échelle annoncée : on l'étalonne à chaque passage."""
    lo, hi = float(leg.get('valueMin', RANGE[0])), float(leg.get('valueMax', RANGE[1]))
    yy, xx = np.nonzero(np.isfinite(g))
    vals = g[yy, xx]
    levels = np.unique(np.quantile(vals, np.linspace(0.01, 0.99, n)).round())
    pairs = []
    for lv in levels:
        k = np.nonzero(vals == lv)[0]
        if not len(k): k = [int(np.argmin(np.abs(vals - lv)))]
        k = k[len(k) // 2]
        v, raw = feature_info(lid, day, xx[k] + OX + 0.5, yy[k] + OY + 0.5)
        if v is None:
            if not pairs: log('    GetFeatureInfo :', raw.replace('\n', ' ')[:300])
            continue
        pairs.append((float(vals[k]), v))
    if len(pairs) >= 4:
        x = np.array([p[0] for p in pairs]); y = np.array([p[1] for p in pairs])
        a, b = np.polyfit(x, y, 1)
        r = y - (a * x + b)
        log(f'    étalonnage sur {len(pairs)} pixels (gris {x.min():.0f}-{x.max():.0f}, {y.min():.1f}-{y.max():.1f} m) : écart type {np.sqrt((r ** 2).mean()):.2f} m, max {np.abs(r).max():.2f} m')
        return (float(a), float(b)), round(float(np.sqrt((r ** 2).mean())), 2)
    log('    étalonnage impossible : relation déduite de la légende, corrigée (mesures du 19/12/2026)')
    return ((hi - lo) / 255 * 1.068, lo + 0.648), None

def feature_info(layer, day, px, py):
    tx, ty = int(px // 256), int(py // 256)
    r = get(BASE, {'SERVICE': 'WMTS', 'REQUEST': 'GetFeatureInfo', 'VERSION': '1.0.0', 'LAYER': layer, 'STYLE': 'cmap:viridis',
                   'TILEMATRIXSET': 'EPSG:3857', 'TILEMATRIX': Z, 'TILEROW': ty, 'TILECOL': tx, 'I': int(px % 256), 'J': int(py % 256),
                   'INFOFORMAT': 'application/json', 'TIME': day})
    if r is None or r.status_code != 200: return None, (r.text[:300] if r is not None else 'pas de réponse')
    txt = r.text
    try: j = r.json()
    except Exception: return None, txt[:300]
    vals = []
    def walk(o, key=None):
        if isinstance(o, dict):
            for k, v in o.items(): walk(v, k)
        elif isinstance(o, list):
            for v in o: walk(v, key)
        elif isinstance(o, (int, float)) and key and re.fullmatch(r'(?i)value|zsd', key): vals.append(float(o))
    walk(j)
    return (vals[0] if vals else None), txt[:300]

# ------------------------------------------------------------------ spots
spots = json.load(open('data/spots.geojson'))['features']
pts = [(f['properties']['id'], f['properties']['lon'], f['properties']['lat']) for f in spots]

def lookup(grid, lon, lat, max_km):
    x, y = tile_xy(lon, lat); x -= OX; y -= OY
    m_px = 156543.03392 * math.cos(math.radians(lat)) / 2 ** Z
    r = int(max_km * 1000 / m_px) + 1
    xi, yi = int(x), int(y)
    y0, y1, x0, x1 = max(0, yi - r), min(grid.shape[0], yi + r + 1), max(0, xi - r), min(grid.shape[1], xi + r + 1)
    win = grid[y0:y1, x0:x1]
    ok = np.isfinite(win)
    if not ok.any(): return None
    yy, xx = np.nonzero(ok)
    d = np.hypot(yy + y0 + 0.5 - y, xx + x0 + 0.5 - x) * m_px
    k = int(np.argmin(d))
    if d[k] > max_km * 1000: return None
    return float(win[yy[k], xx[k]]), float(d[k])

# ------------------------------------------------------------------ main
t_start = time.time()
cands = []
for p in PRODUCTS: cands += layers_of(p)
cands = [c for c in cands if '_P1D' in c['id']]  # produits journaliers seulement (pas les moyennes mensuelles)
cands.sort(key=lambda c: rank(c['id']))
if not cands:
    log('Aucune couche ZSD trouvée.')
STYLES = [f'cmap:gray,range:{RANGE[0]}/{RANGE[1]}', f'cmap:gray,range={RANGE[0]}/{RANGE[1]}', 'cmap:gray']
layers_out, grids = [], {}   # grids[(li, day)] = grille en m
all_days = set()
for c in cands[:3]:
    lid = c['id']; days = last_days(c['times'], NDAYS)
    log('Couche', lid, '| jours :', ', '.join(days) or '(aucun dans les capacités)')
    if not days:
        today = dt.date.today(); days = [(today - dt.timedelta(days=k)).isoformat() for k in range(1, NDAYS + 1)]
    style, leg = None, None
    for st in STYLES:
        lg = legend(lid, st)
        if lg: style, leg = st, lg; break
    if not leg: log('  légende indisponible, couche ignorée'); continue
    log('  style', style, '| légende', {k: leg.get(k) for k in ('valueMin', 'valueMax', 'logScale', 'units', 'cmapName', 'clamp')})
    li = len(layers_out)
    layers_out.append({'id': lid, 'res_km': resol_km(lid), 'gapfree': 'l4' in lid.split('/')[1]})
    cal = None
    for day in days:
        t, got = mosaic(lid, day, style)
        if not got: log('  ', day, ': aucune tuile'); continue
        n = int(np.isfinite(t).sum())
        if not n: log('  ', day, ':', got, 'tuiles, aucun pixel valide (nuages)'); continue
        if cal is None:
            cal, rms = calibrate(lid, day, t, leg)
            layers_out[li]['etalonnage'] = [round(cal[0], 5), round(cal[1], 3), rms]
        g = decode(t, cal)
        log('  ', day, ':', got, 'tuiles,', n, 'pixels valides', f'(médiane {np.nanmedian(g):.1f} m)')
        grids[(li, day)] = g; all_days.add(day)

days_sorted = sorted(all_days, reverse=True)
res = {}
stats = {'spots': 0, 'fin': 0, 'comble': 0}
for sid, lon, lat in pts:
    readings = []
    for day in days_sorted:
        for li, L in enumerate(layers_out):
            g = grids.get((li, day))
            if g is None: continue
            hit = lookup(g, lon, lat, 3.0 if L['res_km'] <= 1 else 6.0)
            if hit:
                readings.append([days_sorted.index(day), round(hit[0] * 10), round(hit[1] / 100), li]); break
        if len(readings) >= 3: break
    if readings:
        res[sid] = readings; stats['spots'] += 1
        stats['comble' if layers_out[readings[0][3]]['gapfree'] else 'fin'] += 1
overlay = next((L['id'] for L in layers_out if not L['gapfree']), layers_out[0]['id'] if layers_out else None)
out = {'generated': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'attribution': 'E.U. Copernicus Marine Service Information',
       'note': 'zsd en dm, dist en hm ; lectures les plus récentes en premier : [jour, zsd, dist, couche]',
       'layers': layers_out, 'overlay': overlay, 'days': days_sorted, 'spots': res}
if res: json.dump(out, open(os.path.join(OUT, 'clarte.json'), 'w'), separators=(',', ':'))
else: log('Aucune valeur : le fichier précédent est conservé.')
log('Spots avec une valeur :', stats, '| durée', round(time.time() - t_start), 's')
open(os.path.join(OUT, 'log.txt'), 'w').write('\n'.join(LOG) + '\n')
