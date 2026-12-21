"""Bande des 300 m, chenaux et bord de l'eau pour les zones d'extension (déc. 2026).

Même calcul que navigation.py, sur les grilles ext/z5_<région>.npy (MNT complet) :
- lignes des 300 m (pleine mer et basse mer de vives-eaux) hors de l'emprise déjà traitée, ajoutées à
  data/navigation.geojson ;
- chenaux, zones portuaires et marques latérales recalculés sur toute l'emprise étendue (les données Shom
  téléchargées pour l'extension couvrent aussi le Nord-Cotentin) ;
- champs edge et chenal_m des nouveaux spots (ext/spots_<région>.geojson, réécrits sur place).
Les spots existants ne changent pas."""
import json, numpy as np, rasterio.features
from rasterio.transform import from_origin
from shapely.geometry import shape, mapping, Point, LineString, MultiLineString, box
from shapely.ops import unary_union, transform as shp_tr
from pyproj import Transformer
from scipy import ndimage
from scipy.sparse.csgraph import connected_components, minimum_spanning_tree
from skimage.measure import find_contours
import warnings
warnings.filterwarnings('ignore')
D = '/home/claude/data/'
E = D + 'ext/'
OUT = '/home/claude/spots-chasse/data/'
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
g93 = lambda g: shp_tr(to93, shape(g))
r84 = lambda g: shp_tr(to84, g)
GRIDS = {'ouest': (345000, 6955000, 5000, 10000), 'est': (385000, 6960000, 4000, 9000)}
R = 10
HEIGHTS = [0, 1.5, 3, 4.5, 6]
old_zone = shp_tr(to93, box(-1.98, 49.53, -1.20, 49.75)).buffer(-200)     # lignes du premier passage
land_polys = [g93(f['geometry']) for f in json.load(open(E + 'limtm.json'))['features']]
ram = [f['properties'] for f in json.load(open(E + 'ram.json'))['features']]
sites = [(*to93(r['longitude'], r['latitude']), r['zh_ref']) for r in ram]
nav = json.load(open(OUT + 'navigation.geojson'))
lines = []


def rnd(o):
    if isinstance(o, float): return round(o, 5)
    if isinstance(o, (list, tuple)): return [rnd(x) for x in o]
    if isinstance(o, dict): return {k: rnd(v) for k, v in o.items()}
    return o


for reg, (X0, Y1, W5, H5) in GRIDS.items():
    W, H = W5 // 2, H5 // 2
    TR = from_origin(X0, Y1, R, R)
    z = np.load(E + f'z5_{reg}.npy')
    z10 = np.nanmean(z.reshape(H, 2, W, 2), axis=(1, 3)).astype(np.float32)
    del z
    step = 10
    rr, cc = np.mgrid[0:H:step, 0:W:step]
    near = np.argmin(np.stack([np.hypot(X0 + cc * R - s[0], Y1 - rr * R - s[1]) for s in sites]), axis=0)
    zh = np.array([s[2] for s in sites], np.float32)[np.kron(near, np.ones((step, step), int))[:H, :W]]
    elev = z10 - zh
    land = rasterio.features.rasterize(((g, 1) for g in land_polys), out_shape=(H, W), transform=TR, dtype='uint8').astype(bool)

    def dry_at(h):
        dry = land | (np.nan_to_num(elev, nan=-99) >= h)
        lab, n = ndimage.label(dry)
        keep = np.zeros(n + 1, bool); keep[np.unique(lab[land])] = True; keep[0] = False
        return keep[lab]

    zone = box(X0, Y1 - H5 * 5, X0 + W5 * 5, Y1).buffer(-200).difference(old_zone)

    def line_300(dist_cells, name, kind):
        out = []
        for c in find_contours(dist_cells, 300 / R):
            if len(c) < 20: continue
            ls = LineString([(X0 + (col + 0.5) * R, Y1 - (row + 0.5) * R) for row, col in c]).simplify(8)
            if ls.length > 500: out.append(ls)
        g = MultiLineString(out).intersection(zone)
        if not g.is_empty:
            lines.append({'type': 'Feature', 'properties': {'kind': kind, 'name': name}, 'geometry': mapping(r84(g))})

    sp = json.load(open(E + f'spots_{reg}.geojson'))
    pts = [to93(f['properties']['lon'], f['properties']['lat']) for f in sp['features']]
    ri = np.clip(((Y1 - np.array([p[1] for p in pts])) / R).astype(int), 0, H - 1)
    ci = np.clip(((np.array([p[0] for p in pts]) - X0) / R).astype(int), 0, W - 1)
    edges = []
    for h in HEIGHTS:
        dist = ndimage.distance_transform_edt(~dry_at(h))
        edges.append(np.round(dist[ri, ci] * R / 10) * 10)
    line_300(ndimage.distance_transform_edt(~dry_at(1.0)), 'Limite des 300 m à basse mer de vives-eaux (mer à 1 m)', 'b300bm')
    line_300(ndimage.distance_transform_edt(~land), 'Limite des 300 m à pleine mer (depuis le trait de côte)', 'b300pm')
    for i, f in enumerate(sp['features']):
        pr = f['properties']
        e = [int(min(x[i], pr['shore_m'])) for x in edges]
        pr['edge'] = [int(max(v, 0)) for v in np.minimum.accumulate(e[::-1])[::-1]]
    json.dump(sp, open(E + f'spots_{reg}.geojson', 'w'), separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    print(reg, 'bord de l\'eau calculé pour', len(pts), 'spots', flush=True)

# --- chenaux sur toute l'emprise étendue (même méthode que navigation.py)
marks = []
for fn in ['bal_boylat.json', 'bal_bcnlat.json']:
    for f in json.load(open(E + fn))['features']:
        p = f['properties']; c = str(p.get('colour') or '')
        side = 'rouge' if c.startswith('3') else 'vert'
        marks.append((g93(f['geometry']), side, p.get('objnam') or '', 'bouée' if 'boylat' in fn else 'balise'))
xy = np.array([[m[0].x, m[0].y] for m in marks])
dm = np.hypot(xy[:, None, 0] - xy[None, :, 0], xy[:, None, 1] - xy[None, :, 1])
n, lab = connected_components(dm < 900, directed=False)
corr = []
for k in range(n):
    idx = np.where(lab == k)[0]
    if len(idx) == 1:
        corr.append(marks[idx[0]][0].buffer(150)); continue
    mst = minimum_spanning_tree(dm[np.ix_(idx, idx)]).tocoo()
    for a, b in zip(mst.row, mst.col):
        corr.append(LineString([marks[idx[a]][0], marks[idx[b]][0]]).buffer(110, cap_style=1))
for f in json.load(open(E + 'resare.json'))['features']:
    if (f['properties'].get('objnam') or '').startswith('Passe'): corr.append(g93(f['geometry']))
landu = unary_union(land_polys).buffer(0)
chen = unary_union(corr).difference(landu).simplify(5)
port = unary_union([g93(f['geometry']).buffer(0) for f in json.load(open(E + 'hrbare.json'))['features']]).difference(landu).simplify(5)
feats = [f for f in nav['features'] if f['properties']['kind'] in ('b300bm', 'b300pm')] + [rnd(f) for f in lines]
for g, kind, name in [(chen, 'chenal', 'Chenal ou entrée de port (balisage latéral)'), (port, 'port', 'Zone portuaire de Cherbourg')]:
    for part in getattr(g, 'geoms', [g]):
        if part.area > 2000: feats.append(rnd({'type': 'Feature', 'properties': {'kind': kind, 'name': name}, 'geometry': mapping(r84(part))}))
for m in marks:
    pt = r84(m[0])
    feats.append({'type': 'Feature', 'properties': {'kind': 'marque', 'side': m[1], 'name': m[2], 'type': m[3]},
                  'geometry': {'type': 'Point', 'coordinates': [round(pt.x, 5), round(pt.y, 5)]}})
nav['features'] = feats
json.dump(nav, open(OUT + 'navigation.geojson', 'w'), separators=(',', ':'), ensure_ascii=False)
danger = unary_union([chen, port])
for reg in GRIDS:
    sp = json.load(open(E + f'spots_{reg}.geojson'))
    for f in sp['features']:
        pr = f['properties']
        pr['chenal_m'] = int(round(Point(to93(pr['lon'], pr['lat'])).distance(danger)))
    json.dump(sp, open(E + f'spots_{reg}.geojson', 'w'), separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    cm = np.array([f['properties']['chenal_m'] for f in sp['features']])
    print(reg, 'spots dans un chenal ou un port :', int((cm == 0).sum()), '| à moins de 300 m :', int(((cm > 0) & (cm < 300)).sum()))
print('marques', len(marks), '| lignes 300 m ajoutées', len(lines), '| navigation', round(len(json.dumps(nav)) / 1024), 'Ko')
