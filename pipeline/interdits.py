#!/usr/bin/env python3
"""Digues et forts de la rade de Cherbourg (50 m), et spots recoupés pour ne déborder sur aucune zone fermée.

1. Il est interdit de naviguer à moins de 50 m des digues de Querqueville, centrale et de l'Est, des forts de Chavagnac,
   de l'Ouest, du Centre, de l'Est et de l'île Pelée et de la jetée de Collignon (arrêté n° 09 du 28 février 2019, rappelé
   par la préfecture maritime le 30 juillet 2020). La bande est tracée autour des ouvrages du trait de côte du Shom et
   ajoutée à data/zones.geojson (kind « interdit », source « ouvrages »).
2. Un spot qui déborde sur une zone où l'on ne peut ni entrer, ni plonger, ni chasser est recoupé. S'il y est pour plus de
   30 %, ou s'il en reste moins de 5 000 m², il est retiré ; son nom reste dans `meta.retires` pour le carnet.

À relancer après spots_merge.py, navigation*.py et layers.py, avant cantonnements.py. Usage : python pipeline/interdits.py
"""
import json
import os

import numpy as np
import rasterio.features
from pyproj import Transformer
from rasterio.transform import Affine
from shapely.geometry import MultiPolygon, Point, Polygon, box, mapping, shape
from shapely.ops import transform, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.environ.get('SPOTS_DATA', '/home/claude/data/ext/')
RES = 5                                                   # relief Litto3D 5 m, Lambert-93 : grilles de spots.py et de spots_ext.py (fichier, x0, y1)
GRILLES = [('/home/claude/data/z5.npy', 340000, 6980000), ('/home/claude/data/ext/z5_ouest.npy', 345000, 6955000), ('/home/claude/data/ext/z5_est.npy', 385000, 6960000)]
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
OUVRAGES = [(-1.6775, 49.6690, -1.6600, 49.6725),         # digue de Querqueville, fort de Chavagnac
            (-1.6500, 49.6690, -1.5955, 49.6755),         # digue centrale, forts de l'Ouest, du Centre et de l'Est
            (-1.5870, 49.6568, -1.5695, 49.6712)]         # fort de l'île Pelée, digue de l'Est, jetée de Collignon
PROP = {'kind': 'interdit', 'source': 'ouvrages', 'label': 'Digues et forts de la rade : 50 m à respecter',
        'info': "Interdit de naviguer à moins de 50 m des digues, des forts et de la jetée de Collignon, et d'accoster dessus "
                "(arrêté n° 09 du 28 février 2019)."}
# bouées du cantonnement de Saint-Germain-sur-Ay (comité régional des pêches, bilan 2019) : l'angle nord-est y est 57 m plus à l'est que sur la carte du Shom
BOUEES = [(-1.69333, 49.23480), (-1.68055, 49.23667), (-1.67805, 49.22900), (-1.69053, 49.22757)]
FERME = ('accès interdit', 'plongée interdite', 'pêche interdite', 'Cantonnement à crustacés', 'Digues et forts')


def lire(nom):
    return json.load(open(os.path.join(ROOT, 'data', nom), encoding='utf-8'))


def ecrire(nom, d):
    json.dump(d, open(os.path.join(ROOT, 'data', nom), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))


def rnd(o):
    return round(o, 5) if isinstance(o, float) else [rnd(v) for v in o] if isinstance(o, (list, tuple)) else o


def geo(g):
    m = mapping(transform(to84, g))
    return {'type': m['type'], 'coordinates': rnd(m['coordinates'])}


def morceaux(g, mini):                                    # sans les filets étroits laissés par la découpe
    g = g.buffer(-5).buffer(5).intersection(g)
    p = [q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'Polygon' and q.area >= mini]
    return MultiPolygon(p) if len(p) > 1 else p[0] if p else None


# ---------------------------------------------------------------- 1. bande des 50 m
terre = [shape(f['geometry']).buffer(0) for f in json.load(open(D + 'limtm.json'))['features']]
zones = lire('zones.geojson')
zones['features'] = [f for f in zones['features'] if f['properties'].get('source') != 'ouvrages']
for b in OUVRAGES:
    o = unary_union([transform(to93, t.intersection(box(*b))) for t in terre if t.intersects(box(*b))])
    bande = o.buffer(50).difference(o).simplify(2)
    zones['features'].insert(0, {'type': 'Feature', 'geometry': geo(bande), 'properties': PROP})
    print('ouvrages', b, round(o.length / 2), 'm environ, bande', round(bande.area / 1e4, 1), 'ha')

# ---------------------------------------------------------------- 2. spots
ferme = unary_union([transform(to93, shape(f['geometry'])).buffer(0) for f in zones['features']
                     if f['properties']['kind'] == 'interdit' and f['geometry']['type'] != 'Point' and any(m in f['properties']['label'] for m in FERME)]
                    + [transform(to93, Polygon(BOUEES))])
danger = unary_union([transform(to93, shape(f['geometry'])).buffer(0) for f in lire('navigation.geojson')['features'] if f['properties']['kind'] in ('chenal', 'port')])
spots = lire('spots.geojson')
grilles = [(np.load(f, mmap_mode='r'), x0, y1) for f, x0, y1 in GRILLES]


def sondes(g, zh):                                        # sondes (m sous le zéro) des cellules d'un polygone : min, p10, médiane, p90, max
    x0, y0, x1, y1 = g.bounds
    for z, gx, gy in grilles:
        c0, r0, c1, r1 = int((x0 - gx) / RES), int((gy - y1) / RES), int((x1 - gx) / RES) + 2, int((gy - y0) / RES) + 2
        if c0 < 0 or r0 < 0 or c1 > z.shape[1] or r1 > z.shape[0]:
            continue
        tr = Affine(RES, 0, gx - RES / 2 + c0 * RES, 0, -RES, gy + RES / 2 - r0 * RES)
        m = rasterio.features.rasterize([(g, 1)], out_shape=(r1 - r0, c1 - c0), transform=tr, dtype='uint8') == 1
        s = zh - np.asarray(z[r0:r1, c0:c1])[m]
        s = s[~np.isnan(s)]
        if len(s) > 100:
            return [round(float(v), 1) for v in (s.min(), *np.percentile(s, [10, 50, 90]), s.max())]
    raise SystemExit('relief introuvable')


garde, retires = [], dict(spots.get('meta', {}).get('retires', {}))
for f in spots['features']:
    p, g = f['properties'], transform(to93, shape(f['geometry'])).buffer(0)
    hors = g.intersection(ferme).area / g.area if g.intersects(ferme) else 0
    if hors < 0.002:
        garde.append(f)
        continue
    reste = morceaux(g.difference(ferme.buffer(4)), 1000)   # 4 m de plus : la simplification du contour ne revient pas dans la zone
    if hors > 0.3 or reste is None or reste.area < 5000:
        retires[p['id']] = p['name']
        print('retiré ', p['id'], p['name'], f'{hors:.0%} en zone fermée')
        continue
    f['geometry'] = geo(reste.simplify(3))
    avant = (p['sond_p10'], p['sond_med'], p['sond_p90'])
    r = reste.representative_point()
    lon, lat = to84(r.x, r.y)
    p['area'], p['lat'], p['lon'] = int(reste.area), round(lat, 6), round(lon, 6)
    p['chenal_m'] = int(round(Point(r.x, r.y).distance(danger)))
    if hors > 0.05:                                       # profondeurs recalculées sur ce qui reste
        p['sond_min'], p['sond_p10'], p['sond_med'], p['sond_p90'], p['sond_max'] = sondes(reste, p['zh_ref'])
    print('recoupé', p['id'], p['name'], f'{hors:.1%} en zone fermée, reste {p["area"]} m², sondes', avant, '->', (p['sond_p10'], p['sond_med'], p['sond_p90']))
    garde.append(f)
print(len(spots['features']), '->', len(garde), 'spots')
spots['features'] = garde
spots['meta'] = dict(spots.get('meta', {}), retires=retires)
ecrire('zones.geojson', zones)
ecrire('spots.geojson', spots)
