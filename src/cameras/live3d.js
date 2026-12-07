// Live 3D: a public camera's picture becomes part of the 3D city.
// 1. the newest frame comes through our proxy (/api/cameras?frame=<id>; the operators send no CORS, WebGL needs it);
// 2. a turning (PTZ) camera's preset is recognised from the picture itself (calib.js signatures) — no match, no paint;
// 3. the projector paints the frame onto the buildings and ground the camera really sees (pose solved vs LiDAR);
// 4. the detector (in this browser) finds vehicles and people; they are cut out of the paint and stand in the street
//    as 3D models of their class and colour, heading the way the street runs, moving at a speed the gaps allow.
// Privacy: only class, box and a mean colour are used; no face, plate or identity, nothing is stored.
import * as THREE from 'three';
import { CALIB } from './calib.js';
import { createProjector } from './projector.js';
import { createStandins } from './standins.js';
import { $t } from '../i18n/index.js';

const SW = 32, SH = 18;
// 32×18 high-passed, z-scored grey thumbnail (same as tools/cams/sig.py)
function signature(src, crop) {
  const c = new OffscreenCanvas(SW, SH), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  const W = src.width, H = src.height;
  x.drawImage(src, crop[0] * W, crop[1] * H, (crop[2] - crop[0]) * W, (crop[3] - crop[1]) * H, 0, 0, SW, SH);
  const d = x.getImageData(0, 0, SW, SH).data, g = new Float32Array(SW * SH);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const R = (i, n) => (i < 0 ? -i - 1 : i >= n ? 2 * n - i - 1 : i);   // reflect, edge included (OpenCV BORDER_REFLECT)
  const hp = new Float32Array(g.length);
  let m = 0;
  for (let y = 0; y < SH; y++) for (let xx = 0; xx < SW; xx++) {
    let s = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += g[R(y + j, SH) * SW + R(xx + i, SW)];
    hp[y * SW + xx] = g[y * SW + xx] - s / 25; m += hp[y * SW + xx];
  }
  m /= hp.length; let v = 0; for (const a of hp) v += (a - m) ** 2;
  const sd = Math.sqrt(v / hp.length) + 1e-6;
  for (let i = 0; i < hp.length; i++) hp[i] = (hp[i] - m) / sd;
  return hp;
}
const decode = (b64) => { const s = atob(b64), o = new Float32Array(s.length); for (let i = 0; i < s.length; i++) o[i] = (s.charCodeAt(i) - 128) / 40; return o; };
const corr = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s / a.length; };

export function createLive3D({ renderer, scene, camera, controls, ground, mobile = false, invalidate = () => {} }) {
  const proj = createProjector({ renderer, scene, mobile });
  const stand = createStandins({ scene, ground });
  const tex = new THREE.Texture(); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
  const maskC = document.createElement('canvas'); maskC.width = 256; maskC.height = 144;
  const maskX = maskC.getContext('2d'); maskX.fillStyle = '#fff'; maskX.fillRect(0, 0, 256, 144);
  const maskT = new THREE.CanvasTexture(maskC); maskT.flipY = false;
  proj.setMask(maskT);

  let worker = null, wid = 0;
  const pending = new Map();
  function detect(bitmap, crop) {
    worker ||= new Worker(new URL('./detect.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage ||= ({ data }) => { const r = pending.get(data.id); pending.delete(data.id); r?.(data); };
    worker.onerror ||= (e) => { for (const r of pending.values()) r({ ok: false, error: e.message || 'worker' }); pending.clear(); worker?.terminate(); worker = null; };
    return new Promise((res) => {
      const id = ++wid; pending.set(id, res); worker.postMessage({ id, bitmap, crop }, [bitmap]);
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); res({ ok: false, error: 'timeout' }); } }, 120e3);   // first run downloads the model (~10 MB)
    });
  }

  let saved = null, cam = null, cal = null, timer = 0, lastKey = '', fade = 0, want = 0, fadeT = 0, gen = 0;
  const st = { source: '', state: 'off', preset: null, score: 0, fit: '', at: 0, dets: null, ms: 0, error: '' };
  const presets = (c) => Object.entries(c.presets || { fixed: c }).map(([k, p]) => ({ k, ...p, s: p.sig ? decode(p.sig) : null }));
  let onChange = () => {};

  // a CORVO relay running on this PC (tools/relay) turns live video into ~2 frames/s: used when present, else the proxy
  const RELAY = 'http://127.0.0.1:8787';
  let relay = false, relayCheck = 0, lastDets = [], detBusy = false;
  async function probeRelay(id) {
    relayCheck = Date.now();
    try {
      const r = await fetch(`${RELAY}/status`, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
      const j = await r.json();
      return !!j.cams?.some((c) => c.id === id && c.state === 'ao vivo' && c.age != null && c.age < 10);
    } catch { return false; }
  }

  async function poll() {
    const g = gen, c = cam; if (!c) return;
    try {
      if (!relay && Date.now() - relayCheck > 20e3) relay = await probeRelay(c.id);
      if (g !== gen) return;
      let r;
      if (relay) { try { r = await fetch(`${RELAY}/frame/${encodeURIComponent(c.id)}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) }); } catch { r = null; } if (!r?.ok) { relay = false; relayCheck = Date.now(); } }
      if (!relay) r = await fetch(`/api/cameras?frame=${encodeURIComponent(c.id)}`);
      if (g !== gen) return;
      if (!r.ok) throw new Error(r.status === 404 ? $t('no source') : `proxy ${r.status}`);
      st.source = relay ? 'relay' : 'proxy';
      const key = `${r.headers.get('last-modified')}|${r.headers.get('content-length')}`;
      if (key === lastKey && st.state === 'live') return;
      lastKey = key;
      const age = +(r.headers.get('x-frame-age') || 0);
      const blob = await r.blob();
      const bmp = await createImageBitmap(blob);
      if (g !== gen) { bmp.close(); return; }
      const at = Date.now() - Math.min(age, 10) * 1000;   // motion starts at most 10 s before arrival
      // which way is it looking? a fixed camera has one pose; a PTZ camera must match one of its solved presets
      const list = presets(cal);
      let best = list[0], score = 1;
      if (cal.ptz) {
        const s = signature(bmp, cal.crop); score = -1;
        for (const p of list) { const v = corr(s, p.s); if (v > score) { score = v; best = p; } }
      }
      st.score = score; st.at = at; st.error = '';
      if (score < 0.38) {   // (same preset by day ≈ .95, at night ≈ .5; other presets ≈ .1)
        st.state = 'other-view'; st.preset = null; want = 0; stand.clear(); lastDets = []; bmp.close(); onChange(st); invalidate(); return;
      }
      const was = st.state;
      st.state = 'live'; st.preset = best.label || null; st.fit = best.fit || cal.fit || '';
      proj.setPose({ C: best.C || cal.C, h: best.h, p: best.p, r: best.r, fov: best.fov, aspect: cal.aspect });
      if (tex.image?.close) tex.image.close();
      tex.image = bmp; tex.needsUpdate = true;
      proj.setImage(tex, cal.crop);
      paintMask(bmp);
      if (!proj.active) proj.start();
      want = 1; if (was !== 'live' || !relay) onChange(st); invalidate();
      // vehicles and people: one detection at a time; with the relay the next frame doesn't wait for it
      if (!detBusy) { detBusy = true; detectFrame(blob, at, g).finally(() => { detBusy = false; }); }
    } catch (e) {
      if (g !== gen) return;
      st.error = String(e.message || e); if (st.state !== 'live') st.state = 'error'; onChange(st);
    }
  }
  async function detectFrame(blob, at, g) {
    const t0 = performance.now();
    const [forWorker, forColour] = await Promise.all([createImageBitmap(blob), createImageBitmap(blob)]);
    const res = await detect(forWorker, cal.crop);
    if (g !== gen) { forColour.close(); return; }
    if (!res.ok) { forColour.close(); st.error = $t('detector unavailable'); onChange(st); return; }
    st.ms = res.ms || performance.now() - t0;
    const dets = res.found.filter((d) => (d.y1 - d.y0) * (d.x1 - d.x0) < 0.25);
    colours(forColour, dets); forColour.close();
    lastDets = dets;
    if (tex.image) paintMask(tex.image);
    stand.set(dets, proj, at);
    st.dets = stand.summary(); st.error = ''; onChange(st); invalidate();
  }
  // the paint's cut-out: sky, plus every detected vehicle/person (a little larger than its box)
  function paintMask(bmp) {
    skyMask(bmp, cal.crop); maskX.fillStyle = '#000';
    for (const d of lastDets) {
      const w = d.x1 - d.x0, h = d.y1 - d.y0;
      maskX.fillRect((d.x0 - w * 0.12) * 256, (d.y0 - h * 0.1) * 144, w * 1.24 * 256, h * 1.18 * 144);
    }
    maskT.needsUpdate = true;
  }
  // sky: the photo's sky must not land on 3D trees/roofs that stand taller than the real ones. Per column, from the top of
  // the picture down, pixels that stay close to the column's sky colour (and smooth) are sky: cut from the paint.
  const sc = new OffscreenCanvas(256, 144), sx = sc.getContext('2d', { willReadFrequently: true });
  function skyMask(bmp, crop) {
    sx.drawImage(bmp, 0, 0, 256, 144);
    const d = sx.getImageData(0, 0, 256, 144).data, m = maskX.createImageData(256, 144), o = m.data;
    o.fill(255);
    const y0 = Math.ceil(crop[1] * 144) + 1;
    for (let x = 0; x < 256; x++) {
      let r = 0, g = 0, b = 0;
      for (let y = y0; y < y0 + 3; y++) { const i = (y * 256 + x) * 4; r += d[i] / 3; g += d[i + 1] / 3; b += d[i + 2] / 3; }
      for (let y = y0 - 1; y < 144; y++) {
        const i = (y * 256 + x) * 4, dc = Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b);
        if (dc > 42) break;
        r += (d[i] - r) * 0.2; g += (d[i + 1] - g) * 0.2; b += (d[i + 2] - b) * 0.2;   // the sky darkens/lightens slowly down the frame
        o[i] = o[i + 1] = o[i + 2] = 0;
      }
      for (let y = 0; y < y0; y++) { const i = (y * 256 + x) * 4; o[i] = o[i + 1] = o[i + 2] = 0; }
    }
    maskX.putImageData(m, 0, 0); maskT.needsUpdate = true;
  }
  // the mean colour inside each box's core (the bodywork, not the road around it)
  const cc = new OffscreenCanvas(64, 64), cx = cc.getContext('2d', { willReadFrequently: true });
  function colours(bmp, dets) {
    for (const d of dets) {
      const W = bmp.width, H = bmp.height, w = (d.x1 - d.x0) * W, h = (d.y1 - d.y0) * H;
      if (w < 2 || h < 2) continue;
      cx.drawImage(bmp, d.x0 * W + w * 0.3, d.y0 * H + h * 0.3, w * 0.4, h * 0.35, 0, 0, 8, 8);
      const p = cx.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < 256; i += 4) { r += p[i]; g += p[i + 1]; b += p[i + 2]; }
      d.colour = [r / 64 / 255, g / 64 / 255, b / 64 / 255];
    }
  }

  const api = {
    has: (id) => !!CALIB[id],
    calib: (id) => CALIB[id] || null,
    get status() { return st; },
    get camera() { return cam; },
    set onChange(f) { onChange = f; },
    attach(c, every = 60) {
      api.detach();
      cal = CALIB[c.id]; if (!cal) return false;
      cam = c; gen++; lastKey = ''; st.state = 'loading'; st.preset = null; st.dets = null; st.error = '';
      relayCheck = 0; relay = false; lastDets = [];
      const slow = Math.max(15, Math.min(60, every / 2)) * 1000, g = gen;
      const loop = async () => { await poll(); if (g === gen) timer = setTimeout(loop, relay ? 450 : slow); };
      loop();
      onChange(st);
      return true;
    },
    detach() {
      api.leaveView();
      gen++; clearTimeout(timer); cam = null; cal = null; want = 0; st.state = 'off';
      stand.clear(); invalidate();
    },
    // put the viewer where the camera stands, looking where it looks, with its lens (the map's tilt limit is lifted
    // meanwhile: a street camera looks level); leaveView() gives the map back as it was
    get viewing() { return !!saved; },
    viewFrom() {
      if (!cam || st.state !== 'live') return false;
      const pc = proj.camera, f = new THREE.Vector3(0, 0, -1).applyQuaternion(pc.quaternion);
      saved ||= { fov: camera.fov, maxPolar: controls.maxPolarAngle, pos: camera.position.clone(), target: controls.target.clone() };
      controls.maxPolarAngle = Math.PI * 0.6;
      camera.fov = Math.min(60, pc.fov * 1.2); camera.updateProjectionMatrix();
      camera.position.copy(pc.position);
      controls.target.copy(pc.position).addScaledVector(f, 400);
      camera.lookAt(controls.target); controls.update?.(); invalidate(true);
      return true;
    },
    leaveView() {
      if (!saved) return;
      camera.fov = saved.fov; camera.updateProjectionMatrix(); controls.maxPolarAngle = saved.maxPolar;
      camera.position.copy(saved.pos); controls.target.copy(saved.target); controls.update?.();
      saved = null; invalidate(true);
    },
    // per frame; returns true while something is moving (stand-ins walking/driving, paint fading)
    update(now = performance.now()) {
      let busy = false;
      const dt = Math.min(0.1, (now - (fadeT || now)) / 1000); fadeT = now;
      if (fade !== want) { fade = want > fade ? Math.min(want, fade + dt * 1.5) : Math.max(want, fade - dt * 1.5); busy = true; }
      proj.opacity = fade;
      if (fade <= 0 && !want && proj.active) proj.stop();
      proj.update(now);
      if (stand.update(Date.now())) busy = true;
      return busy;
    },
    dispose() { api.detach(); proj.dispose(); stand.dispose(); worker?.terminate(); tex.dispose(); maskT.dispose(); },
    proj, stand,
  };
  return api;
}
