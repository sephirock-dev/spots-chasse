#!/usr/bin/env python3
"""Cantonnements à crustacés de Cosqueville (arrêté du 18 mai 1965) et de Quinéville (arrêté du 5 février 1980).

L'arrêté n° 116/2026 de la Manche (article 7) les cite comme toujours applicables et la pêche sous-marine y est
interdite, mais les données du Shom ne les contiennent pas et leurs limites n'ont pas été trouvées en ligne.
En attendant ces limites (DDTM de la Manche, 02 50 79 15 00), ce script :
  - ajoute à data/zones.geojson, pour chacun, un secteur « à vérifier » (contour en tirets, kind « averifier »)
    et un repère « ? » ; le secteur est volontairement large, ce n'est pas la zone elle-même ;
  - marque les spots du secteur dans data/spots.geojson (propriété `canton`) : avertissement dans la fiche et le
    Conseil, note divisée par deux (core.js, scoreAt).
Quand les limites seront connues : remplacer le secteur par la vraie zone (kind « interdit »), retirer les spots
qu'elle contient et vider SECTEURS.

À relancer après spots_merge.py et layers.py. Usage : python pipeline/cantonnements.py
"""
import json
import os

from shapely.geometry import box, shape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# secteur : ouest, sud, est, nord ; repere : latitude, longitude du « ? » (côté large, à l'écart des spots)
SECTEURS = {
    'cosqueville': {'nom': 'Cosqueville', 'date': '18 mai 1965', 'secteur': (-1.440, 49.7015, -1.375, 49.7350), 'repere': (49.7320, -1.4075)},
    'quineville': {'nom': 'Quinéville', 'date': '5 février 1980', 'secteur': (-1.290, 49.4950, -1.210, 49.5400), 'repere': (49.5180, -1.2125)},
}


def lire(nom):
    return json.load(open(os.path.join(ROOT, 'data', nom), encoding='utf-8'))


def ecrire(nom, d):
    json.dump(d, open(os.path.join(ROOT, 'data', nom), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))


zones, spots = lire('zones.geojson'), lire('spots.geojson')
zones['features'] = [f for f in zones['features'] if f['properties']['kind'] != 'averifier']
for f in spots['features']:
    f['properties'].pop('canton', None)
for cle, s in SECTEURS.items():
    g = box(*s['secteur'])
    prop = {'kind': 'averifier', 'label': f"Cantonnement à crustacés de {s['nom']} : limites à demander",
            'info': f"La pêche sous-marine y est interdite (arrêté du {s['date']}, toujours applicable). Limites exactes inconnues : "
                    "le cadre montre le secteur à vérifier, pas la zone. DDTM de la Manche : 02\u00a050\u00a079\u00a015\u00a000."}
    lat, lon = s['repere']
    # contour en ligne, pas en polygone : la carte reste cliquable à l'intérieur (profondeur au doigt)
    zones['features'] += [{'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': [list(c) for c in g.exterior.coords]}, 'properties': prop},
                          {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [lon, lat]}, 'properties': prop}]
    n = 0
    for f in spots['features']:
        if shape(f['geometry']).intersects(g):
            f['properties']['canton'] = cle
            n += 1
    print(f"{s['nom']} : {n} spots marqués")
ecrire('zones.geojson', zones)
ecrire('spots.geojson', spots)
