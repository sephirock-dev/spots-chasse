"""Couches d'information pour l'app : zones réglementées, cultures marines, épaves, câbles."""
import json
D = '/home/claude/data/'
def feats(fn): return json.load(open(D + fn))['features']
def r6(o):
    if isinstance(o, float): return round(o, 5)
    if isinstance(o, list): return [r6(v) for v in o]
    return o
RESTRN = {'1': 'mouillage interdit', '2': 'mouillage réglementé', '3': 'pêche interdite', '4': 'pêche réglementée',
          '7': 'accès interdit', '8': 'accès réglementé', '11': 'plongée interdite', '12': 'plongée réglementée', '27': 'vitesse limitée'}
zones = []
for f in feats('marcul.json') + feats('marcul_pt.json'):
    zones.append({'type': 'Feature', 'geometry': r6(f['geometry']) if f['geometry']['type'] != 'Point' else f['geometry'],
                  'properties': {'kind': 'culture', 'label': 'Culture marine – chasse interdite à proximité'}})
for f in feats('resare.json'):
    p = f['properties']
    codes = [c for c in (p.get('restrn') or '').split(',') if c]
    hard = bool(set(codes) & {'3', '4', '7', '11', '12'}) or p.get('catrea') == '9'
    txt = ', '.join(RESTRN.get(c, '') for c in codes if RESTRN.get(c)) or 'zone réglementée'
    name = p.get('nobjnm') or p.get('objnam') or ''
    info = p.get('ninfom') or ''
    if not hard:
        continue                      # zones de navigation seulement : sans intérêt pour la chasse
    zones.append({'type': 'Feature', 'geometry': r6(f['geometry']),
                  'properties': {'kind': 'interdit', 'label': (name + ' – ' if name else '') + txt, 'info': info}})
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
