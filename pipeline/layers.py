"""Couches d'information pour l'app : zones réglementées, cultures marines, épaves, câbles.

SPOTS_DATA=/home/claude/data/ext/ python3 layers.py  → emprise étendue (déc. 2026), avec les îles Saint-Marcouf."""
import json, os
from shapely.geometry import shape, mapping
from shapely.ops import unary_union, transform as shp_tr
from pyproj import Transformer
D = os.environ.get('SPOTS_DATA', '/home/claude/data/')
to93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
to84 = Transformer.from_crs(2154, 4326, always_xy=True).transform
# précisions pour des zones sans nom dans la base Shom (identifiant INSPIRE)
NAMES = {
    'FR000035920800003': ('Île de Terre (îles Saint-Marcouf)', "Réserve ornithologique : accès à l'île interdit toute "
                          "l'année ; débarquement, navigation et mouillage interdits dans la zone (arrêté du préfet "
                          "maritime de la Manche et de la mer du Nord du 24 juillet 2019)."),
    'FR000010084900003': ('Île de Terre (îles Saint-Marcouf)', "Réserve ornithologique : accès interdit toute l'année."),
}
INFO = {'FR000010085000003': ('Zone de protection des oiseaux – baie des Veys',
                              "Réserve naturelle (Beauguillot) : renseignez-vous sur sa réglementation avant toute "
                              "pêche à pied ; ne dérangez pas les oiseaux.")}
def feats(fn): return json.load(open(D + fn))['features']
def r6(o):
    if isinstance(o, float): return round(o, 5)
    if isinstance(o, list): return [r6(v) for v in o]
    return o
RESTRN = {'1': 'mouillage interdit', '2': 'mouillage réglementé', '3': 'pêche interdite', '4': 'pêche réglementée',
          '7': 'accès interdit', '8': 'accès réglementé', '11': 'plongée interdite', '12': 'plongée réglementée', '27': 'vitesse limitée'}
# 100 m : arrêté n° 15/1964 (pêche sous-marine en Normandie), distance lue sur calvados.gouv.fr ; 3 m : arrêté n° 116/2026, article 7
PARC = "Pêche sous-marine interdite à moins de 100 m. À pied, pas de coquillage de l'espèce élevée à moins de 3 m."
zones = []
for f in feats('marcul.json') + feats('marcul_pt.json'):
    zones.append({'type': 'Feature', 'geometry': r6(f['geometry']) if f['geometry']['type'] != 'Point' else f['geometry'],
                  'properties': {'kind': 'culture', 'label': 'Culture marine', 'info': PARC}})
for f in feats('resare.json'):
    p = f['properties']
    codes = [c for c in (p.get('restrn') or '').split(',') if c]
    hard = bool(set(codes) & {'3', '4', '7', '11', '12'}) or p.get('catrea') == '9'
    txt = ', '.join(RESTRN.get(c, '') for c in codes if RESTRN.get(c)) or 'zone réglementée'
    name = p.get('nobjnm') or p.get('objnam') or ''
    info = p.get('ninfom') or ''
    if p.get('inspireid') in NAMES:
        name, info = NAMES[p['inspireid']]
    if not name and '22' in (p.get('catrea') or '').split(','):
        name = 'Cantonnement à crustacés'
    if p.get('inspireid') in INFO:
        zones.append({'type': 'Feature', 'geometry': r6(f['geometry']),
                      'properties': {'kind': 'info', 'label': INFO[p['inspireid']][0], 'info': INFO[p['inspireid']][1]}})
        continue
    if not hard:
        continue                      # zones de navigation seulement : sans intérêt pour la chasse
    zones.append({'type': 'Feature', 'geometry': r6(f['geometry']),
                  'properties': {'kind': 'interdit', 'label': (name + ' – ' if name else '') + txt, 'info': info}})
# île du Large (îles Saint-Marcouf) : pas de zone dans la base Shom, contour de l'île + 100 m
large = [shp_tr(to93, shape(f['geometry'])) for f in feats('limtm.json')
         if shape(f['geometry']).distance(shape({'type': 'Point', 'coordinates': [-1.1461, 49.4975]})) < 0.002]
if large:
    g = shp_tr(to84, unary_union(large).buffer(100).simplify(5))
    zones.append({'type': 'Feature', 'geometry': r6(mapping(g)),
                  'properties': {'kind': 'interdit', 'label': 'Île du Large (îles Saint-Marcouf) – débarquement réglementé',
                                 'info': "Débarquement interdit pendant la nidification des oiseaux ; le reste de l'année, "
                                         "seulement avec une autorisation préfectorale (arrêté du préfet maritime du 24 juillet 2019)."}})
ep = []
for f in feats('wrecks.json') + feats('obstrn.json'):
    p = f['properties']
    if 'type_obj' not in p and (p.get('brassiage') is None or p.get('brassiage') > 20):
        continue
    ep.append({'type': 'Feature', 'geometry': f['geometry'],
               'properties': {'nom': p.get('nom') or '', 'type': (p.get('type_obj') or p.get('caract_obj') or 'obstruction')[:140],
                              'brassiage': p.get('brassiage'), 'wreck': 'type_obj' in p}})
cb = [{'type': 'Feature', 'geometry': r6(f['geometry']), 'properties': {'kind': 'cable'}} for f in feats('cables.json')]
for name, fs in (('zones', zones), ('epaves', ep), ('cables', cb)):
    json.dump({'type': 'FeatureCollection', 'features': fs}, open(D + f'app_{name}.geojson', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(name, len(fs))
print(set((f['properties']['type']) for f in ep))
print([f['properties'] for f in ep[:3]])
