#!/usr/bin/env python3
"""Cantonnements à crustacés absents des données du Shom : Cosqueville, Quinéville et Diélette.

  - Cosqueville (arrêté ministériel n° 2311 du 18 mai 1965) et Quinéville, dit aussi Saint-Floxel (arrêté du 5 février
    1980) : l'arrêté n° 116/2026 de la Manche (article 7) les cite comme toujours applicables. Une recherche approfondie
    (26 décembre 2026 : Docob Natura 2000 du cap Lévi, comité des pêches, SMEL, Ifremer, DDTM, DIRM, Shom, clubs) n'a
    trouvé leurs limites nulle part.
  - Diélette (arrêté n° 36/99 du 16 novembre 1999) : il entoure la centrale de Flamanville. Repères de la FNPSA : poste de
    garde de la route EDF, ancien caisson, bouée cardinale ouest, bouée sud-ouest, espar de la digue sud ; sans coordonnées
    pour les deux premiers. La FNPSA y dit la pêche sous-marine interdite.
Ceux de Pirou et de Saint-Germain-sur-Ay sont dans les données du Shom, et leurs bouées (comité régional des pêches, bilan
2019) tombent au même endroit : ils sont exclus des spots.
En attendant ces limites (DDTM de la Manche, 02 50 79 15 00), ce script :
  - ajoute à data/zones.geojson, pour chacun, un secteur « à vérifier » (contour en tirets, kind « averifier »)
    et un repère « ? » ; le secteur est volontairement large, ce n'est pas la zone elle-même ;
  - marque les spots du secteur dans data/spots.geojson (propriété `canton`) : avertissement dans la fiche et le
    Conseil, note divisée par deux (core.js, scoreAt).
Quand les limites seront connues : remplacer le secteur par la vraie zone (kind « interdit »), retirer les spots
qu'elle contient et vider SECTEURS.

À relancer après spots_merge.py, layers.py et interdits.py. Usage : python pipeline/cantonnements.py
"""
import json
import os

from shapely.geometry import Polygon, box, shape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEL = "DDTM de la Manche : 02\u00a050\u00a079\u00a015\u00a000."
INCONNUES = "Limites introuvables en ligne : le cadre montre le secteur à vérifier, pas la zone. " + TEL
# repere : latitude, longitude du « ? » (côté large, à l'écart des spots)
SECTEURS = {
    'cosqueville': {'nom': 'Cosqueville', 'secteur': box(-1.440, 49.7015, -1.375, 49.7350), 'repere': (49.7320, -1.4075),
                    'info': "La pêche sous-marine y est interdite (arrêté du 18 mai 1965, toujours applicable). " + INCONNUES},
    'quineville': {'nom': 'Quinéville', 'secteur': box(-1.290, 49.4950, -1.210, 49.5400), 'repere': (49.5180, -1.2125),
                   'info': "La pêche sous-marine y est interdite (arrêté du 5 février 1980, toujours applicable). " + INCONNUES},
    'dielette': {'nom': 'Diélette', 'repere': (49.5472, -1.8985),
                 'secteur': Polygon([(-1.8740, 49.5480), (-1.8870, 49.5487), (-1.9015, 49.5447), (-1.8950, 49.5385), (-1.8890, 49.5334), (-1.8830, 49.5334), (-1.8790, 49.5400)]),
                 'info': "Il entoure la centrale de Flamanville, jusqu'à la bouée cardinale ouest (arrêté du 16 novembre 1999). "
                         "La pêche sous-marine y est interdite d'après la FNPSA. Contour approximatif. " + TEL},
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
    g = s['secteur']
    prop = {'kind': 'averifier', 'label': f"Cantonnement à crustacés de {s['nom']} : limites à demander", 'info': s['info']}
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
