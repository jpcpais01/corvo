# Probe: live streams of Lisbon webcam channels + how often their YouTube live thumbnails refresh. Scratch tool.
import os, re, sys, time, json, hashlib, requests
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'Accept-Language': 'en'}
log = open(f'{out}/log.txt', 'w')
def L(*a): print(*a); print(*a, file=log); log.flush()
ids = {}
for ch in ['@IloveLx', '@portodelisboa3164', '@AVIACAOTV', '@Playocean']:
    for tab in ['streams', 'live']:
        try:
            t = requests.get(f'https://www.youtube.com/{ch}/{tab}', headers=UA, timeout=25).text
            m = re.search(r'var ytInitialData = (\{.*?\});</script>', t)
            vids = re.findall(r'"videoId":"([A-Za-z0-9_-]{11})"', t)
            for v in dict.fromkeys(vids):
                tt = re.search(r'"videoId":"%s".{0,1500}?"title":\{"runs":\[\{"text":"([^"]+)"' % v, t)
                live = ('"videoId":"%s"' % v) in t and 'LIVE' in t
                ids.setdefault(v, (ch, tt.group(1) if tt else '?'))
            L(ch, tab, len(set(vids)))
        except Exception as e: L('ERR', ch, e)
for v, (ch, tt) in ids.items(): L('VID', v, ch, tt)
# cadence: poll each candidate's live thumbnail every 45 s for ~9 min
cand = list(ids)[:40]
seen = {}
for k in range(13):
    for v in cand:
        try:
            r = requests.get(f'https://i.ytimg.com/vi/{v}/maxresdefault_live.jpg', headers=UA, timeout=15)
            if not r.ok: continue
            h = hashlib.md5(r.content).hexdigest()[:8]
            if seen.get(v) != h:
                seen[v] = h; L('THUMB', k, time.strftime('%H:%M:%S'), v, len(r.content), h)
                open(f'{out}/{v}_{k:02d}.jpg', 'wb').write(r.content)
        except Exception as e: pass
    time.sleep(45)
