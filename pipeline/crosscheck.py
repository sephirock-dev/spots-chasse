"""Croise les sondes des levés Shom avec Litto3D (converti en sondes ZH comme dans spots.py)."""
import glob, json, os, numpy as np
from pyproj import Transformer
D = '/home/claude/data/'
X0, Y1, RES, W, H = 340000, 6980000, 5, 12000, 7000
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
z = np.load(D + 'z5.npy')
ram = [f['properties'] for f in json.load(open(D + 'ram.json'))['features']]
sites = [(r['site'], *to93(r['longitude'], r['latitude']), r['zh_ref']) for r in ram]
step = 20
rr, cc = np.mgrid[0:H:step, 0:W:step]
xs, ys = X0 + cc * RES, Y1 - rr * RES
near = np.argmin(np.stack([np.hypot(xs - sx, ys - sy) for _, sx, sy, _ in sites]), axis=0)
zh = np.array([s[3] for s in sites], np.float32)
def sond_at(idx):
    r, c = idx // W, idx % W
    return zh[near[r // step, c // step]] - z[r, c], near[r // step, c // step]
res = []
for f in sorted(glob.glob(D + 'levés/S*.npz')):
    a = np.load(f); sid = os.path.basename(f)[:-4]
    if not len(a['idx']): continue
    s, site = sond_at(a['idx'])
    ok = ~np.isnan(s)
    if ok.sum() < 30: continue
    diff = a['d'][ok] - s[ok]
    res.append((sid, int(sid[1:5]), int(ok.sum()), float(np.median(diff)), float(np.percentile(np.abs(diff - np.median(diff)), 50)), diff, site[ok]))
print('levé       année  cellules communes  écart médian (levé - app)  dispersion')
for sid, y, n, med, mad, _, _ in sorted(res, key=lambda r: r[1]):
    print(f'{sid} {y}  {n:9d}  {med:+6.2f} m  ±{mad:.2f}')
rec = [r for r in res if r[1] >= 2000]
alld = np.concatenate([r[5] for r in rec]); alls = np.concatenate([r[6] for r in rec])
print('\nLevés depuis 2000 :', len(rec), 'levés,', len(alld), 'cellules ; écart médian %+.2f m, 50 %% des écarts dans ±%.2f m, 90 %% dans ±%.2f m'
      % (np.median(alld), np.percentile(np.abs(alld - np.median(alld)), 50), np.percentile(np.abs(alld - np.median(alld)), 90)))
for k, sname in enumerate(s_[0] for s_ in sites):
    m = alls == k
    if m.sum() > 2000: print(f'  zone {sname:28s} {m.sum():8d} cellules  écart médian {np.median(alld[m]):+.2f} m')
print('\nPar zone de référence (levés depuis 1960) :')
rec = [r for r in res if r[1] >= 1960]
alld = np.concatenate([r[5] for r in rec]); alls = np.concatenate([r[6] for r in rec])
yrs = np.concatenate([np.full(len(r[5]), r[1]) for r in rec])
for k, s_ in enumerate(sites):
    m = alls == k
    if m.sum() > 100:
        print(f'  {s_[0]:28s} zh_ref {s_[3]:+.2f}  {m.sum():7d} cellules  écart médian {np.median(alld[m]):+.2f} m  (levés {sorted(set(yrs[m].tolist()))})')
