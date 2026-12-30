#!/usr/bin/env python3
"""Photos des fiches espèces (Wikimedia Commons, licences libres) et liens DORIS / Wikipédia.

Lancé par .github/workflows/especes.yml (Wikimedia n'est pas joignable depuis l'espace de travail de Claude) ;
le résultat est poussé sur la branche « especes », puis recopié dans l'app après relecture.

- Espèce sans choix dans pipeline/especes_choix.json : vignettes candidates (candidats/<id>/NN.jpg)
  et leurs métadonnées (candidats/<id>.json) pour choisir.
- Espèce avec un choix (titre « File:… » sur Commons) : photo en 800 px (img/<id>.jpg).
- Seules les espèces sans photo dans data/especes/ sont traitées (toutes avec TOUTES=1).
- Toujours : especes-liens.json (photo retenue : auteur, licence, page Commons ; liens DORIS et Wikipédia).

Usage : python pipeline/especes.py <dossier de sortie>
"""
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from io import BytesIO

from PIL import Image

UA = 'spots-chasse/1.0 (https://github.com/sephirock-dev/spots-chasse ; fiches espèces)'
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'
HERE = os.path.dirname(os.path.abspath(__file__))
PHOTOS = os.path.join(os.path.dirname(HERE), 'data', 'especes')

# id de l'app -> noms scientifiques (le premier sert pour Wikidata, tous pour la recherche Commons)
SPECIES = {
    'sj': ['Pecten maximus'],
    'ormeau': ['Haliotis tuberculata'],
    'seiche': ['Sepia officinalis'],
    'homard': ['Homarus gammarus'],
    'tourteau': ['Cancer pagurus'],
    'araignee': ['Maja brachydactyla', 'Maja squinado'],
    'etrille': ['Necora puber'],
    'bar': ['Dicentrarchus labrax'],
    'lieu': ['Pollachius pollachius'],
    'vieille': ['Labrus bergylta'],
    'dorade': ['Spondyliosoma cantharus'],
    'dorade_royale': ['Sparus aurata'],
    'mulet': ['Chelon labrosus'],
    'congre': ['Conger conger'],
    'plie': ['Pleuronectes platessa'],
    'sole': ['Solea solea'],
    'turbot': ['Scophthalmus maximus'],
    'rouget': ['Mullus surmuletus'],
    'vive': ['Echiichthys vipera', 'Trachinus draco'],
    'meduse': ['Chrysaora hysoscella', 'Cyanea capillata', 'Rhizostoma pulmo'],
    'poulpe': ['Octopus vulgaris'],
    # pêche à pied
    'coque': ['Cerastoderma edule'],
    'palourde': ['Ruditapes decussatus', 'Ruditapes philippinarum'],
    'amande': ['Glycymeris glycymeris'],
    'couteau': ['Ensis magnus', 'Ensis siliqua', 'Ensis leei', 'Solen marginatus'],
    'moule': ['Mytilus edulis'],
    'huitre': ['Magallana gigas', 'Crassostrea gigas', 'Ostrea edulis'],
    'bigorneau': ['Littorina littorea'],
    'patelle': ['Patella vulgata'],
    'bouquet': ['Palaemon serratus'],
    'crevette_grise': ['Crangon crangon'],
    'crabe_vert': ['Carcinus maenas'],
}
N_CANDIDATES = 24
LOG = []


def log(*a):
    s = ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)


def get(url, binary=False, tries=3):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                data = r.read()
            time.sleep(0.3)
            return data if binary else json.loads(data)
        except Exception as e:  # noqa: BLE001 - on réessaie, puis on remonte l'erreur
            if k == tries - 1:
                raise
            log('  nouvel essai :', url[:120], e)
            time.sleep(3 + 5 * k)


def wikidata(**p):
    return get('https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({**p, 'format': 'json'}))


def doris_property():
    """Propriété Wikidata « DORIS » (identifiant externe) et modèle d'adresse des fiches."""
    for r in wikidata(action='wbsearchentities', search='DORIS', type='property', language='en', limit=10).get('search', []):
        if 'doris' in (r.get('label') or '').lower():
            log('Propriété DORIS :', r['id'], r['label'])
            return r['id'], 'https://doris.ffessm.fr/ref/specie/$1'
    log('Propriété DORIS introuvable')
    return None, None


def taxon(latin, dprop):
    """Images (P18), article de la Wikipédia en français et fiche DORIS du taxon portant ce nom scientifique (P225)."""
    ids = [x['title'] for x in wikidata(action='query', list='search', srsearch=f'haswbstatement:"P225={latin}"', srlimit=3)['query']['search']]
    imgs, fr, doris = [], None, None
    if not ids:
        return imgs, fr, doris
    ents = wikidata(action='wbgetentities', ids='|'.join(ids), props='claims|sitelinks', sitefilter='frwiki')['entities']
    for e in ents.values():
        val = lambda p: [c['mainsnak']['datavalue']['value'] for c in e.get('claims', {}).get(p, []) if c['mainsnak'].get('datavalue')]  # noqa: E731
        imgs += [t for t in ('File:' + v for v in val('P18')) if t not in imgs]
        t = e.get('sitelinks', {}).get('frwiki', {}).get('title')
        fr = fr or ('https://fr.wikipedia.org/wiki/' + urllib.parse.quote(t.replace(' ', '_')) if t else None)
        doris = doris or (val(dprop)[0] if dprop and val(dprop) else None)
    return imgs, fr, doris


def commons_category(name, n=24):
    """Photos rangées dans la catégorie Commons de l'espèce : répond même quand la recherche est saturée."""
    r = get('https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode({
        'action': 'query', 'list': 'categorymembers', 'cmtitle': 'Category:' + name, 'cmtype': 'file', 'cmlimit': 200, 'format': 'json'}))
    t = [x['title'] for x in r.get('query', {}).get('categorymembers', []) if re.search(r'\.(jpe?g|png|webp)$', x['title'], re.I)]
    return t[::max(1, len(t) // n)][:n]


def commons_search(text, n=N_CANDIDATES):
    url = 'https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode({
        'action': 'query', 'list': 'search', 'srnamespace': 6, 'srsearch': f'{text} filetype:bitmap',
        'srlimit': n, 'format': 'json'})
    for k in range(4):
        r = get(url)
        if 'query' in r:
            return [x['title'] for x in r['query']['search']]
        log('  réponse Commons :', json.dumps(r)[:200])
        time.sleep(10 * (k + 1))
    return []


def plain(v):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', html.unescape(v or ''))).strip()


def image_info(titles, width):
    out = {}
    for i in range(0, len(titles), 20):
        url = 'https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode({
            'action': 'query', 'titles': '|'.join(titles[i:i + 20]), 'prop': 'imageinfo',
            'iiprop': 'url|extmetadata|mime|size', 'iiurlwidth': width, 'format': 'json'})
        for p in get(url)['query']['pages'].values():
            ii = (p.get('imageinfo') or [None])[0]
            if not ii:
                continue
            md = ii.get('extmetadata', {})
            val = lambda k: plain(md.get(k, {}).get('value', ''))  # noqa: E731
            out[p['title']] = {
                'titre': p['title'], 'thumb': ii.get('thumburl') or ii['url'], 'page': ii['descriptionurl'],
                'mime': ii['mime'], 'w': ii['width'], 'h': ii['height'],
                'auteur': (val('Artist') or val('Credit'))[:160], 'licence': val('LicenseShortName'),
                'licence_url': md.get('LicenseUrl', {}).get('value', ''), 'description': val('ImageDescription')[:240],
            }
    return out


def save_jpeg(data, path, width):
    im = Image.open(BytesIO(data))
    im = im.convert('RGB')
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, 'JPEG', quality=80, progressive=True)
    return im.size


def main():
    os.makedirs(OUT, exist_ok=True)
    choix_path = os.path.join(HERE, 'especes_choix.json')
    choix = json.load(open(choix_path, encoding='utf-8')) if os.path.exists(choix_path) else {}
    try:
        dprop, dfmt = doris_property()
    except Exception as e:  # noqa: BLE001
        log('Wikidata :', e)
        dprop, dfmt = None, None
    liens = {}
    for sid, names in SPECIES.items():
        if os.path.exists(os.path.join(PHOTOS, sid + '.jpg')) and not os.environ.get('TOUTES'):
            continue
        log(f'== {sid} ({names[0]})')
        try:
            imgs, fr, doris = taxon(names[0], dprop)
        except Exception as e:  # noqa: BLE001
            log('  Wikidata :', e)
            imgs, fr, doris = [], None, None
        entry = {'wikipedia': fr, 'doris': dfmt.replace('$1', doris) if (doris and dfmt) else None}
        chosen = choix.get(sid)
        if chosen:
            info = image_info([chosen], 1000).get(chosen)
            if not info:
                log('  photo choisie introuvable :', chosen)
            elif info['mime'] not in ('image/jpeg', 'image/png', 'image/webp', 'image/tiff'):
                log('  format non pris en charge :', info['mime'])
            else:
                w, h = save_jpeg(get(info['thumb'], binary=True), os.path.join(OUT, 'img', f'{sid}.jpg'), 800)
                entry['photo'] = {k: info[k] for k in ('titre', 'page', 'auteur', 'licence', 'licence_url')}
                entry['photo'].update({'w': w, 'h': h})
                log('  photo :', chosen, '|', info['auteur'][:60], '|', info['licence'])
        else:
            titles = list(imgs)
            for n in names:
                try:
                    for t in commons_category(n) or commons_search(n):
                        if t not in titles:
                            titles.append(t)
                except Exception as e:  # noqa: BLE001
                    log('  recherche Commons :', n, e)
            titles = [t for t in titles if re.search(r'\.(jpe?g|png|webp)$', t, re.I)][:N_CANDIDATES]
            infos = image_info(titles, 360) if titles else {}
            cands = []
            for k, t in enumerate(titles):
                info = infos.get(t)
                if not info:
                    continue
                try:
                    save_jpeg(get(info['thumb'], binary=True), os.path.join(OUT, 'candidats', sid, f'{k:02d}.jpg'), 360)
                except Exception as e:  # noqa: BLE001
                    log('  vignette :', t, e)
                    continue
                info['n'] = k
                cands.append(info)
            json.dump(cands, open(os.path.join(OUT, 'candidats', f'{sid}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
            log(f'  {len(cands)} candidates (P18 : {len(imgs)})')
        liens[sid] = entry
    json.dump(liens, open(os.path.join(OUT, 'especes-liens.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    try:
        main()
    finally:
        os.makedirs(OUT, exist_ok=True)
        open(os.path.join(OUT, 'log.txt'), 'a', encoding='utf-8').write('\n'.join(LOG) + '\n')
