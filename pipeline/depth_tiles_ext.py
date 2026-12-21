"""Profondeur au doigt sur les zones d'extension (déc. 2026) : Litto3D 5 m seul (pas de levés anciens ici).

Complète les dalles existantes (data/depth/{i}_{j}.png, même grille WGS84) : un pixel déjà renseigné par le
premier passage (Litto3D ou levé) est conservé ; un pixel vide prend la sonde des grilles ext/z5_<région>.npy.
Sonde = zéro hydrographique du site RAM le plus proche (12 sites) - altitude Litto3D (IGN69).
Met à jour data/depth/index.json (liste des dalles, sites de marée des nouvelles côtes)."""
import json, math, numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.spatial import cKDTree

D = '/home/claude/data/'
E = D + 'ext/'
OUT = '/home/claude/spots-chasse/data/depth/'
idx = json.load(open(OUT + 'index.json'))
LON0, LAT1, DLON, DLAT, N = idx['lon0'], idx['lat1'], idx['dlon'], idx['dlat'], idx['n']
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
RES = 5
GRIDS = {'ouest': (345000, 6955000, 5000, 10000), 'est': (385000, 6960000, 4000, 9000)}
TIDE_PORT = {'Cherbourg': 'cherbourg', 'Omonville-la-Rogue': 'omonville', 'Barfleur': 'barfleur',
             'Saint-Vaast-la-Hougue': 'saintvaast', 'Goury': 'goury', 'Herqueville': 'dielette', 'Diélette': 'dielette',
             'Carteret': 'carteret', 'Portbail': 'portbail', 'Saint-Germain-sur-Ay': 'saintgermain',
             'Îles Saint-Marcouf': 'saintmarcouf', 'Grandcamp (Entrée chenal de Carentan)': 'veys'}

ram = [f['properties'] for f in json.load(open(E + 'ram.json'))['features']]
sxy = np.array([to93(r['longitude'], r['latitude']) for r in ram])
szh = np.array([r['zh_ref'] for r in ram], np.float32)
tree = cKDTree(sxy)
grids = [(X0, Y1, W, H, np.load(E + f'z5_{reg}.npy', mmap_mode='r')) for reg, (X0, Y1, W, H) in GRIDS.items()]

# étendue des dalles : jusqu'à 49,20° N et 1,05° O
NI = int(math.ceil((-1.05 - LON0) / (N * DLON)))
NJ = int(math.ceil((LAT1 - 49.20) / (N * DLAT)))
have = set(idx['tiles'])
added, updated, filled = [], [], 0
for j in range(NJ):
    for i in range(NI):
        lo0, lo1 = LON0 + i * N * DLON, LON0 + (i + 1) * N * DLON
        la1, la0 = LAT1 - j * N * DLAT, LAT1 - (j + 1) * N * DLAT
        cx, cy = to93([lo0, lo1, lo0, lo1], [la0, la0, la1, la1])
        if not any(min(cx) < X0 + W * RES and max(cx) > X0 and min(cy) < Y1 and max(cy) > Y1 - H * RES for X0, Y1, W, H, _ in grids):
            continue
        lons = LON0 + (i * N + np.arange(N) + 0.5) * DLON
        lats = LAT1 - (j * N + np.arange(N) + 0.5) * DLAT
        LO, LA = np.meshgrid(lons, lats)
        x, y = to93(LO, LA)
        z = np.full((N, N), np.nan, np.float32)
        for X0, Y1, W, H, g in grids:
            cc = np.rint((x - X0) / RES).astype(np.int64); rr = np.rint((Y1 - y) / RES).astype(np.int64)
            ins = (cc >= 0) & (cc < W) & (rr >= 0) & (rr < H) & np.isnan(z)
            if ins.any():
                z[ins] = np.asarray(g[rr[ins], cc[ins]])
        if np.isnan(z).all():
            continue
        new = szh[tree.query(np.c_[x.ravel(), y.ravel()])[1]].reshape(N, N) - z
        new[new < -9] = np.nan                                    # terre (plus de 9 m au-dessus du zéro)
        key = f'{i}_{j}'
        if key in have:
            a = np.asarray(Image.open(f'{OUT}{key}.png').convert('RGB')).astype(np.uint16)
            src = a[..., 2].astype(np.uint8)
            val = np.where(src > 0, (a[..., 0] * 256 + a[..., 1]) / 100 - 10, np.nan).astype(np.float32)
        else:
            src = np.zeros((N, N), np.uint8); val = np.full((N, N), np.nan, np.float32)
        add = (src == 0) & ~np.isnan(new)
        if not add.any():
            continue
        val[add] = new[add]; src[add] = 1; filled += int(add.sum())
        v = np.zeros((N, N), np.uint16); ok = src > 0
        v[ok] = np.clip(np.rint((val[ok] + 10) * 100), 1, 65535).astype(np.uint16)
        rgb = np.dstack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), src])
        Image.fromarray(rgb, 'RGB').save(f'{OUT}{key}.png', optimize=False, compress_level=9)
        (updated if key in have else added).append(key)

idx['tiles'] = sorted(have | set(added), key=lambda k: (int(k.split('_')[1]), int(k.split('_')[0])))
known = {s['name'] for s in idx['sites']}
for r in ram:
    if r['site'] not in known:
        idx['sites'].append({'name': r['site'], 'lat': round(r['latitude'], 5), 'lon': round(r['longitude'], 5),
                             'port': TIDE_PORT.get(r['site'], 'cherbourg')})
idx['source'] = ('Litto3D NHDF 2016-2018 (Shom/IGN) ; levés bathymétriques Shom 1900-2019 (Nord-Cotentin) ; '
                 'Licence Ouverte 2.0')
json.dump(idx, open(OUT + 'index.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(added), 'dalles ajoutées,', len(updated), 'complétées,', filled, 'pixels ;', len(idx['tiles']), 'dalles au total ;',
      len(idx['sites']), 'sites de marée')
