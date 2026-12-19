"""Bande des 300 m et chenaux d'accès aux ports.

La bande littorale des 300 m se compte depuis la limite des eaux : elle avance vers le large quand la mer descend.
- Limite des 300 m à pleine mer : 300 m du trait de côte (limite terre-mer Shom, plus hautes mers).
- Limite des 300 m à basse mer de vives-eaux : 300 m du bord de l'eau quand la mer est à 1 m au-dessus du zéro des cartes
  (estran Litto3D relié à la côte ; les roches isolées qui découvrent ne comptent pas).
- Chaque spot reçoit « edge » : sa distance au bord de l'eau pour une hauteur de marée de 0, 1,5, 3, 4,5 et 6 m.
- Chenaux : marques latérales (bouées et balises Shom) regroupées, reliées par un arbre couvrant minimal puis élargies ;
  passes de Cherbourg ; zones portuaires. Chaque spot reçoit « chenal_m » (distance au chenal ou au port).
Sortie : data/navigation.geojson + champs edge et chenal_m dans data/spots.geojson."""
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
OUT = '/home/claude/spots-chasse/data/'
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
g93 = lambda g: shp_tr(to93, shape(g))
r84 = lambda g: shp_tr(to84, g)
X0, Y1, RES5, W5, H5 = 340000, 6980000, 5, 12000, 7000
R = 10  # m, grille de calcul
W, H = W5 // 2, H5 // 2
TR = from_origin(X0, Y1, R, R)
zone = shp_tr(to93, box(-1.98, 49.53, -1.20, 49.75))
feats = []

# --- élévation au-dessus du zéro des cartes, grille 10 m
z = np.load(D + 'z5.npy')
z10 = np.nanmean(z.reshape(H, 2, W, 2), axis=(1, 3)).astype(np.float32)
del z
ram = [f['properties'] for f in json.load(open(D + 'ram.json'))['features']]
sites = [(*to93(r['longitude'], r['latitude']), r['zh_ref']) for r in ram]
step = 10
rr, cc = np.mgrid[0:H:step, 0:W:step]
near = np.argmin(np.stack([np.hypot(X0 + cc * R - s[0], Y1 - rr * R - s[1]) for s in sites]), axis=0)
zh = np.array([s[2] for s in sites], np.float32)[np.kron(near, np.ones((step, step), int))[:H, :W]]
elev = z10 - zh  # m au-dessus du zéro hydrographique (NaN hors Litto3D)
land_polys = [g93(f['geometry']) for f in json.load(open(D + 'limtm.json'))['features']]
land = rasterio.features.rasterize(((g, 1) for g in land_polys), out_shape=(H, W), transform=TR, dtype='uint8').astype(bool)
print('grille prête', flush=True)

def dry_at(h):
    """Terrain découvert quand la mer est à h m : estran relié à la terre (îles comprises), pas les roches isolées."""
    dry = land | (np.nan_to_num(elev, nan=-99) >= h)
    lab, n = ndimage.label(dry)
    keep = np.zeros(n + 1, bool); keep[np.unique(lab[land])] = True; keep[0] = False
    return keep[lab]

def line_300(dist_cells, name, kind):
    cs = find_contours(dist_cells, 300 / R)
    lines = []
    for c in cs:
        if len(c) < 20: continue
        xy = [(X0 + (col + 0.5) * R, Y1 - (row + 0.5) * R) for row, col in c]
        ls = LineString(xy).simplify(8)
        if ls.length > 500: lines.append(ls)
    g = MultiLineString(lines).intersection(zone.buffer(-200))
    feats.append({'type': 'Feature', 'properties': {'kind': kind, 'name': name}, 'geometry': mapping(r84(g))})
    return g

sp = json.load(open(OUT + 'spots.geojson'))
pts = [to93(f['properties']['lon'], f['properties']['lat']) for f in sp['features']]
ri = np.clip(((Y1 - np.array([p[1] for p in pts])) / R).astype(int), 0, H - 1)
ci = np.clip(((np.array([p[0] for p in pts]) - X0) / R).astype(int), 0, W - 1)
HEIGHTS = [0, 1.5, 3, 4.5, 6]
edges = []
for h in HEIGHTS:
    dist = ndimage.distance_transform_edt(~dry_at(h))
    edges.append(np.round(dist[ri, ci] * R / 10) * 10)
    if h == 0: pass
    print('h', h, 'médiane', np.median(edges[-1]), flush=True)
dist_bm = ndimage.distance_transform_edt(~dry_at(1.0))
low = line_300(dist_bm, 'Limite des 300 m à basse mer de vives-eaux (mer à 1 m)', 'b300bm')
dist_pm = ndimage.distance_transform_edt(~land)
high = line_300(dist_pm, 'Limite des 300 m à pleine mer (depuis le trait de côte)', 'b300pm')
del dist_bm, dist_pm

# --- chenaux : marques latérales regroupées (voisines à moins de 900 m), reliées par un arbre couvrant minimal
marks = []
for fn in ['bal_boylat.json', 'bal_bcnlat.json']:
    for f in json.load(open(D + fn))['features']:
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
for f in json.load(open(D + 'resare.json'))['features']:
    if (f['properties'].get('objnam') or '').startswith('Passe'): corr.append(g93(f['geometry']))
landu = unary_union(land_polys).buffer(0)
chen = unary_union(corr).difference(landu).simplify(5)
port = unary_union([g93(f['geometry']).buffer(0) for f in json.load(open(D + 'hrbare.json'))['features']]).difference(landu).simplify(5)
for g, kind, name in [(chen, 'chenal', 'Chenal ou entrée de port (balisage latéral)'), (port, 'port', 'Zone portuaire de Cherbourg')]:
    for part in getattr(g, 'geoms', [g]):
        if part.area > 2000: feats.append({'type': 'Feature', 'properties': {'kind': kind, 'name': name}, 'geometry': mapping(r84(part))})
for m in marks:
    pt = r84(m[0])
    feats.append({'type': 'Feature', 'properties': {'kind': 'marque', 'side': m[1], 'name': m[2], 'type': m[3]}, 'geometry': {'type': 'Point', 'coordinates': [round(pt.x, 5), round(pt.y, 5)]}})

def rnd(o):
    if isinstance(o, float): return round(o, 5)
    if isinstance(o, (list, tuple)): return [rnd(x) for x in o]
    if isinstance(o, dict): return {k: rnd(v) for k, v in o.items()}
    return o
gj = {'type': 'FeatureCollection', 'heights': HEIGHTS,
      'source': 'Limite terre-mer, Litto3D, balisage et zones portuaires © Shom (Licence Ouverte 2.0) ; calcul spots-chasse',
      'features': [rnd(f) for f in feats]}
json.dump(gj, open(OUT + 'navigation.geojson', 'w'), separators=(',', ':'), ensure_ascii=False)

danger = unary_union([chen, port])
for i, f in enumerate(sp['features']):
    pr = f['properties']
    pr['chenal_m'] = int(round(Point(pts[i]).distance(danger)))
    e = [int(min(x[i], pr['shore_m'])) for x in edges]  # le bord de l'eau ne peut pas être plus loin que la côte
    pr['edge'] = [int(max(v, 0)) for v in np.minimum.accumulate(e[::-1])[::-1]]  # décroît quand la mer descend
json.dump(sp, open(OUT + 'spots.geojson', 'w'), separators=(',', ':'), ensure_ascii=False, allow_nan=False)
cm = np.array([f['properties']['chenal_m'] for f in sp['features']])
E = np.array([f['properties']['edge'] for f in sp['features']])
sh = np.array([f['properties']['shore_m'] for f in sp['features']])
print('marques', len(marks), 'groupes', n, '| chenaux', round(chen.area / 1e6, 2), 'km² | ports', round(port.area / 1e6, 2), 'km²')
print('spots dans chenal/port :', int((cm == 0).sum()), '| à moins de 300 m :', int(((cm > 0) & (cm < 300)).sum()))
print('hors bande à pleine mer :', int((sh > 300).sum()), '| hors bande même à basse mer (edge0>300) :', int((E[:, 0] > 300).sum()), 'sur', len(sh))
print('taille navigation', round(len(json.dumps(gj)) / 1024), 'Ko')
