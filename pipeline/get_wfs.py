"""Télécharge les couches vectorielles du Shom (WFS INSPIRE) sur une emprise donnée.

Usage : python3 get_wfs.py <dossier de sortie> <lon_min> <lat_min> <lon_max> <lat_max>
Les fichiers ont les mêmes noms que ceux du premier passage (Nord-Cotentin) pour que les
scripts du pipeline puissent lire indifféremment l'un ou l'autre dossier.
"""
import json, os, sys, time, urllib.parse, urllib.request

WFS = 'https://services.data.shom.fr/INSPIRE/wfs'
LAYERS = {
    'limtm.json': 'LIMTM_2154_WFS:limite_terre_mer_france_metropolitaine_polygones',
    'ndf.json': 'NDF_BDD_WLD_WGS84G_WFS:natures_fond_50000',
    'marcul.json': 'REGLEMENTATION_NAVIGATION_BDD_WFS:marcul_polygon',
    'marcul_pt.json': 'REGLEMENTATION_NAVIGATION_BDD_WFS:marcul_point',
    'resare.json': 'REGLEMENTATION_NAVIGATION_BDD_WFS:resare_polygon',
    'resare_pt.json': 'REGLEMENTATION_NAVIGATION_BDD_WFS:resare_point',
    'hrbare.json': 'INFORMATIONS_PORTUAIRES_BDD_WFS:hrbare_polygon',
    'wrecks.json': 'EPAVES_BDD_WFS:wrecks',
    'obstrn.json': 'EPAVES_BDD_WFS:obstrn',
    'cables.json': 'CABLES_BDD_WFS:cblsub_lv',
    'vmax.json': 'COURANTS2D_WFS_VMAX:vmax2d_surf',
    'ram.json': 'RAM_BDD_WLD_WGS84G_WFS:ram_3857',
    'bal_boylat.json': 'BALISAGE_BDD_WFS:boylat',
    'bal_bcnlat.json': 'BALISAGE_BDD_WFS:bcnlat',
    'bal_boycar.json': 'BALISAGE_BDD_WFS:boycar',
    'bal_bcncar.json': 'BALISAGE_BDD_WFS:bcncar',
    'bal_boyspp.json': 'BALISAGE_BDD_WFS:boyspp',
    'delmar.json': 'DELMAR_BDD_WFS:au_maritimeboundary_agreedmaritimeboundary',
}
MAXF = 20000          # pas de pagination (le serveur la refuse sans clé de tri) : une seule requête


def get(layer, bbox):
    q = dict(service='WFS', version='1.1.0', request='GetFeature', typeName=layer, outputFormat='application/json',
             srsName='EPSG:4326', bbox=','.join(map(str, bbox)) + ',EPSG:4326', maxFeatures=MAXF)
    url = WFS + '?' + urllib.parse.urlencode(q)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=600) as r:
                body = r.read()
            return json.loads(body)
        except Exception as e:
            err = f'{e!r} {body[:300] if "body" in locals() else ""}'; time.sleep(5 * (attempt + 1))
    raise RuntimeError(f'{layer}: {err}')


def main():
    out, bbox = sys.argv[1], [float(v) for v in sys.argv[2:6]]
    os.makedirs(out, exist_ok=True)
    for name, layer in LAYERS.items():
        if os.path.exists(os.path.join(out, name)):
            continue                          # déjà téléchargé (reprise)
        try:
            feats = get(layer, bbox)['features']
        except RuntimeError as e:             # couche non publique (401) ou indisponible : on continue
            print(f'{name}: ÉCHEC {e}', flush=True)
            continue
        if len(feats) >= MAXF:
            raise RuntimeError(f'{layer}: {MAXF} objets ou plus, emprise à découper')
        json.dump(dict(type='FeatureCollection', features=feats), open(os.path.join(out, name), 'w'), ensure_ascii=False)
        print(f'{name}: {len(feats)} objets', flush=True)


if __name__ == '__main__':
    main()
