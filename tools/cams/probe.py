# Probe: detector candidates (Apache-2.0 D-FINE / RT-DETR ONNX on Hugging Face) on real camera frames; Lusoponte TLS chain. Scratch.
import os, sys, time, json, subprocess, requests, numpy as np
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
log = open(f'{out}/log.txt', 'w')
def L(*a): print(*a); print(*a, file=log); log.flush()
# TLS chain of lusoponte
p = subprocess.run('echo | openssl s_client -connect www.lusoponte.pt:443 -servername www.lusoponte.pt -showcerts 2>/dev/null', shell=True, capture_output=True, text=True)
open(f'{out}/lusoponte-chain.txt', 'w').write(p.stdout)
p = subprocess.run('echo | openssl s_client -connect www.lusoponte.pt:443 -servername www.lusoponte.pt 2>/dev/null | openssl x509 -noout -text | grep -A2 "Authority Information"', shell=True, capture_output=True, text=True); L('AIA', p.stdout)
for repo in ['onnx-community/dfine_n_coco-ONNX', 'onnx-community/dfine_s_coco-ONNX', 'onnx-community/rtdetr_r18vd_coco_o365-ONNX', 'onnx-community/rtdetr_v2_r18vd-ONNX']:
    r = requests.get(f'https://huggingface.co/api/models/{repo}', timeout=20)
    L(repo, r.status_code, [s['rfilename'] for s in r.json().get('siblings', [])] if r.ok else r.text[:100])
    h = requests.head(f'https://huggingface.co/{repo}/resolve/main/config.json', headers={'Origin': 'https://corvo-peach.vercel.app'}, timeout=20, allow_redirects=True)
    L('  cors', h.status_code, h.headers.get('access-control-allow-origin'))
frames = {'luso': 'https://imgproxy.windy.com/_/full/plain/current/1537250912/original.jpg', 'castle': 'https://i.ytimg.com/vi/tKIgNtEgLN0/maxresdefault_live.jpg'}
for k, u in frames.items(): open(f'{out}/{k}.jpg', 'wb').write(requests.get(u, timeout=20).content)
import onnxruntime as ort
from PIL import Image
COCO = {0: 'person', 1: 'bicycle', 2: 'car', 3: 'motorcycle', 5: 'bus', 6: 'train', 7: 'truck', 8: 'boat'}
for repo, fn in [('onnx-community/dfine_n_coco-ONNX', 'onnx/model.onnx'), ('onnx-community/dfine_s_coco-ONNX', 'onnx/model.onnx'), ('onnx-community/dfine_n_coco-ONNX', 'onnx/model_fp16.onnx'), ('onnx-community/dfine_n_coco-ONNX', 'onnx/model_quantized.onnx')]:
    try:
        path = f'/tmp/{repo.replace("/", "_")}_{os.path.basename(fn)}'
        b = requests.get(f'https://huggingface.co/{repo}/resolve/main/{fn}', timeout=120).content; open(path, 'wb').write(b)
        cfg = requests.get(f'https://huggingface.co/{repo}/resolve/main/preprocessor_config.json', timeout=20).text
        L('MODEL', repo, fn, len(b) / 1e6, 'MB', cfg.replace('\n', ' ')[:300])
        s = ort.InferenceSession(path)
        L('  inputs', [(i.name, i.shape, i.type) for i in s.get_inputs()], 'outputs', [(o.name, o.shape) for o in s.get_outputs()])
        for k in frames:
            im = Image.open(f'{out}/{k}.jpg').convert('RGB'); W, H = im.size
            x = np.asarray(im.resize((640, 640), Image.BILINEAR), np.float32).transpose(2, 0, 1)[None] / 255.
            if 'fp16' in fn: x = x.astype(np.float16)
            t = time.time(); o = s.run(None, {s.get_inputs()[0].name: x}); dt = time.time() - t
            logits, boxes = o[0][0].astype(np.float32), o[1][0].astype(np.float32)
            pr = 1 / (1 + np.exp(-logits)); sc = pr.max(1); lb = pr.argmax(1)
            keep = sc > 0.4
            dets = [(COCO.get(int(l), int(l)), round(float(c), 2), [round(float(v), 3) for v in bb]) for l, c, bb in zip(lb[keep], sc[keep], boxes[keep])]
            L('  ', k, f'{dt*1000:.0f} ms', len(dets), dets[:40])
    except Exception as e: L('ERR', repo, fn, e)
