#!/usr/bin/env python3
"""Assemble data/especes.json : textes (pipeline/especes_textes.json) + photos, auteurs, licences et liens
tirés de la branche « especes » (especes-liens.json, img/*.jpg), photos copiées dans data/especes/.

Usage : python pipeline/especes_build.py <clone de la branche especes>
"""
import json
import os
import re
import shutil
import sys

SRC = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
# crédits longs de Commons ramenés au nom de l'auteur
AUTEURS = {
    r'Matthieu Sontag': 'Matthieu Sontag',
    r'made by Citron': 'Citron',
    r'Julien Renoult': 'Julien Renoult',
}

textes = json.load(open(os.path.join(HERE, 'especes_textes.json'), encoding='utf-8'))
liens = json.load(open(os.path.join(SRC, 'especes-liens.json'), encoding='utf-8'))
os.makedirs(os.path.join(ROOT, 'data', 'especes'), exist_ok=True)
for e in textes['especes']:
    l = liens.get(e['id'], {})
    e['doris'], e['wikipedia'] = l.get('doris'), l.get('wikipedia')
    p = l.get('photo')
    if p:
        aut = p['auteur']
        for pat, nom in AUTEURS.items():
            if re.search(pat, aut):
                aut = nom
        e['photo'] = {'auteur': aut, 'licence': p['licence'], 'page': p['page']}
        shutil.copy(os.path.join(SRC, 'img', f"{e['id']}.jpg"), os.path.join(ROOT, 'data', 'especes', f"{e['id']}.jpg"))
    else:
        print('pas de photo :', e['id'])
json.dump(textes, open(os.path.join(ROOT, 'data', 'especes.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(textes['especes']), 'espèces ->', os.path.join(ROOT, 'data', 'especes.json'))
