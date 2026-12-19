"""Sondes des levés bathymétriques Shom (Licence Ouverte 2.0) sur le Nord-Cotentin.
Chaque levé est ramené à la grille Lambert-93 de 5 m du MNT (moyenne par cellule), puis on garde
pour chaque cellule le levé le plus récent. Sortie : data/sond_levés.npz (indice de cellule, sonde ZH, année)."""
import glob, os, shutil, numpy as np, pandas as pd, py7zr, tempfile, time
from pyproj import Transformer
SRC = '/home/claude/data/shomdl/surveys/'
OUTD = '/home/claude/data/levés/'
os.makedirs(OUTD, exist_ok=True)
X0, Y1, RES, W, H = 340000, 6980000, 5, 12000, 7000
LAT0, LAT1, LON0, LON1 = 49.50, 49.78, -2.02, -1.15
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform

def agg(idx, d):
    u, inv = np.unique(idx, return_inverse=True)
    return u, np.bincount(inv, weights=d), np.bincount(inv)

t0 = time.time()
for f in sorted(glob.glob(SRC + 'S*.7z')):
    sid = os.path.basename(f)[:-3]
    if os.path.exists(OUTD + sid + '.npz'): continue
    tmp = tempfile.mkdtemp(dir='/home/claude/data/')
    try:
        with py7zr.SevenZipFile(f) as a:
            names = [n for n in a.getnames() if n.endswith('.xyz')]
            a.extract(path=tmp, targets=names)
        parts = []
        n_pts = 0
        for n in names:
            for df in pd.read_csv(os.path.join(tmp, n), skiprows=3, header=None, names=['lon', 'lat', 'd'],
                                  dtype=np.float64, on_bad_lines='skip', chunksize=4_000_000):
                df = df[(df.lat >= LAT0) & (df.lat <= LAT1) & (df.lon >= LON0) & (df.lon <= LON1)]
                if not len(df): continue
                x, y = to93(df.lon.values, df.lat.values)
                c = np.rint((x - X0) / RES).astype(np.int64); r = np.rint((Y1 - y) / RES).astype(np.int64)
                ok = (c >= 0) & (c < W) & (r >= 0) & (r < H)
                n_pts += int(ok.sum())
                parts.append(agg(r[ok] * W + c[ok], df.d.values[ok]))
        if parts:
            idx = np.concatenate([p[0] for p in parts]); s = np.concatenate([p[1] for p in parts]); n = np.concatenate([p[2] for p in parts])
            u, inv = np.unique(idx, return_inverse=True)
            mean = (np.bincount(inv, weights=s) / np.bincount(inv, weights=n)).astype(np.float32)
            np.savez(OUTD + sid + '.npz', idx=u.astype(np.int64), d=mean)
            print(sid, n_pts, 'points,', len(u), 'cellules', flush=True)
        else:
            np.savez(OUTD + sid + '.npz', idx=np.zeros(0, np.int64), d=np.zeros(0, np.float32)); print(sid, 0, flush=True)
    except Exception as e:
        print(sid, 'ERREUR', e, flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
print('fini', round(time.time() - t0), 's')
