#!/usr/bin/env python3
"""Assemble data/especes.json : textes (pipeline/especes_textes.json) + photos, auteurs, licences et liens
tirés de la branche « especes » (especes-liens.json, img/*.jpg), photos copiées dans data/especes/.
Une espèce absente de la branche garde la photo et les liens qu'elle a déjà dans data/especes.json.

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
    r'Darkone': 'Darkone',
    r'SebastianVelazquez': 'Sebastian Velazquez',
}

textes = json.load(open(os.path.join(HERE, 'especes_textes.json'), encoding='utf-8'))
liens = json.load(open(os.path.join(SRC, 'especes-liens.json'), encoding='utf-8'))
os.makedirs(os.path.join(ROOT, 'data', 'especes'), exist_ok=True)
fait = {e['id']: e for e in json.load(open(os.path.join(ROOT, 'data', 'especes.json'), encoding='utf-8'))['especes']}
for e in textes['especes']:
    if e['id'] not in liens and e['id'] in fait:
        e.update({k: fait[e['id']].get(k) for k in ('doris', 'wikipedia', 'photo')})
        continue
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


def insec(v):
    """Espaces insécables devant : ; ! ? » et après «, pour que la ponctuation ne passe pas seule à la ligne."""
    if isinstance(v, list):
        return [insec(x) for x in v]
    return re.sub(r'« ', '«\u00a0', re.sub(r' ([:;!?»])', '\u00a0\\1', v)) if isinstance(v, str) else v


TEXTES = ('reconnaitre', 'confusions', 'habitat', 'profondeur', 'moment', 'technique', 'mesure', 'conseil', 'ou', 'apnee')
for e in textes['especes']:
    e.update({k: insec(e[k]) for k in TEXTES if e.get(k)})
for k in ('general', 'general_pied', 'sources', 'sources_pied'):
    textes[k] = insec(textes[k])
json.dump(textes, open(os.path.join(ROOT, 'data', 'especes.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(textes['especes']), 'espèces ->', os.path.join(ROOT, 'data', 'especes.json'))
