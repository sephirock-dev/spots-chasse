"""Extrait à distance (HTTP Range) les MNT 5 m Litto3D NHDF des dalles côtières du Nord-Cotentin."""
import sys, json, time, urllib.request, os, concurrent.futures as cf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from httpfile import HTTPRangeFile
import py7zr

BASE = "https://services.data.shom.fr/INSPIRE/telechargement/prepackageGroup/L3D_MAR_NHDF_2016_2018_PACK_DL"
OUT = "/home/claude/data/l3d/mnt5"
TILES = ["0355_6965","0360_6965","0350_6970","0345_6970","0340_6970","0340_6965","0345_6965",
         "0365_6965","0370_6965","0375_6965","0380_6965","0380_6970","0385_6965","0390_6965",
         "0390_6960","0390_6955","0385_6955","0345_6960","0345_6955","0345_6950","0385_6950"]
# Extension (déc. 2026) : côte ouest jusqu'à Saint-Germain-sur-Ay, côte est jusqu'à la baie des Veys
EXT = ["0345_6945","0350_6945","0345_6940","0350_6940","0345_6935","0350_6935","0345_6930","0350_6930","0355_6930",
       "0360_6930","0345_6925","0350_6925","0355_6925","0360_6925","0345_6920","0350_6920","0355_6920","0360_6920",
       "0350_6915","0355_6915","0360_6915","0365_6915","0355_6910","0360_6910","0365_6910",
       "0385_6945","0390_6945","0395_6945","0400_6945","0390_6940","0395_6940","0400_6940","0390_6935","0395_6935",
       "0400_6935","0395_6930","0400_6930","0390_6925","0395_6925","0400_6925","0390_6920","0395_6920",
       "0395_6950","0395_6955","0395_6960","0390_6950"]
if sys.argv[1:] == ['ext']:
    TILES = EXT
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
