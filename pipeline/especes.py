#!/usr/bin/env python3
"""Photos des fiches espèces (Wikimedia Commons, licences libres) et liens DORIS / Wikipédia.

Lancé par .github/workflows/especes.yml (Wikimedia n'est pas joignable depuis l'espace de travail de Claude) ;
le résultat est poussé sur la branche « especes », puis recopié dans l'app après relecture.

- Espèce sans choix dans pipeline/especes_choix.json : vignettes candidates (candidats/<id>/NN.jpg)
  et leurs métadonnées (candidats/<id>.json) pour choisir.
- Espèce avec un choix (titre « File:… » sur Commons) : photo en 800 px (img/<id>.jpg).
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
    # pêche à pied
    'coque': ['Cerastoderma edule'],
    'palourde': ['Ruditapes decussatus', 'Ruditapes philippinarum'],
    'couteau': ['Ensis magnus', 'Ensis siliqua', 'Ensis leei', 'Solen marginatus'],
    'moule': ['Mytilus edulis'],
    'huitre': ['Magallana gigas', 'Crassostrea gigas', 'Ostrea edulis'],
    'bigorneau': ['Littorina littorea'],
    'patelle': ['Patella vulgata'],
    'bouquet': ['Palaemon serratus'],
    'crevette_grise': ['Crangon crangon'],
    'crabe_vert': ['Carcinus maenas'],
}
N_CANDIDATES = 12
LOG = []


def log(*a):
    s = ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)


def get(url, binary=False, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                data = r.read()
            time.sleep(0.3)
            return data if binary else json.loads(data)
        except Exception as e:  # noqa: BLE001 - on réessaie, puis on remonte l'erreur
            if k == tries - 1:
                raise
            log('  nouvel essai :', url[:120], e)
            time.sleep(3 + 5 * k)


def sparql(q):
    return get('https://query.wikidata.org/sparql?format=json&query=' + urllib.parse.quote(q))['results']['bindings']


def doris_property():
    """Propriété Wikidata « DORIS ID » et son modèle d'URL."""
    rows = sparql('SELECT ?p ?l ?fmt WHERE { ?p wikibase:propertyType wikibase:ExternalId ; rdfs:label ?l . '
                  'FILTER(LANG(?l) = "en" && CONTAINS(LCASE(?l), "doris")) OPTIONAL { ?p wdt:P1630 ?fmt } }')
    for r in rows:
        if 'fmt' in r:
            log('Propriété DORIS :', r['p']['value'], r['l']['value'], r['fmt']['value'])
            return r['p']['value'].rsplit('/', 1)[1], r['fmt']['value']
    log('Propriété DORIS introuvable')
    return None, None


def taxon(latin, dprop):
    dor = f'OPTIONAL {{ ?item wdt:{dprop} ?doris }}' if dprop else ''
    q = (f'SELECT ?item ?img ?fr ?doris WHERE {{ ?item wdt:P225 "{latin}" . OPTIONAL {{ ?item wdt:P18 ?img }} {dor} '
         f'OPTIONAL {{ ?fr schema:about ?item ; schema:isPartOf <https://fr.wikipedia.org/> }} }} LIMIT 20')
    rows = sparql(q)
    imgs, fr, doris = [], None, None
    for r in rows:
        if 'img' in r:
            t = 'File:' + urllib.parse.unquote(r['img']['value'].rsplit('/', 1)[1])
            if t not in imgs:
                imgs.append(t)
        fr = fr or (r['fr']['value'] if 'fr' in r else None)
        doris = doris or (r['doris']['value'] if 'doris' in r else None)
    return imgs, fr, doris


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
    dprop, dfmt = doris_property()
    liens = {}
    for sid, names in SPECIES.items():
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
                    for t in commons_search(n):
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
