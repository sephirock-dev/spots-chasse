"""Extrait à distance (HTTP Range) les MNT 5 m Litto3D NHDF des dalles côtières du Nord-Cotentin."""
import sys, json, time, urllib.request, os, concurrent.futures as cf
sys.path.insert(0, '/home/claude/pipeline')
from httpfile import HTTPRangeFile
import py7zr

BASE = "https://services.data.shom.fr/INSPIRE/telechargement/prepackageGroup/L3D_MAR_NHDF_2016_2018_PACK_DL"
OUT = "/home/claude/data/l3d/mnt5"
TILES = ["0355_6965","0360_6965","0350_6970","0345_6970","0340_6970","0340_6965","0345_6965",
         "0365_6965","0370_6965","0375_6965","0380_6965","0380_6970","0385_6965","0390_6965",
         "0390_6960","0390_6955","0385_6955","0345_6960","0345_6955","0345_6950","0385_6950"]
avail = {p["prepackageName"] for p in json.load(open('/home/claude/data/l3d_list.xml'))["prepackageResources"]}

def one(t):
    if t not in avail: return t, 'absent', 0
    done = os.path.join(OUT, t + '.ok')
    if os.path.exists(done): return t, 'deja', 0
    url = f"{BASE}/prepackage/{t}/file/{t}.7z"
    for attempt in range(3):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=60)
            f = HTTPRangeFile(url, int(r.headers['Content-Length']), block=1 << 21)
            z = py7zr.SevenZipFile(f, 'r')
            names = [i.filename for i in z.list() if i.filename.endswith('.asc') and '/MNT5m/' in i.filename]
            z.extract(path=OUT, targets=names)
            open(done, 'w').write('\n'.join(names))
            return t, len(names), f.fetched
        except Exception as e:
            err = repr(e); time.sleep(5)
    return t, 'ERREUR ' + err, 0

os.makedirs(OUT, exist_ok=True)
t0 = time.time()
with cf.ThreadPoolExecutor(4) as ex:
    for t, n, b in ex.map(one, TILES):
        print(f"{t}: {n} fichiers, {b/1e6:.0f} Mo lus, {time.time()-t0:.0f} s", flush=True)
print("FIN", flush=True)
