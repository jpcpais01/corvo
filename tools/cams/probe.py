# Probe public camera stills around Lisbon: headers (freshness, CORS) + one image each. Scratch tool.
import os, sys, json, requests, urllib3, time
urllib3.disable_warnings()
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'}
log = open(f'{out}/log.txt', 'w')
def L(*a): print(*a); print(*a, file=log); log.flush()
for line in open('tools/cams/probe.txt'):
    line = line.strip()
    if not line or line.startswith('#'): continue
    name, url = line.split(None, 1)
    for k in range(2 if 'ytimg' in url or 'live' in name else 1):
        try:
            r = requests.get(url, headers=UA, timeout=25, verify='lusoponte' not in url)
            h = r.headers
            L(name, k, r.status_code, len(r.content), h.get('content-type'), '| LM', h.get('last-modified'), '| CC', h.get('cache-control'), '| age', h.get('age'), '| ACAO', h.get('access-control-allow-origin'), '| ETag', h.get('etag'))
            if r.ok and k == 0: open(f'{out}/{name}' + ('.json' if 'json' in (h.get('content-type') or '') else '.jpg'), 'wb').write(r.content)
        except Exception as e: L('ERR', name, e)
