"""Complète les références altimétriques (RAM) sans rattachement au nivellement (zh_ref absent).

Les îles Saint-Marcouf et Saint-Germain-sur-Ay n'ont pas de cote du zéro hydrographique en IGN69 dans les RAM.
Le niveau moyen de la mer en IGN69 (nm + zh_ref) varie peu le long de la côte (0,2 à 0,7 m) : on prend la moyenne
des deux sites voisins les plus proches qui en ont un, et zh_ref = niveau moyen IGN69 - nm.
Écrit dans ext/ram.json (champ zh_ref_estime = true)."""
import json, math

F = '/home/claude/data/ext/ram.json'
d = json.load(open(F))
known = [f['properties'] for f in d['features'] if f['properties'].get('zh_ref') is not None]
for f in d['features']:
    p = f['properties']
    if p.get('zh_ref') is not None:
        continue
    near = sorted(known, key=lambda q: math.hypot((q['longitude'] - p['longitude']) * 0.65, q['latitude'] - p['latitude']))[:2]
    nm_ign = sum(q['nm'] + q['zh_ref'] for q in near) / len(near)
    p['zh_ref'] = round(nm_ign - p['nm'], 3)
    p['zh_ref_estime'] = True
    print(p['site'], 'zh_ref estimé', p['zh_ref'], 'd\'après', [q['site'] for q in near])
json.dump(d, open(F, 'w'), ensure_ascii=False)
