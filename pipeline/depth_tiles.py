"""Grille de profondeur pour la « profondeur au doigt ».
Litto3D 5 m (sondes ZH) en priorité ; dans les trous, sondes des levés Shom (le plus récent par cellule),
recalées sur Litto3D par zone, interpolées à moins de 150 m d'une sonde.
Sortie : data/depth/{i}_{j}.png (grille WGS84 256x256, ~11 m) + data/depth/index.json"""
import glob, json, os, numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.interpolate import LinearNDInterpolator
from scipy.spatial import cKDTree
D = '/home/claude/data/'
OUT = '/home/claude/spots-chasse/data/depth/'
os.makedirs(OUT, exist_ok=True)
X0, Y1, RES, W, H = 340000, 6980000, 5, 12000, 7000
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
TIDE_PORT = {'Cherbourg': 'cherbourg', 'Omonville-la-Rogue': 'omonville', 'Barfleur': 'barfleur',
             'Saint-Vaast-la-Hougue': 'saintvaast', 'Goury': 'goury', 'Herqueville': 'dielette', 'Diélette': 'dielette'}

z = np.load(D + 'z5.npy')
ram = [f['properties'] for f in json.load(open(D + 'ram.json'))['features']]
sites = [(r['site'], *to93(r['longitude'], r['latitude']), r['zh_ref'], r['latitude'], r['longitude']) for r in ram]
step = 20
rr, cc = np.mgrid[0:H:step, 0:W:step]
near = np.argmin(np.stack([np.hypot(X0 + cc * RES - s[1], Y1 - rr * RES - s[2]) for s in sites]), axis=0).astype(np.int16)
zh = np.array([s[3] for s in sites], np.float32)
sond = zh[np.kron(near, np.ones((step, step), np.int16))[:H, :W]] - z
del z
print('Litto3D prêt', flush=True)

# --- levés : le plus récent par cellule, recalé par zone sur Litto3D (écart médian des cellules communes)
files = sorted(glob.glob(D + 'levés/S*.npz'), key=lambda f: os.path.basename(f))
idx_all, d_all, y_all = [], [], []
for f in files:
    a = np.load(f)
    if not len(a['idx']): continue
    yr = int(os.path.basename(f)[1:5])
    if yr < 1900: continue                     # levés du XIXe : position trop incertaine
    idx_all.append(a['idx']); d_all.append(a['d']); y_all.append(np.full(len(a['idx']), yr, np.int16))
idx = np.concatenate(idx_all); dd = np.concatenate(d_all); yy = np.concatenate(y_all)
o = np.lexsort((yy, idx))                      # par cellule, années croissantes : on garde la dernière
idx, dd, yy = idx[o], dd[o], yy[o]
last = np.r_[idx[1:] != idx[:-1], True]
idx, dd, yy = idx[last], dd[last], yy[last]
r, c = idx // W, idx % W
zone = near[r // step, c // step]
ls = sond[r, c]
both = ~np.isnan(ls) & (yy >= 1960)
offset = {}
for k in np.unique(zone):
    m = both & (zone == k)
    offset[int(k)] = float(np.median(ls[m] - dd[m])) if m.sum() > 300 else 0.2
dd = dd + np.array([offset[int(k)] for k in zone], np.float32)
print('recalage par zone :', {sites[k][0]: round(v, 2) for k, v in offset.items()}, flush=True)
hole = np.isnan(ls)
px, py = X0 + c[hole] * RES, Y1 - r[hole] * RES
pd_, pyr = dd[hole], yy[hole]
# agrégation à 20 m pour alléger la triangulation
key = (r[hole] // 4) * (W // 4) + (c[hole] // 4)
u, inv = np.unique(key, return_inverse=True)
cnt = np.bincount(inv)
gx = np.bincount(inv, px) / cnt; gy = np.bincount(inv, py) / cnt; gd = np.bincount(inv, pd_) / cnt
gyr = np.zeros(len(u), np.int16); np.maximum.at(gyr, inv, pyr)
# ancres Litto3D au bord des trous (évite les marches entre les deux sources)
from scipy import ndimage as ndi
valid = ~np.isnan(sond[::4, ::4])
edge = valid & ndi.binary_dilation(~valid, iterations=2)
er, ec = np.nonzero(edge)
ax, ay, ad = X0 + ec * 4 * RES, Y1 - er * 4 * RES, sond[er * 4, ec * 4]
tree_s = cKDTree(np.c_[gx, gy])
near_anchor = cKDTree(np.c_[ax, ay]).query(np.c_[gx, gy], k=1)[0] if len(ax) else None
keep_a = tree_s.query(np.c_[ax, ay], k=1, distance_upper_bound=300)[0] < 300
ax, ay, ad = ax[keep_a], ay[keep_a], ad[keep_a]
interp = LinearNDInterpolator(np.c_[np.r_[gx, ax], np.r_[gy, ay]], np.r_[gd, ad])
print('levés dans les trous :', len(gx), 'points (20 m) ;', len(ax), 'ancres Litto3D', flush=True)

# --- tuiles WGS84
LON0, LAT1, DLON, DLAT, N = -2.02, 49.78, 0.00015, 0.0001, 256
NI, NJ = int(np.ceil((-1.15 - LON0) / (N * DLON))), int(np.ceil((LAT1 - 49.50) / (N * DLAT)))
tiles = []
stats = {'laser': 0, 'levé': 0}
for j in range(NJ):
    for i in range(NI):
        lons = LON0 + (i * N + np.arange(N) + 0.5) * DLON
        lats = LAT1 - (j * N + np.arange(N) + 0.5) * DLAT
        LO, LA = np.meshgrid(lons, lats)
        x, y = to93(LO, LA)
        cc_ = np.rint((x - X0) / RES).astype(np.int64); rr_ = np.rint((Y1 - y) / RES).astype(np.int64)
        inside = (cc_ >= 0) & (cc_ < W) & (rr_ >= 0) & (rr_ < H)
        val = np.full((N, N), np.nan, np.float32); src = np.zeros((N, N), np.uint8)
        val[inside] = sond[rr_[inside], cc_[inside]]
        src[~np.isnan(val)] = 1
        miss = np.isnan(val)
        if miss.any() and len(gx):
            dist, k = tree_s.query(np.c_[x[miss], y[miss]], k=1, distance_upper_bound=150)
            ok = dist < 150
            if ok.any():
                mi = np.flatnonzero(miss.ravel())[ok]
                v = interp(x.ravel()[mi], y.ravel()[mi])
                good = ~np.isnan(v)
                val.ravel()[mi[good]] = v[good]
                src.ravel()[mi[good]] = (gyr[k[ok][good]] - 1800).clip(2, 255)
        val[val < -9] = np.nan; src[np.isnan(val)] = 0          # terre (plus de 9 m au-dessus du zéro)
        if not (src > 0).any(): continue
        stats['laser'] += int((src == 1).sum()); stats['levé'] += int((src > 1).sum())
        v = np.zeros((N, N), np.uint16)
        ok = src > 0
        v[ok] = np.clip(np.rint((val[ok] + 10) * 100), 1, 65535).astype(np.uint16)
        rgb = np.dstack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), src])
        Image.fromarray(rgb, 'RGB').save(f'{OUT}{i}_{j}.png', optimize=False, compress_level=9)
        tiles.append(f'{i}_{j}')
index = {'lon0': LON0, 'lat1': LAT1, 'dlon': DLON, 'dlat': DLAT, 'n': N, 'tiles': tiles,
         'enc': 'R*256+G = (sonde ZH + 10) * 100 ; B = 1 Litto3D, B = année - 1800 pour un levé, 0 = pas de donnée',
         'sites': [{'name': s[0], 'lat': round(s[4], 5), 'lon': round(s[5], 5), 'port': TIDE_PORT.get(s[0], 'cherbourg')} for s in sites],
         'offsets': {sites[k][0]: round(v, 2) for k, v in offset.items()},
         'source': 'Litto3D NHDF 2016-2018 (Shom/IGN) ; levés bathymétriques Shom 1900-2019 ; Licence Ouverte 2.0'}
json.dump(index, open(OUT + 'index.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(tiles), 'tuiles ;', stats, flush=True)
