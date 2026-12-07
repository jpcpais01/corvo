// ?perfkit: measuring tools for engine work, on window.P (loaded only with the flag). GPU numbers come from
// EXT_disjoint_timer_query_webgl2 and are read back synchronously-ish, so they stay valid in a hidden or throttled tab.
//   await P.pump(ms)            drive the app's frames (rAF is captured; works when the tab is in the background)
//   await P.run(n)              per frame: whole-loop CPU, renderer.render CPU, GPU ms, draws, tris, heap
//   await P.pair(setA, setB, n) interleaved A/B GPU frame times (median of paired differences: robust to clock drift)
//   await P.abl([kinds], n)     GPU cost of each kind of mesh (on/off pairs)
//   await P.floor(n)            whole scene with a one-line shader: the raster floor no shading scheme can beat
//   P.patch(mats, key, fn)      recompile materials with an extra shader transform (fn null: back to the original)
//   P.shot(), P.diff(a, b)      same-view pixels and their difference
import * as THREE from 'three';

export function kit({ renderer, scene, camera }) {
  const mc = new MessageChannel(); let res = []; mc.port1.onmessage = () => { const f = res; res = []; f.forEach((x) => x()); };
  const yieldNow = () => new Promise((r) => { res.push(r); mc.port2.postMessage(0); });
  const sleep = async (ms) => { const t = performance.now(); while (performance.now() - t < ms) await yieldNow(); };
  let q = []; const R0 = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => { q.push(f); return q.length; };
  if (window.__rafQ) { q.push(...window.__rafQ); window.__rafQ.length = 0; }   // (the app's loop, already waiting on a frame)
  const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const r0 = renderer.render.bind(renderer); let rT = 0;
  renderer.render = (s, c) => { const t = performance.now(); r0(s, c); rT += performance.now() - t; };
  const px = new Uint8Array(4); let T = performance.now();
  const step = () => { const fs = q; q = []; T = Math.max(T + 16.7, performance.now()); for (const f of fs) { try { f(T); } catch (e) { console.error(e); } } };
  const rdq = async (qs) => { gl.flush(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const out = []; for (const qq of qs) { let k = 0; while (!gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE) && k++ < 500) await sleep(2); out.push(gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE) ? gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6 : NaN); gl.deleteQuery(qq); } return out; };
  const med = (a) => { a = a.filter((x) => !isNaN(x)).sort((x, y) => x - y); return +(a[a.length >> 1] ?? -1).toFixed(2); };
  const timed = async (fn) => { const qq = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, qq); fn(); gl.endQuery(ext.TIME_ELAPSED_EXT); return (await rdq([qq]))[0]; };
  const one = () => timed(() => r0(scene, camera));
  async function run(n = 20) {
    const tot = [], ren = [], gpu = [];
    for (let i = 0; i < n; i++) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); await yieldNow(); rT = 0; let a = 0, b = 0; gpu.push(await timed(() => { a = performance.now(); step(); b = performance.now(); })); tot.push(b - a); ren.push(rT); }
    return { loopCpu: med(tot), renderCpu: med(ren), gpu: med(gpu), draws: renderer.info.render.calls, tris: renderer.info.render.triangles, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null, tiles: window.__tileStats?.() };
  }
  async function pump(ms) { const t = performance.now(); while (performance.now() - t < ms) { step(); await sleep(8); } return window.__tileStats?.(); }
  async function pair(setA, setB, n = 16) {
    const d = [], A = [], B = [];
    try { for (let i = 0; i < n; i++) { setA(); await one(); const a = await one(); setB(); await one(); const b = await one(); d.push(a - b); A.push(a); B.push(b); } } finally { setA(); }
    return { A: med(A), B: med(B), dMed: med(d) };
  }
  const shot = () => { r0(scene, camera); const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
  const diff = (a, b) => { let n = 0, mx = 0, big = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); if (d > 0) n++; if (d > mx) mx = d; if (d > 4) big++; } return { px: a.length / 4, changed: n, over4: big, max: mx }; };
  const KINDS = [['buildings', /^(buildings|b_|bld)/], ['detail', /^(detail|d_)/], ['terrain', /^terrain/], ['far-ground', /^ft_/], ['far-blocks', /^fb_/]];
  const cat = (o) => { const n = o.name || ''; for (const [k, re] of KINDS) if (re.test(n)) return k; const kk = o.material?.customProgramCacheKey?.() || ''; if (/water|ocean/.test(kk)) return 'water'; if (/leafy|tree/.test(kk)) return 'trees'; if (/car|boat/.test(kk)) return 'cars/boats'; return 'other'; };
  const groups = () => { const g = {}; scene.traverse((o) => { if (o.isMesh || o.isPoints) (g[cat(o)] = g[cat(o)] || []).push(o); }); return g; };
  async function abl(names, n = 8) { const G = groups(), out = {}; for (const nm of names) { const objs = (G[nm] || []).filter((o) => o.visible); out[nm] = (await pair(() => objs.forEach((o) => { o.visible = true; }), () => objs.forEach((o) => { o.visible = false; }), n)).dMed; } out.frame = await one(); return out; }
  async function floor(n = 10) {
    const FLAT = new THREE.MeshBasicMaterial({ color: 0x8899aa }), base = THREE.Object3D.prototype.onBeforeRender, objs = [];
    scene.traverse((o) => { if (o.isMesh && o.visible && o.onBeforeRender === base && !Array.isArray(o.material) && !o.material.isShaderMaterial) objs.push([o, o.material]); });
    return pair(() => objs.forEach(([o, m]) => { o.material = m; }), () => objs.forEach(([o]) => { o.material = FLAT; }), n);
  }
  const patch = (mats, key, fn) => { for (const m of mats) { if (!m.__ob) { m.__ob = m.onBeforeCompile; m.__key = m.customProgramCacheKey; } const ob = m.__ob; m.onBeforeCompile = fn ? (s, r) => { ob(s, r); fn(s); } : ob; m.customProgramCacheKey = fn ? function () { return m.__key.call(this) + '|' + key; } : m.__key;   // (keeps the material's own key: cvClass and others read it) m.needsUpdate = true; } };
  function restore() { window.requestAnimationFrame = R0; const fs = q; q = []; for (const f of fs) R0(f); renderer.render = r0; }
  return { run, pump, one, pair, shot, diff, groups, abl, floor, patch, restore, med, sleep, gl, ext, THREE };
}
