"""Lieux du mode « Saint-Jacques et huîtres à pied » (entre adultes, aux grandes marées) -> data/apied.json

Même relief et mêmes outils que famille.py (MNT Litto3D 5 m, 2016-2018). Pour chaque lieu de apied_lieux.json :
- zone     : bas de plage que l'on atteint à une grande marée, à sec ou avec 70 cm d'eau au plus, d'où le retour vers la terre est direct ;
- rochers  : rochers découverts où vivent les huîtres creuses (relief rugueux, entre les deux altitudes données) ;
- pieges   : bancs et rochers découverts dont l'accès passe par un point trop bas (« coupe ») : la mer est derrière dès la basse mer ;
- dist     : distance de la zone au haut de plage (m, du 10e au 90e centile) ;
- fetch    : exposition sur 16 directions, prise au bord de l'eau.
Les bancs de sable bougent d'une saison à l'autre : ce calcul prépare la sortie, il ne remplace pas un coup d'œil sur place.
"""
import json, os
import numpy as np, rasterio.features
from scipy import ndimage as ndi
from shapely.geometry import LineString, Polygon, Point, shape
from shapely.ops import transform as shp_tr
from skimage.morphology import reconstruction
from famille import window, polys, fetch16, nan_smooth, to93, to84, SITES, RES, E, T_LOW, T_HIGH, OSM

ICI = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ICI), 'data', 'apied.json')
LIEUX = json.load(open(os.path.join(ICI, 'apied_lieux.json')))
PARCS = [shp_tr(to93, shape(f['geometry'])) for f in json.load(open(E + 'marcul.json'))['features']]
HALF = 1700


def big_parts(mask, amin):
    lab, n = ndi.label(mask)
    if not n: return mask
    sz = ndi.sum(mask, lab, np.arange(1, n + 1)) * RES * RES
    keep = np.zeros(n + 1, bool); keep[1:] = sz >= amin
    return keep[lab]


def main():
    out = []
    for p in LIEUX:
        cl = shp_tr(to93, Polygon([(b, a) for a, b in p['clip']])); c = cl.centroid
        z, land, nd, tr, x0, y1 = window(c.x, c.y, HALF)
        rm = min(SITES, key=lambda s: (s[1] - c.x) ** 2 + (s[2] - c.y) ** 2)[3]
        e = np.nan_to_num(z - rm['zh_ref'], nan=-20.).astype(np.float64); sea = ~land
        inside = rasterio.features.rasterize([(cl, 1)], out_shape=z.shape, transform=tr, dtype='uint8').astype(bool)
        lab, n = ndi.label(land); big = lab == (1 + np.argmax(ndi.sum(land, lab, np.arange(1, n + 1))))
        m = e.copy(); m[big] = np.maximum(m[big], 15); seed = np.full_like(m, -30.); seed[big] = m[big]
        bott = reconstruction(np.minimum(seed, m), m, method='dilation')
        dl = ndi.distance_transform_edt(~big) * RES
        off = np.zeros(z.shape, bool)                                         # parcs (+ 10 m) et abords de la jetée
        near = [g.buffer(10) for g in PARCS if g.distance(cl) < 60]
        near += [Point(to93(lo, la)).buffer(r) for la, lo, r in p.get('exclu') or []]
        if p.get('jetee'): near.append(LineString([to93(lo, la) for la, lo in p['jetee']]).buffer(30))
        if near: off = rasterio.features.rasterize([(g, 1) for g in near], out_shape=z.shape, transform=tr, dtype='uint8').astype(bool)
        (lo, hi), cut = p['bas'], p['coupe']
        trap = sea & (e >= 0.4) & (e - bott > 0.4) & (bott < 0.7) if cut < 0 else sea & (e >= cut + 0.3) & (bott < cut)
        trap = big_parts(ndi.binary_closing(trap, iterations=2) & sea, 400)
        low = inside & sea & ~off & (e >= lo) & (e < hi) & (e - bott <= 0.3) & (bott >= cut) & ~ndi.binary_dilation(trap, iterations=2)
        low = big_parts(ndi.binary_closing(ndi.binary_opening(low, iterations=1), iterations=2) & sea & ~off & inside & ~trap, 1500)
        rough = nan_smooth(np.abs(z - nan_smooth(z, 3)), 5)
        rocks = np.zeros_like(low)
        if p.get('rochers'):
            a, b = p['rochers']
            rocks = inside & sea & ~off & (e >= a) & (e < b) & (((np.isin(nd, (1, 2))) & (rough > T_LOW * 1.6)) | (rough > T_HIGH))
            rocks = big_parts(ndi.binary_closing(rocks, iterations=2) & sea & ~off & inside, 1200)
        d = [int(round(v / 10) * 10) for v in np.percentile(dl[low], [10, 90])]
        k = np.argwhere(low & (e < lo + 0.4)); k = k[np.argmin(np.hypot(*(k - np.median(k, axis=0)).T))]   # au milieu du bord de l'eau
        q = {a: b for a, b in p.items() if a not in ('clip', 'exclu', 'jetee', 'bas', 'coupe', 'rochers', 'src')}
        lt, nt = ndi.label(trap); ids = np.unique(lt[trap & ndi.binary_dilation(inside, iterations=12)])
        q.update(dist=d, fetch=fetch16(x0 + k[1] * RES, y1 - k[0] * RES), zone=polys(low, tr, 1500, 5), rochers=polys(rocks, tr, 1200, 5), pieges=polys(np.isin(lt, ids) & trap, tr, 400, 5))
        fam = p['id'].replace('gm-', '')
        if fam in OSM: q['osm'] = {a: dict(b, d=int(round(np.hypot(*(np.array(to93(b['lon'], b['lat'])) - np.array(to93(p['lon'], p['lat'])))) / 10) * 10)) for a, b in OSM[fam].items() if a == 'p'}
        out.append(q)
        print(f"{p['titre']:34s} bas {low.sum() * 25 / 1e4:5.1f} ha à {d[0]}-{d[1]} m, rochers {rocks.sum() * 25 / 1e4:5.1f} ha, isolé {(np.isin(lt, ids) & trap).sum() * 25 / 1e4:5.1f} ha, polygones {len(q['zone'])}/{len(q['rochers'])}/{len(q['pieges'])}, fetch {q['fetch']}")
    json.dump({'v': 1, 'lieux': out}, open(OUT, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(os.path.getsize(OUT) // 1024, 'Ko')


if __name__ == '__main__':
    main()
