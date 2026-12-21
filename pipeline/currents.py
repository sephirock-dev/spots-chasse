"""Extrait l'atlas Shom des courants de marée 2D (Manche, maille 2 km) sur le Cotentin, de Saint-Germain-sur-Ay
à la baie des Veys (eaux de Jersey exclues, délimitation Shom).
Référence : pleine mer de Cherbourg, de PM-6h à PM+6h, coefficients 45 et 95, couche de surface.
Sortie : data/currents.json (points de grille en mer, U/V en cm/s tous les 15 min, encodés int16 base64)."""
import base64, json, numpy as np, netCDF4 as nc
F = '/home/claude/data/shomdl/atlas/ATLASCOURANTS2D_NETCDF_MANCHE/ATLASDYN-SURF_TELEMAC3D-SURF_R1120000_MANCHE-564-2KM-5min.nc'
OUT = '/home/claude/spots-chasse/data/currents.json'
d = nc.Dataset(F)
lat, lon = d['latitude'][:].data, d['longitude'][:].data
t = d['time'][:].data; coeff = d['coeff'][:].data
assert d.getncattr('Portref') == 'CHERBOURG'
step = 3                                   # 5 min -> 15 min
ti = np.arange(0, len(t), step)
minutes = (t[ti] - t[0]) - 360             # -360 ... +360 min autour de la PM
yi = np.where((lat >= 49.17) & (lat <= 49.82))[0]
xi = np.where((lon >= -2.10) & (lon <= -1.00))[0]
from shapely.geometry import Polygon, Point
jl = [f for f in json.load(open('/home/claude/data/ext/delmar.json'))['features']
      if 'Jersey' in (f['properties'].get('description') or '')][0]['geometry']['coordinates']
north = [p for p in jl if p[1] >= 49.15]
jersey = Polygon([(north[0][0], 49.0)] + north + [(-3.0, north[-1][1]), (-3.0, 49.0)])
U = d['U'][:, ti, 0, yi[0]:yi[-1] + 1, xi[0]:xi[-1] + 1]
V = d['V'][:, ti, 0, yi[0]:yi[-1] + 1, xi[0]:xi[-1] + 1]
U = np.ma.filled(U.astype(np.float64), np.nan); V = np.ma.filled(V.astype(np.float64), np.nan)
pts, data = [], []
for a, j in enumerate(yi):
    for b, i in enumerate(xi):
        u, v = U[:, :, a, b], V[:, :, a, b]
        if np.isnan(u).any() or np.isnan(v).any(): continue
        if jersey.contains(Point(float(lon[i]), float(lat[j]))): continue
        pts.append([round(float(lat[j]), 5), round(float(lon[i]), 5)])
        arr = np.stack([u, v], -1)                  # (coeff, temps, 2)
        data.append(np.round(arr * 100).astype(np.int16))
blob = np.stack(data)                              # (point, coeff, temps, 2)
out = {'source': 'Shom, 2026. Atlas de courants de marée 2D au format netcdf (Manche, maille 2 km), https://dx.doi.org/10.17183/ATLASCOURANTS2D_NETCDF - Licence Ouverte 2.0',
       'ref': 'PM Cherbourg', 'coefs': [int(c) for c in coeff], 'minutes': [int(m) for m in minutes],
       'shape': list(blob.shape), 'pts': pts, 'uv_cms': base64.b64encode(blob.tobytes()).decode()}
json.dump(out, open(OUT, 'w'), separators=(',', ':'))
sp = np.hypot(blob[..., 0], blob[..., 1]) / 100 * 1.94384
print('coefs', coeff, 'pas', len(minutes), 'points', len(pts), 'taille', round(len(json.dumps(out)) / 1024), 'Ko')
print('vitesse max VE (nd) : médiane %.1f, max %.1f' % (np.median(sp[:, 1].max(1)), sp[:, 1].max()))
