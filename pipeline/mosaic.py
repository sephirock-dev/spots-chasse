"""Assemble le MNT Litto3D 5 m (altitudes IGN69) en une grille Lambert-93 et la met en cache (z5.npy)."""
import glob, numpy as np, os, time
D = '/home/claude/data/'
X0, Y1, RES, W, H = 340000, 6980000, 5, 12000, 7000
t0 = time.time()
z = np.full((H, W), np.nan, np.float32)
files = glob.glob(D + 'l3d/mnt5/**/*.asc', recursive=True)
for f in files:
    with open(f) as fh:
        hdr = {}
        for _ in range(6):
            k, v = fh.readline().split(); hdr[k.lower()] = float(v)
        a = np.array(fh.read().split(), dtype=np.float32)
    nr, nc = int(hdr['nrows']), int(hdr['ncols'])
    a = a.reshape(nr, nc); a[a <= -9999] = np.nan
    cs = hdr.get('cellsize', RES)
    if 'xllcorner' in hdr:
        hdr['xllcenter'] = hdr['xllcorner'] + cs / 2; hdr['yllcenter'] = hdr['yllcorner'] + cs / 2
    if abs(cs - RES) > 1e-6: continue
    c0 = int(round((hdr['xllcenter'] - X0) / RES)); r0 = int(round((Y1 - (hdr['yllcenter'] + (nr - 1) * RES)) / RES))
    if c0 < 0 or r0 < 0 or c0 + nc > W or r0 + nr > H: continue
    sub = z[r0:r0 + nr, c0:c0 + nc]; m = ~np.isnan(a); sub[m] = a[m]
np.save(D + 'z5.npy', z)
print(len(files), 'dalles', int((~np.isnan(z)).sum()), 'cellules', round(time.time() - t0), 's')
