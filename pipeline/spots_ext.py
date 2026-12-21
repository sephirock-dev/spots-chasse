"""Génère les spots des zones d'extension (déc. 2026) avec les mêmes règles que spots.py.

Usage : python3 spots_ext.py ouest|est
  ouest : côte ouest, du cap de Flamanville au havre de Saint-Germain-sur-Ay
  est   : côte est, de Quinéville à la baie des Veys (Utah Beach, pointe de Brévands), îles Saint-Marcouf
Les cellules déjà couvertes par la grille du Nord-Cotentin (z5.npy) sont écartées : les spots existants
et leurs identifiants ne changent pas. Seuil de rugosité bas calé sur la région, seuil haut du premier passage (voir § 4).
Sorties : ext/spots_<région>.geojson (identifiants provisoires) et ext/z5_<région>.npy (MNT complet).

Entrées (données ouvertes Shom) :
  - Litto3D NHDF 2016-2018, MNT 5 m (altitudes IGN69)          Licence Ouverte
  - Natures de fond au 1/50 000                                Licence Ouverte
  - Limite terre-mer (polygones terre)                         Licence Ouverte
  - Références altimétriques maritimes (zéro hydro / IGN69)    Licence Ouverte
  - Réglementation navigation (cultures marines, zones)        Licence Ouverte
  - Courants de marée 2D, vitesses max (sert à un indicateur)
Sortie : spots.geojson (WGS84)
"""
import glob, json, math, sys, warnings
warnings.filterwarnings("ignore")
import numpy as np
from scipy import ndimage as ndi
from shapely.geometry import shape, mapping, Point
from shapely.ops import unary_union, transform as shp_tr
from pyproj import Transformer
import rasterio.features
from rasterio.transform import Affine

D = '/home/claude/data/'
E = D + 'ext/'
REGION = sys.argv[1]
GRIDS = {'ouest': (345000, 6955000, 5000, 10000),   # 345-370 km E, 6905-6955 km N
         'est': (385000, 6960000, 4000, 9000)}      # 385-405 km E, 6915-6960 km N
X0, Y1, W, H = GRIDS[REGION]
RES = 5                                    # centres de cellules : x = X0 + 5c, y = Y1 - 5r
TR = Affine(RES, 0, X0 - RES / 2, 0, -RES, Y1 + RES / 2)
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform

def log(*a):
    print(*a, flush=True)

# ---------------------------------------------------------------- 1. MNT 5 m
z = np.full((H, W), np.nan, np.float32)
files = glob.glob(D + 'l3d/mnt5/**/*.asc', recursive=True)
for f in files:
    with open(f) as fh:
        hdr = {}
        for _ in range(6):
            k, v = fh.readline().split()
            hdr[k.lower()] = float(v)
        nr, nc = int(hdr['nrows']), int(hdr['ncols'])
        xc = hdr.get('xllcenter', hdr.get('xllcorner', 0) + RES / 2); yc = hdr.get('yllcenter', hdr.get('yllcorner', 0) + RES / 2)
        if xc < X0 - RES or xc + nc * RES > X0 + W * RES + RES or yc < Y1 - H * RES - RES or yc + nr * RES > Y1 + RES:
            continue
        a = np.array(fh.read().split(), dtype=np.float32).reshape(nr, nc)
    a[a <= -9999] = np.nan
    cs = hdr.get('cellsize', RES)
    if 'xllcorner' in hdr:
        hdr['xllcenter'] = hdr['xllcorner'] + cs / 2
        hdr['yllcenter'] = hdr['yllcorner'] + cs / 2
    if abs(cs - RES) > 1e-6:
        continue
    c0 = int(round((hdr['xllcenter'] - X0) / RES))
    r0 = int(round((Y1 - (hdr['yllcenter'] + (nr - 1) * RES)) / RES))
    if c0 < 0 or r0 < 0 or c0 + nc > W or r0 + nr > H:
        continue
    sub = z[r0:r0 + nr, c0:c0 + nc]
    m = ~np.isnan(a)
    sub[m] = a[m]
np.save(E + f'z5_{REGION}.npy', z)          # MNT complet (profondeur au doigt, bande des 300 m)
# cellules déjà traitées par le premier passage (grille 340-400 km E, 6945-6980 km N) : écartées
old = np.load(D + 'z5.npy', mmap_mode='r')
dr, dc = (6980000 - Y1) // RES, (X0 - 340000) // RES
r0o, r1o = max(0, -dr), min(H, 7000 - dr); c0o, c1o = max(0, -dc), min(W, 12000 - dc)
if r1o > r0o and c1o > c0o:
    ov = ~np.isnan(np.asarray(old[r0o + dr:r1o + dr, c0o + dc:c1o + dc]))
    z[r0o:r1o, c0o:c1o][ov] = np.nan
    log('cellules déjà couvertes par le premier passage, écartées :', int(ov.sum()))
del old
log('MNT :', len(files), 'dalles, cellules valides', int((~np.isnan(z)).sum()))

# ---------------------------------------------------------------- 2. couches vecteur
def load(fn):
    return json.load(open(E + fn))['features']

def g93(geom):
    return shp_tr(to93, shape(geom))

land_polys = [g93(f['geometry']) for f in load('limtm.json')]
land = rasterio.features.rasterize(((g, 1) for g in land_polys), out_shape=(H, W), transform=TR, dtype='uint8')

NDF = {'NFRoche': 1, 'NFCo': 1,
       'NFC': 2, 'NFCG': 2, 'NFCS': 2, 'NFCV': 2,
       'NFG': 3, 'NFGC': 3, 'NFGS': 3, 'NFGSV': 3, 'NFGV': 3,
       'NFS': 4, 'NFSC': 4, 'NFSG': 4, 'NFSGV': 4, 'NFSV': 4, 'NFSSi': 4,
       'NFSF': 5, 'NFSFC': 5, 'NFSFG': 5, 'NFSFSi': 5, 'NFSFV': 5}
ndf_feats = load('ndf.json')
shapes = []
for f in ndf_feats:
    code = NDF.get(f['properties']['typelem'], 6 if f['properties']['typelem'] else 0)
    shapes.append((g93(f['geometry']), code))
ndf = rasterio.features.rasterize(shapes, out_shape=(H, W), transform=TR, dtype='uint8')

# zones interdites ou réglementées : cultures marines (+150 m), zones portuaires / militaires
nogo_geoms = []
for f in load('marcul.json'):
    nogo_geoms.append(g93(f['geometry']).buffer(150))
for f in load('marcul_pt.json'):
    nogo_geoms.append(g93(f['geometry']).buffer(150))
BAD = {'3', '4', '7', '11', '12'}      # pêche interdite/réglementée, accès interdit, plongée interdite/réglementée
for f in load('resare.json'):
    p = f['properties']
    codes = set((p.get('restrn') or '').split(','))
    g = g93(f['geometry'])
    rade = '27' in codes and g.area < 20e6            # rade de Cherbourg (intérieur des digues)
    passe = (p.get('objnam') or '').startswith('Passe')
    if codes & BAD or p.get('catrea') == '9' or rade or passe:
        nogo_geoms.append(g)
nogo = rasterio.features.rasterize(((g, 1) for g in nogo_geoms), out_shape=(H, W), transform=TR, dtype='uint8')

# courant max (nœuds, vives-eaux) – sert seulement d'indicateur
vmax = np.zeros((H, W), np.float32)
vf = load('vmax.json')
vshapes = sorted(((g93(f['geometry']), float(f['properties']['vmax'])) for f in vf), key=lambda t: t[1])
vmax = rasterio.features.rasterize(vshapes, out_shape=(H, W), transform=TR, dtype='float32')

# ---------------------------------------------------------------- 3. zéro hydrographique
ram = [f['properties'] for f in load('ram.json')]
sites = [(r['site'], *to93(r['longitude'], r['latitude']), r['zh_ref'], r) for r in ram]
step = 20  # 100 m
rr, cc = np.mgrid[0:H:step, 0:W:step]
xs, ys = X0 + cc * RES, Y1 - rr * RES
dist = np.stack([np.hypot(xs - sx, ys - sy) for _, sx, sy, _, _ in sites])
near = np.argmin(dist, axis=0)
near_full = np.kron(near, np.ones((step, step), np.int16))[:H, :W]
zh_ref = np.array([s[3] for s in sites], np.float32)[near_full]
sond = zh_ref - z                     # sonde : profondeur sous le zéro hydro (m, positif = sous l'eau à BM 0)
water = ~np.isnan(z) & (land == 0)
log('cellules en mer avec MNT', int(water.sum()))

# ---------------------------------------------------------------- 4. relief
tri_sum = np.zeros((H, W), np.float32)
cnt = np.zeros((H, W), np.uint8)
for dr in (-1, 0, 1):
    for dc in (-1, 0, 1):
        if dr or dc:
            d = np.abs(z - np.roll(np.roll(z, dr, 0), dc, 1))
            v = ~np.isnan(d)
            tri_sum[v] += d[v]
            cnt += v
            del d, v
tri = np.where(cnt > 0, tri_sum / np.maximum(cnt, 1), np.nan).astype(np.float32)
del tri_sum, cnt
def nan_smooth(a, size):
    v = ~np.isnan(a)
    num = ndi.uniform_filter(np.where(v, a, 0).astype(np.float32), size)
    den = ndi.uniform_filter(v.astype(np.float32), size)
    out = np.where(den > 0.2, num / np.maximum(den, 1e-6), np.nan).astype(np.float32)
    return out
tri_s = nan_smooth(np.abs(z - nan_smooth(z, 3)), 5)    # rugosité détendancée (~25 m), insensible à la pente
del tri
gy, gx = np.gradient(z, RES)
slope = np.degrees(np.arctan(np.hypot(gx, gy))).astype(np.float32)
del gx, gy
slope_s = nan_smooth(slope, 5)
del slope
# cohérence du tenseur de structure (sur le relief détendancé à 100 m) : proche de 1 pour des rides ou dunes de sable
# (crêtes parallèles), 0,2 à 0,6 sur la roche. Sert à ne pas prendre des champs de rides pour de la roche quand
# seule la rugosité (et non la carte des fonds) dit « rocheux ».
zd = z - nan_smooth(z, 21)
zd = np.where(np.isnan(zd), 0, zd).astype(np.float32)
dy_, dx_ = np.gradient(zd, RES)
del zd
jxx = ndi.gaussian_filter(dx_ * dx_, 6); jyy = ndi.gaussian_filter(dy_ * dy_, 6); jxy = ndi.gaussian_filter(dx_ * dy_, 6)
del dx_, dy_
coh = (np.sqrt((jxx - jyy) ** 2 + 4 * jxy ** 2) / (jxx + jyy + 1e-9)).astype(np.float32)
del jxx, jyy, jxy
COH_MAX = 0.75

sub = water & (sond > 0.5) & (sond < 20)
for code, name in ((1, 'roche'), (2, 'cailloutis'), (3, 'gravier'), (4, 'sable'), (5, 'sable fin'), (0, 'inconnu')):
    m = sub & (ndf == code)
    if m.sum() > 100:
        q = np.nanpercentile(tri_s[m], [10, 25, 50, 75, 90])
        log(f'TRI lissé {name:10s} n={int(m.sum()):8d}  p10-90 =', np.round(q, 3))

# seuils calibrés sur les classes de la carte des fonds (voir sortie ci-dessus)
roche_m = sub & (ndf == 1)
sable_m = sub & np.isin(ndf, (3, 4, 5))
# seuil bas (roche cartographiée assez rugueuse) : même calage relatif que le premier passage, fait sur la région,
# car le relief Litto3D est plus lisse ici (roche p20 ≈ 0,015 contre 0,024 au nord).
# seuil haut (« rugueux quelle que soit la carte ») : jamais sous celui du premier passage (0,142). Calé sur la région
# (0,04 à 0,07), il classait en roche des champs de rides de sable : 60 % des zones à homard sans roche sur la carte,
# contre 3 % au nord.
T_LOW = float(np.nanpercentile(tri_s[roche_m], 20)) if roche_m.any() else 0.024
T_HIGH = max(float(np.nanpercentile(tri_s[sable_m], 90)) if sable_m.any() else 0.0, 0.14213337004184723)
log('seuils TRI : bas', round(T_LOW, 3), 'haut', round(T_HIGH, 3), '(premier passage : 0,024 / 0,142)')

rocky = water & ((np.isin(ndf, (1, 2)) & (tri_s > T_LOW)) | ((tri_s > T_HIGH) & (coh < COH_MAX)))
log('rugueux hors carte écartés comme rides de sable :', int((water & ~np.isin(ndf, (1, 2)) & (tri_s > T_HIGH) & (coh >= COH_MAX)).sum()), 'cellules')
soft = water & ~rocky & ((np.isin(ndf, (3, 4, 5)) & (tri_s < T_HIGH)) | (np.isin(ndf, (0, 1, 2)) & (tri_s < T_LOW)))
soft_conf = soft & np.isin(ndf, (3, 4, 5))            # fond meuble confirmé par la carte des fonds

# ---------------------------------------------------------------- 5. masques par type
ok = water & (nogo == 0)
masks = {
    'sj': ok & soft & (ndf != 6) & (sond >= 0.5) & (sond <= 14),
    'homard': ok & rocky & (sond >= -0.5) & (sond <= 10),
    'poisson': ok & rocky & (sond >= 1) & (sond <= 15) & ((slope_s > 8) | (tri_s > T_HIGH)),
}

def clean(m, min_cells):
    m = ndi.binary_opening(m, iterations=1)
    m = ndi.binary_closing(m, iterations=2)
    lab, n = ndi.label(m, structure=np.ones((3, 3)))
    if n == 0:
        return m
    sizes = ndi.sum(m, lab, index=np.arange(1, n + 1))
    keep = np.zeros(n + 1, bool)
    keep[1:] = sizes >= min_cells
    return keep[lab]

dist_c = ndi.distance_transform_edt(land[::5, ::5] == 0) * RES * 5

# ---------------------------------------------------------------- 6. exposition (fetch sur 16 directions)
PAD = 20000
FX0, FY1 = X0 - PAD, Y1 + PAD
land_c = rasterio.features.rasterize(((g, 1) for g in land_polys), out_shape=((H * RES + 2 * PAD) // 25, (W * RES + 2 * PAD) // 25),
                                     transform=Affine(25, 0, FX0, 0, -25, FY1), dtype='uint8')
def fetch16(x, y, maxd=30000, st=25):
    out = []
    for k in range(16):
        a = math.radians(k * 22.5)                       # direction d'où vient le vent : 0 = N
        dx, dy = math.sin(a), math.cos(a)
        d = st
        hit = maxd
        while d < maxd:
            px, py = x + dx * d, y + dy * d
            c = int((px - FX0) / 25); r = int((FY1 - py) / 25)
            if 0 <= r < land_c.shape[0] and 0 <= c < land_c.shape[1]:
                if land_c[r, c]:
                    hit = d; break
            else:
                break
            d += st if d < 2000 else st * 4
        out.append(int(hit))
    return out

# ---------------------------------------------------------------- 7. localités (≈) pour nommer les zones
PLACES = [('Flamanville', -1.882, 49.535), ('Diélette', -1.861, 49.553), ('Siouville', -1.846, 49.562),
          ('Biville', -1.840, 49.610), ('Vauville', -1.865, 49.630), ('Herqueville', -1.875, 49.657),
          ('Nez de Jobourg', -1.935, 49.677), ('Écalgrain', -1.937, 49.694), ('Goury', -1.947, 49.715),
          ('Port Racine', -1.891, 49.716), ('Omonville-la-Rogue', -1.836, 49.708), ('Le Mermistin', -1.7728, 49.7037),
          ('Landemer', -1.792, 49.700), ('Gréville', -1.775, 49.695), ('Urville', -1.748, 49.684),
          ('Nacqueville', -1.733, 49.676), ('Pointe de Nacqueville', -1.713, 49.6772), ('Querqueville', -1.692, 49.668),
          ('Cherbourg', -1.620, 49.650), ('Collignon', -1.566, 49.655), ('Bretteville', -1.527, 49.662),
          ('Maupertus', -1.492, 49.674), ('Cap Lévi', -1.472, 49.694), ('Fermanville', -1.448, 49.690),
          ('Cosqueville', -1.415, 49.698), ('Vicq-sur-Mer', -1.372, 49.698), ('Néville', -1.330, 49.697),
          ('Gatteville', -1.266, 49.697), ('Barfleur', -1.262, 49.671), ('Montfarville', -1.258, 49.652),
          ('Réville', -1.235, 49.617), ('Pointe de Saire', -1.229, 49.608), ('Saint-Vaast', -1.262, 49.588),
          ('Tatihou', -1.245, 49.590), ('Quettehou', -1.290, 49.594), ('Morsalines', -1.305, 49.572),
          ('Quinéville', -1.292, 49.515),
          # extension côte ouest (du nord au sud)
          ('Sciotot', -1.852, 49.505), ('Le Rozel', -1.846, 49.481), ('Surtainville', -1.833, 49.459),
          ('Baubigny', -1.825, 49.430), ('Hatainville', -1.818, 49.400), ('Cap de Carteret', -1.812, 49.374),
          ('Carteret', -1.792, 49.371), ('Barneville-Plage', -1.778, 49.363), ('Saint-Georges-de-la-Rivière', -1.755, 49.350),
          ('Portbail', -1.718, 49.323), ('Denneville', -1.693, 49.300), ('Glatigny', -1.676, 49.283),
          ('Surville', -1.664, 49.268), ('Bretteville-sur-Ay', -1.648, 49.250), ('Saint-Germain-sur-Ay', -1.630, 49.230),
          # extension côte est (du nord au sud)
          ('Saint-Marcouf', -1.262, 49.488), ('Ravenoville', -1.236, 49.468), ('Saint-Martin-de-Varreville', -1.208, 49.433),
          ('Utah Beach', -1.176, 49.415), ('Le Grand Vey', -1.163, 49.377), ('Brévands', -1.126, 49.352),
          ('Îles Saint-Marcouf', -1.149, 49.495)]
places93 = [(n, *to93(lo, la)) for n, lo, la in PLACES]

def nearest_place(x, y):
    n, px, py = min(places93, key=lambda p: (p[1] - x) ** 2 + (p[2] - y) ** 2)
    return n, math.hypot(px - x, py - y)

TIDE_PORT = {'Cherbourg': 'cherbourg', 'Omonville-la-Rogue': 'omonville', 'Barfleur': 'barfleur',
             'Saint-Vaast-la-Hougue': 'saintvaast', 'Goury': 'goury', 'Herqueville': 'dielette', 'Diélette': 'dielette',
             'Carteret': 'carteret', 'Portbail': 'portbail', 'Saint-Germain-sur-Ay': 'saintgermain',
             'Îles Saint-Marcouf': 'saintmarcouf', 'Grandcamp (Entrée chenal de Carentan)': 'veys'}
BOTTOM = {0: 'inconnu', 1: 'roche', 2: 'cailloutis', 3: 'gravier', 4: 'sable', 5: 'sable fin', 6: 'vase'}

# ---------------------------------------------------------------- 8. découpage en spots
GRID = 500  # m : découpe des grandes zones
features = []
counter = {}
for typ, m in masks.items():
    m = clean(m, 150)                                   # >= 3 750 m²
    lab, n = ndi.label(m, structure=np.ones((3, 3)))
    rows, cols = np.nonzero(m)
    labs = lab[rows, cols].astype(np.int64)
    del lab
    cell = ((rows.astype(np.int64) * RES) // GRID) * 1000 + (cols.astype(np.int64) * RES) // GRID
    key = labs * 1_000_000 + cell
    uniq, inv = np.unique(key, return_inverse=True)
    order = np.argsort(inv, kind='stable')
    bounds = np.searchsorted(inv[order], np.arange(len(uniq) + 1))
    log(typ, 'composantes', n, 'morceaux', len(uniq))
    for i in range(len(uniq)):
        sel = order[bounds[i]:bounds[i + 1]]
        if len(sel) < 200:                              # < 5 000 m² : trop petit
            continue
        r, c = rows[sel], cols[sel]
        r0, r1, c0, c1 = r.min(), r.max() + 1, c.min(), c.max() + 1
        sub_m = np.zeros((r1 - r0, c1 - c0), np.uint8)
        sub_m[r - r0, c - c0] = 1
        sub_tr = TR * Affine.translation(c0, r0)
        polys = [shape(g) for g, v in rasterio.features.shapes(sub_m, mask=sub_m.astype(bool), transform=sub_tr) if v == 1]
        if not polys:
            continue
        poly = unary_union(polys).buffer(5, join_style=1).buffer(-5, join_style=1).simplify(6, preserve_topology=True)
        if poly.is_empty or poly.area < 5000:
            continue
        s = sond[r, c]; s = s[~np.isnan(s)]
        if len(s) == 0:
            continue
        b = ndf[r, c]
        comp = {BOTTOM[k]: round(float((b == k).mean()) * 100) for k in np.unique(b)}
        rough = float((rocky[r, c]).mean())
        conf_soft = float(soft_conf[r, c].mean())
        vm = float(np.percentile(vmax[r, c], 90))
        ds = float(np.median(dist_c[r // 5, c // 5]))
        rep = poly.representative_point()
        x, y = rep.x, rep.y
        site = sites[int(near_full[r[len(r) // 2], c[len(c) // 2]])]
        ramp = site[4]
        mlw = (ramp['bmve'] + ramp['bmme']) / 2          # basse mer moyenne au-dessus du zéro
        s50, s10, s90 = (float(np.percentile(s, q)) for q in (50, 10, 90))
        d_low = s50 + mlw                                # profondeur réelle typique à basse mer
        if vm >= 3 or d_low > 9 or ds > 800:
            level = 'confirme'
        elif vm >= 2 or d_low > 5 or ds > 300:
            level = 'intermediaire'
        else:
            level = 'debutant'
        place, pd = nearest_place(x, y)
        counter[place] = counter.get(place, 0) + 1
        lon, lat = to84(x, y)
        fetch = fetch16(x, y)
        g84 = shp_tr(to84, poly)
        features.append({
            'type': 'Feature',
            'geometry': mapping(g84),
            'properties': {
                'id': f'{typ}-{len(features) + 1}',
                'type': typ,
                'name': f"{place} {counter[place]}",
                'place': place,
                'level': level,
                'lat': round(lat, 6), 'lon': round(lon, 6),
                'area': int(poly.area),
                'sond_min': round(float(s.min()), 1), 'sond_p10': round(s10, 1), 'sond_med': round(s50, 1),
                'sond_p90': round(s90, 1), 'sond_max': round(float(s.max()), 1),
                'bottom': comp,
                'bottom_conf': 'carte' if conf_soft > 0.5 or comp.get('roche', 0) + comp.get('cailloutis', 0) > 50 else 'relief',
                'rough': round(rough, 2),
                'slope': round(float(np.nan_to_num(np.nanmedian(slope_s[r, c]))), 1),
                'vmax': round(vm, 1),
                'shore_m': int(ds),
                'port': TIDE_PORT.get(site[0], 'cherbourg'),
                'ram': site[0],
                'zh_ref': site[3],
                'fetch': fetch,
            }})
log('spots', len(features), {t: sum(1 for f in features if f['properties']['type'] == t) for t in masks})

# eaux de Jersey (accord de Saint-Hélier, délimitation Shom) : à l'ouest de la ligne
from shapely.geometry import Polygon, LineString
jl = [f for f in load('delmar.json') if 'Jersey' in (f['properties'].get('description') or '')][0]['geometry']['coordinates']
north = [p for p in jl if p[1] >= 49.15]
jersey = Polygon([(north[0][0], 49.0)] + north + [(-3.0, north[-1][1]), (-3.0, 49.0)])
# département : la côte la plus proche doit être dans la Manche (50), pas le Calvados (14)
dep = {'50': [], '14': []}
for f in load('limtm.json'):
    dep.setdefault(f['properties'].get('numdep'), []).append(g93(f['geometry']))
manche, calva = unary_union(dep['50']), unary_union(dep['14']) if dep['14'] else None
kept, why = [], {}
for f in features:
    p = f['properties']; pt = Point(p['lon'], p['lat']); p93 = Point(*to93(p['lon'], p['lat']))
    if jersey.contains(pt):
        why['Jersey'] = why.get('Jersey', 0) + 1; continue
    if calva is not None and p93.distance(calva) < p93.distance(manche):
        why['Calvados'] = why.get('Calvados', 0) + 1; continue
    if REGION == 'ouest' and p['lat'] < 49.215:                # au sud du havre de Saint-Germain-sur-Ay
        why['sud'] = why.get('sud', 0) + 1; continue
    kept.append(f)
log('écartés', why, '| gardés', len(kept))
features = kept


def rnd(o):
    if isinstance(o, float):
        return round(o, 5)
    if isinstance(o, (list, tuple)):
        return [rnd(v) for v in o]
    if isinstance(o, dict):
        return {k: rnd(v) for k, v in o.items()}
    return o


for f in features:
    f['geometry'] = rnd(f['geometry'])
json.dump({'type': 'FeatureCollection', 'features': features,
           'meta': {'T_LOW': T_LOW, 'T_HIGH': T_HIGH}},
          open(E + f'spots_{REGION}.geojson', 'w'), ensure_ascii=False, separators=(',', ':'), allow_nan=False)
log('écrit', E + f'spots_{REGION}.geojson')
