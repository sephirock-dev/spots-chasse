import json, urllib.request, time, os, datetime as dt
OUT='/home/claude/data/refmar'
def fetch(sid, y, m):
    fn=f"{OUT}/{sid}_{y}{m:02d}.json"
    if os.path.exists(fn): return
    a=dt.datetime(y,m,1); b=(a+dt.timedelta(days=32)).replace(day=1)
    url=(f"https://services.data.shom.fr/maregraphie/observation/json/{sid}?sources=4"
         f"&dtStart={a:%Y-%m-%dT%H:%M:%SZ}&dtEnd={b:%Y-%m-%dT%H:%M:%SZ}&interval=60")
    for k in range(3):
        try:
            d=urllib.request.urlopen(url,timeout=90).read()
            open(fn,'wb').write(d); return
        except Exception as e: time.sleep(3)
for sid in (13,628,3):
    for y in (2023,2024,2025):
        for m in range(1,13):
            fetch(sid,y,m)
    print(sid,'ok',flush=True)
