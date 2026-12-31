"""Plages du mode « En famille » (pêche à pied avec de jeunes enfants) -> data/famille.json

Pour chaque plage retenue (liste PLAGES, choisie et décrite à la main), le relief Litto3D (MNT 5 m, 2016-2018) donne :
- zone     : partie de la plage découverte à une basse mer moyenne, d'où le retour vers la terre ne passe jamais par un point plus bas
             (la mer ne peut pas passer derrière) ; sans limite de distance, sauf « max » (m) là où la mer isole vite des rochers ;
- pieges   : bancs de sable et rochers que la mer entoure avant de les recouvrir (le chemin vers la terre passe par un point
             plus bas d'au moins 30 cm), avec une marge ;
- bas      : bas de plage en sable, découvert seulement aux grandes marées (coef. 90 à 100, là où se cachent les couteaux), d'où le retour
             est direct : distances (m) au haut de plage, ou rien s'il y en a trop peu ;
- baszone  : contour de ce bas de plage, là où des couteaux sont signalés ;
- larg     : distance de la mer au haut de plage (m, médiane le long de la plage) selon la hauteur d'eau ;
- roche    : part de rochers dans la zone, et hauteur d'eau sous laquelle ils se découvrent ;
- fetch    : exposition sur 16 directions, comme pour les spots.
Secteur étudié : un disque de rayon « r » autour du centre de la plage ; avec « axe » (direction de la mer, en degrés), une bande de demi-largeur « r »
dans cette direction, pour les plages où la mer descend loin. « haut » : rayon (m) du haut de plage d'où l'on part, quand un cap ou une jetée est plus proche.
Les bancs de sable bougent d'une saison à l'autre : ce calcul prépare la sortie, il ne remplace pas un coup d'œil sur place.

Entrées : z5.npy, ext/z5_ouest.npy, ext/z5_est.npy (mosaic.py, spots_ext.py), couches WFS du Shom (ext/limtm.json, ext/ndf.json, ram.json),
famille_plages.json (textes et sources), famille_osm.json (extrait d'OpenStreetMap, ODbL).
"""
import json, math, os, sys, warnings
import numpy as np, rasterio.features
from pyproj import Transformer
from rasterio.transform import Affine
from scipy import ndimage as ndi
from shapely.geometry import shape, box, Polygon, LineString, Point
from shapely.ops import transform as shp_tr, unary_union
from shapely.strtree import STRtree
from skimage.morphology import reconstruction
warnings.filterwarnings('ignore')
D = os.environ.get('SPOTS_DATA', '/home/claude/data/'); E = D + 'ext/'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'famille.json')
RES, HALF = 5, 1500
TRAP = 0.30           # m : dénivelé à partir duquel un point est dit « encerclé »
T_LOW, T_HIGH = 0.0236, 0.1421      # seuils de rugosité du premier passage (spots.py)
LEVELS = [round(0.5 * k, 1) for k in range(0, 13)]        # hauteurs d'eau (m) de la table des largeurs

# id, nom, commune, centre de la plage, demi-longueur étudiée (m), port de marée
ICI = os.path.dirname(os.path.abspath(__file__))
PLAGES = json.load(open(os.path.join(ICI, 'famille_plages.json')))
OSM = json.load(open(os.path.join(ICI, 'famille_osm.json')))['plages']     # parking, toilettes et jeux les plus proches (l'appli les rafraîchit en ligne)

to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
GR = [(340000, 6980000, np.load(D + 'z5.npy', mmap_mode='r')),
      (345000, 6955000, np.load(E + 'z5_ouest.npy', mmap_mode='r')),
      (385000, 6960000, np.load(E + 'z5_est.npy', mmap_mode='r'))]
ram = {f['properties']['site']: f['properties'] for f in json.load(open(D + 'ram.json'))['features'] + json.load(open(E + 'ram.json'))['features']}
SITES = [(k, *to93(p['longitude'], p['latitude']), p) for k, p in ram.items()]
land_g = [shp_tr(to93, shape(f['geometry'])) for f in json.load(open(E + 'limtm.json'))['features']]
land_t = STRtree(land_g)
ndf_f = json.load(open(E + 'ndf.json'))['features']
ndf_g = [shp_tr(to93, shape(f['geometry'])) for f in ndf_f]
ndf_t = STRtree(ndf_g)
ROCHE = {'NFRoche', 'NFCo', 'NFC', 'NFCG', 'NFCS', 'NFCV'}
NDF = {'NFRoche': 1, 'NFCo': 1, 'NFC': 2, 'NFCG': 2, 'NFCS': 2, 'NFCV': 2}


def nan_smooth(a, size):
    v = ~np.isnan(a)
    num = ndi.uniform_filter(np.where(v, a, 0).astype(np.float32), size)
    den = ndi.uniform_filter(v.astype(np.float32), size)
    return np.where(den > 0.2, num / np.maximum(den, 1e-6), np.nan).astype(np.float32)


def window(x, y, half):
    n = int(half // RES); x0 = round((x - half) / RES) * RES; y1 = round((y + half) / RES) * RES
    best = None
    for gx, gy, g in GR:
        c0 = int(round((x0 - gx) / RES)); r0 = int(round((gy - y1) / RES)); H, W = g.shape
        a = np.full((2 * n, 2 * n), np.nan, np.float32)
        r_0, r_1, c_0, c_1 = max(0, r0), min(H, r0 + 2 * n), max(0, c0), min(W, c0 + 2 * n)
        if r_1 <= r_0 or c_1 <= c_0: continue
        a[r_0 - r0:r_1 - r0, c_0 - c0:c_1 - c0] = g[r_0:r_1, c_0:c_1]
        k = np.isfinite(a).sum()
        if best is None or k > best[0]: best = (k, a)
    tr = Affine(RES, 0, x0 - RES / 2, 0, -RES, y1 + RES / 2); b = box(x0, y1 - 2 * half, x0 + 2 * half, y1)
    lg = [land_g[i] for i in land_t.query(b)]
    land = rasterio.features.rasterize(((g, 1) for g in lg), out_shape=best[1].shape, transform=tr, dtype='uint8').astype(bool)
    ng = [(ndf_g[i], NDF.get(ndf_f[i]['properties']['typelem'], 6)) for i in ndf_t.query(b)]
    nd = rasterio.features.rasterize(ng, out_shape=best[1].shape, transform=tr, dtype='uint8') if ng else np.zeros(best[1].shape, 'uint8')
    return best[1], land, nd, tr, x0, y1


def polys(mask, tr, amin, simp):
    out = [shape(g) for g, v in rasterio.features.shapes(mask.astype('uint8'), mask=mask, transform=tr) if v == 1]
    g = unary_union([p for p in out if p.area >= amin]) if out else None
    if g is None or g.is_empty: return []
    g = g.buffer(4, join_style=1).buffer(-4, join_style=1).simplify(simp, preserve_topology=True)
    g = shp_tr(to84, g)
    return [[[[round(a, 5), round(b, 5)] for a, b in r.coords] for r in [p.exterior, *p.interiors]] for p in getattr(g, 'geoms', [g]) if not p.is_empty]


land_c = {}
def fetch16(x, y, maxd=30000):
    """distance libre dans 16 directions (0 = N), sur le trait de côte vectoriel (tuiles de 25 m)"""
    out = []
    for k in range(16):
        a = math.radians(k * 22.5); ln = LineString([(x, y), (x + math.sin(a) * maxd, y + math.cos(a) * maxd)])
        d = maxd
        for i in land_t.query(ln):
            it = ln.intersection(land_g[i])
            if not it.is_empty: d = min(d, it.distance(ln.interpolate(0)))
        out.append(int(d))
    return out


def main():
    res = []
    for p in PLAGES:
        x, y = to93(p['lon'], p['lat']); R = p['r']; lim = p.get('max', math.inf)   # max : là où la mer isole vite des rochers
        z, land, nd, tr, x0, y1 = window(x, y, HALF)
        site = min(SITES, key=lambda s: (s[1] - x) ** 2 + (s[2] - y) ** 2); rm = site[3]
        elev = z - rm['zh_ref']
        rr, cc = np.mgrid[0:z.shape[0], 0:z.shape[1]]
        dc = np.hypot(x0 + cc * RES - x, y1 - rr * RES - y)                    # distance au centre de la plage
        if p.get('clip'):                                                     # presqu'île : seul le côté décrit est étudié
            cl = shp_tr(to93, Polygon([(b, a) for a, b in p['clip']]))
            dc[~rasterio.features.rasterize([(cl, 1)], out_shape=z.shape, transform=tr, dtype='uint8').astype(bool)] = 9e9
        disc = seg = dc <= R
        if p.get('axe') is not None:                                          # bande vers la mer
            t = math.radians(p['axe']); ex, ny = x0 + cc * RES - x, y1 - rr * RES - y
            seg = (np.abs(ex * math.cos(t) - ny * math.sin(t)) <= R) & (ex * math.sin(t) + ny * math.cos(t) >= -R) & (dc < 9e8)
        e = np.nan_to_num(elev, nan=-20.).astype(np.float64)
        # seule la terre d'où l'on vient compte comme refuge : la plus grande terre de la fenêtre (pas un îlot)
        lab, n = ndi.label(land); big = lab == (1 + np.argmax(ndi.sum(land, lab, np.arange(1, n + 1)))) if n else land
        m = e.copy(); m[big] = np.maximum(m[big], 15)
        seed = np.full_like(m, -30.); seed[big] = m[big]
        bott = reconstruction(np.minimum(seed, m), m, method='dilation')       # point le plus bas du meilleur chemin vers la terre
        dl = ndi.distance_transform_edt(~(big & (dc <= p['haut']) if p.get('haut') else big)) * RES
        hmid = (rm['bmve'] + rm['bmme']) / 2
        sea = ~land
        trap = sea & (e >= rm['bmve']) & (e - bott > TRAP)
        trap = ndi.binary_closing(trap, iterations=2) & sea
        lt, nt = ndi.label(trap)
        if nt:
            sz = ndi.sum(trap, lt, np.arange(1, nt + 1)) * RES * RES
            keep = np.zeros(nt + 1, bool); keep[1:] = sz >= 300; trap = keep[lt]
        near_trap = ndi.binary_dilation(trap, iterations=2)
        dry = big | (sea & (e >= hmid) & (bott >= hmid))
        zone = sea & dry & (dl <= lim) & ~near_trap & seg
        zone = ndi.binary_opening(zone, iterations=1)
        lz, nz = ndi.label(zone | big, structure=np.ones((3, 3)))              # d'un seul tenant avec la terre
        zone &= lz == lz[big][0]
        axe = p.get('axe') is not None
        if axe:                                                               # bande : seulement la plage elle-même, pas l'autre côté d'une jetée
            lz, nz = ndi.label(zone, structure=np.ones((3, 3))); zone = lz == 1 + np.argmax(ndi.sum(zone, lz, np.arange(1, nz + 1)))
        rough = nan_smooth(np.abs(z - nan_smooth(z, 3)), 5)
        rocky = sea & ((np.isin(nd, (1, 2)) & (rough > T_LOW)) | (rough > T_HIGH))
        # distance de la mer au haut de plage (médiane le long de la plage) pour chaque hauteur d'eau
        edge = ndi.binary_dilation(big) & sea & disc
        larg = []
        for h in LEVELS:
            wet = sea & ~(e >= h); lw, nw = ndi.label(wet)
            wet = lw == 1 + np.argmax(ndi.sum(wet, lw, np.arange(1, nw + 1)))  # la mer, pas une cuvette
            larg.append(int(round(np.median(ndi.distance_transform_edt(~wet)[edge]) * RES / 10) * 10))
        low = sea & seg & ~rocky & (e >= rm['bmve'] - 0.45) & (e < hmid) & (e - bott <= TRAP) & (dl <= lim) & ~near_trap
        low = ndi.binary_opening(low, iterations=1)
        if axe:                                                               # relié à la zone, sans les petites taches isolées
            ll, nl = ndi.label(low, structure=np.ones((3, 3))); sz = ndi.sum(low, ll, np.arange(1, nl + 1)) * RES * RES
            low = np.isin(ll, [k for k in range(1, nl + 1) if sz[k - 1] >= 2000 and (ndi.binary_dilation(ll == k, iterations=3) & zone).any()])
        bas = [int(round(v / 10) * 10) for v in np.percentile(dl[low], [10, 90])] if low.sum() * RES * RES >= 5000 else None
        rz = rocky & zone; ra = rz.sum() * RES * RES
        rh = None
        if ra >= 1500:                                                        # hauteur d'eau sous laquelle le tiers des rochers proches se découvre
            rh = round(float(np.percentile(e[rz], 67)), 1)
        off = np.argwhere((dl > 120) & (dl < 160) & sea & disc)                # point en mer, face à la plage, pour l'exposition
        k = off[np.argmin(np.hypot(x0 + off[:, 1] * RES - x, y1 - off[:, 0] * RES - y))]
        fx, fy = x0 + k[1] * RES, y1 - k[0] * RES
        zp = polys(zone, tr, 600, 4)
        lt, nt = ndi.label(trap)                                 # rochers et bancs entiers dès qu'un bout est proche de la plage
        pres = ndi.binary_dilation(zone | low, iterations=22) if axe else (dc <= R + 110) & (dl <= 700)
        tp = polys(np.isin(lt, np.unique(lt[trap & pres])) & trap, tr, 300, 5)
        t150 = bool((trap & (dl <= 150) & seg).sum() * RES * RES >= 300); t400 = int((trap & (dl <= 400) & seg).sum() * RES * RES)
        zm = unary_union([shp_tr(to93, Polygon(q[0])) for q in zp])
        osm = {k: dict(v, d=int(round(zm.distance(Point(to93(v['lon'], v['lat']))) / 10) * 10)) for k, v in OSM.get(p['id'], {}).items()}
        o = {k: v for k, v in p.items() if k not in ('r', 'clip', 'src', 'max', 'axe', 'haut')}
        o['osm'] = osm
        if p.get('max'): o['maxd'] = p['max']
        o.update(port=p['port'], bmve=rm['bmve'], bmme=rm['bmme'], larg=larg, roche=int(round(100 * rz.sum() / max(1, zone.sum()))), roche_h=rh,
                 fetch=fetch16(fx, fy), bas=bas, zone=zp, pieges=tp)
        if bas and p.get('couteaux'):
            aff = low
            if axe:                                              # contour lisible : trous et échancrures de quelques mètres bouchés, sans toucher aux endroits encerclés
                aff = ndi.binary_closing(np.pad(low, 6), iterations=4)[6:-6, 6:-6] | low
                ho, nh = ndi.label(ndi.binary_fill_holes(aff) & ~aff); sz = ndi.sum(ho > 0, ho, np.arange(1, nh + 1)) * RES * RES
                aff = ndi.binary_opening((aff | np.isin(ho, [k for k in range(1, nh + 1) if sz[k - 1] < 2500])) & sea & ~near_trap & (e >= rm['bmve'] - 0.45), iterations=2)
            o['baszone'] = polys(aff, tr, 2000 if axe else 600, 6 if axe else 4)
        res.append(o)
        print(f"{p['nom'][:28]:28s} zone {zone.sum()*25/1e4:5.1f} ha, rochers {o['roche']:3d} % (sous {rh} m), mer à {LEVELS[2]},{LEVELS[4]},{LEVELS[6]},{LEVELS[8]} m : "
              f"{larg[2]},{larg[4]},{larg[6]},{larg[8]} m | pièges <=400 m : {t400} m² (dès 150 m : {t150}), polygones {len(zp)}/{len(tp)} | bas de plage en sable {bas} | fetch {o['fetch']}")
    json.dump({'v': 1, 'levels': LEVELS, 'plages': res}, open(OUT, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(os.path.getsize(OUT) // 1024, 'Ko')


if __name__ == '__main__':
    main()
