"""Ajoute les spots des zones d'extension à data/spots.geojson sans toucher aux spots existants.

- Identifiants : numérotation globale continuée (« type-N », N à la suite du plus grand N existant), dans l'ordre
  côte ouest puis côte est : favoris, prises, notes et spots vérifiés restent attachés aux mêmes zones.
- Noms : « Lieu k », k à la suite du plus grand numéro déjà utilisé pour ce lieu.
Entrées : /home/claude/data/spots_nord_cotentin.geojson (copie de data/spots.geojson avant extension),
ext/spots_ouest.geojson et ext/spots_est.geojson (avec edge et chenal_m, voir navigation_ext.py)."""
import json, os, re, shutil

D = '/home/claude/data/'
REPO = '/home/claude/spots-chasse/data/spots.geojson'
BASE = D + 'spots_nord_cotentin.geojson'
if not os.path.exists(BASE):
    shutil.copy(REPO, BASE)
base = json.load(open(BASE))
feats = base['features']
n = max(int(f['properties']['id'].split('-')[-1]) for f in feats)
count = {}
for f in feats:
    p = f['properties']
    m = re.match(r'^(.*) (\d+)$', p['name'])
    if m:
        count[p['place']] = max(count.get(p['place'], 0), int(m.group(2)))
added = {}
KEYS = list(feats[0]['properties'].keys())
for reg in ('ouest', 'est'):
    for f in json.load(open(D + f'ext/spots_{reg}.geojson'))['features']:
        p = f['properties']
        n += 1
        p['id'] = f"{p['type']}-{n}"
        count[p['place']] = count.get(p['place'], 0) + 1
        p['name'] = f"{p['place']} {count[p['place']]}"
        missing = set(KEYS) - set(p)
        assert not missing, (p['id'], missing)
        f['properties'] = {k: p[k] for k in KEYS}
        feats.append(f)
        added[reg] = added.get(reg, 0) + 1
ids = [f['properties']['id'] for f in feats]
assert len(ids) == len(set(ids))
base['meta'] = dict(base.get('meta', {}), extension='déc. 2026 : côte ouest jusqu\'au havre de Saint-Germain-sur-Ay, '
                    'côte est jusqu\'à la baie des Veys et îles Saint-Marcouf')
json.dump(base, open(REPO, 'w'), ensure_ascii=False, separators=(',', ':'), allow_nan=False)
print('ajoutés', added, '| total', len(feats), '| dernier identifiant', ids[-1], '| taille', os.path.getsize(REPO) // 1024, 'Ko')
