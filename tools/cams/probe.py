# Probe public camera feeds around Lisbon: page HTML, stream URLs, one frame each. Scratch tool.
import os, re, sys, json, subprocess, requests
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'}
log = open(f'{out}/log.txt', 'w')
def L(*a): print(*a); print(*a, file=log); log.flush()
def get(u, **k):
    try:
        r = requests.get(u, headers={**UA, **k.pop('h', {})}, timeout=25, **k); L('GET', r.status_code, len(r.content), r.headers.get('content-type'), 'ACAO=', r.headers.get('access-control-allow-origin'), u); return r
    except Exception as e: L('ERR', u, e)
def save(name, r):
    if r is not None and r.ok: open(f'{out}/{name}', 'wb').write(r.content)
def frame(name, url, ref=None):
    hdr = f'User-Agent: {UA["User-Agent"]}\r\n' + (f'Referer: {ref}\r\n' if ref else '')
    p = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-headers', hdr, '-i', url, '-frames:v', '1', f'{out}/{name}.jpg'], capture_output=True, text=True, timeout=60)
    L('FRAME', name, p.returncode, p.stderr[-300:])
    p = subprocess.run(['ffprobe', '-v', 'error', '-headers', hdr, '-show_streams', '-of', 'json', url], capture_output=True, text=True, timeout=60)
    try: L('PROBE', name, [(s.get('codec_name'), s.get('width'), s.get('height'), s.get('avg_frame_rate')) for s in json.loads(p.stdout)['streams']])
    except Exception: L('PROBE fail', name)
# 1 webcam pages: grab html + any m3u8/jpg/youtube refs
for line in open('tools/cams/probe.txt'):
    line = line.strip()
    if not line or line.startswith('#'): continue
    name, url = line.split(None, 1)
    r = get(url)
    if r is None or not r.ok: continue
    save(name + '.html', r)
    t = r.text
    refs = set(re.findall(r'''["'(]((?:https?:)?//[^"' )]+?\.(?:m3u8|mp4|jpg|jpeg|png)[^"' )]*)''', t))
    refs |= set(re.findall(r'''source:\s*['"]([^'"]+)['"]''', t))
    yts = set(re.findall(r'(?:youtube(?:-nocookie)?\.com/embed/|youtu\.be/|[?&]v=)([A-Za-z0-9_-]{11})', t))
    L('  refs', name, sorted(refs)[:30]); L('  yt', name, sorted(yts))
    for i, y in enumerate(sorted(yts)[:3]):
        p = subprocess.run(['yt-dlp', '-g', '-f', 'best[height<=1080]/best', f'https://www.youtube.com/watch?v={y}'], capture_output=True, text=True, timeout=90)
        L('  ytdlp', y, p.returncode, p.stdout[:200], p.stderr[-300:])
        if p.returncode == 0: frame(f'{name}-yt{i}', p.stdout.strip().split('\n')[0])
    for i, u in enumerate([x for x in sorted(refs) if 'm3u8' in x][:3]):
        u = 'https:' + u if u.startswith('//') else u
        if not u.startswith('http'): u = 'https://hd-auth.skylinewebcams.com/' + u.replace('livee.', 'live.')
        frame(f'{name}-hls{i}', u, ref=url)
# 2 YouTube live search
for q in ['lisbon live cam', 'lisboa ao vivo webcam', 'praça do comércio live', 'lisbon webcam live tejo']:
    p = subprocess.run(['yt-dlp', '--flat-playlist', '-J', f'ytsearch15:{q}'], capture_output=True, text=True, timeout=120)
    try:
        for e in json.loads(p.stdout).get('entries', []): L('YT', q, '|', e.get('id'), e.get('live_status'), e.get('channel'), '|', e.get('title'))
    except Exception: L('YT fail', q, p.stderr[-300:])
# 3 known stills
for n, u in [('lusoponte-p25n.jpg', 'https://www.lusoponte.pt/assets/cam1_P25_00001.jpg'), ('brisa-305.png', 'https://s3.eu-west-1.amazonaws.com/brisa-vvservices-prod-images/CAM_305.png')]:
    save(n, get(u))
