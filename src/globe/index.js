// CORVO · Globo: the whole Earth around the city, and one continuous zoom between them.
//
// The globe has its own scene and camera (src/globe/earth.js, intel.js) in Lisbon's local frame, so near Lisbon the two
// worlds share coordinates. One "pose" describes the view in both: the point looked at (lat, lon), the range to it, the
// heading and the tilt. A flight animates the pose; below ~45 km the pose drives the city camera, above ~85 km the globe's,
// and in between both are drawn and the globe fades in over the city (one extra render target, only for those frames).
//  · out (button, key G, or zooming out past the city's 100 km): range grows evenly in log scale (the "powers of ten" feel:
//    every second covers the same factor), the tilt straightens and north turns up on the way; the globe tiles for the
//    hand-over view are preloaded while the camera is still over the city, and the climb waits for them if it must (the
//    picture never changes under the fade);
//  · in (click Lisboa, the panel's button, or zooming into Lisbon on the globe): a great-circle glide, an arc in log range,
//    and the descent ends on the exact view the city was left at.
// While the globe owns the screen the city loop does nothing (zero cost); input goes to a transparent layer over the canvas,
// so the city's pickers never see a globe click. The globe redraws on demand (motion, tiles, data), at a slow tick otherwise.
import * as THREE from 'three';
import './globe.css';
import { createEarth, createSky, createStars, makeFrame, EARTH_ATTRIB } from './earth.js';
import { createIntel } from './intel.js';

const LOG = Math.log, H0 = 45000, H1 = 85000;   // the crossfade window (camera range, m)
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const D2R = Math.PI / 180;

export function initGlobe({ renderer, camera, controls, canvas, origin, sunDir, mobile, invalidate, registerAction, setDriving }) {
  const frame = makeFrame(origin.lat, origin.lon);
  // the city's own lat/lon ↔ metres (same constants as the pipeline and src/country.js)
  const p0 = origin.lat * D2R;
  const mLat = 111132.92 - 559.82 * Math.cos(2 * p0) + 1.175 * Math.cos(4 * p0), mLon = 111412.84 * Math.cos(p0) - 93.5 * Math.cos(3 * p0);

  const scene = new THREE.Scene(); scene.name = 'globe';
  const gcam = new THREE.PerspectiveCamera(camera.fov, camera.aspect, 1000, 1e8);
  const dirty = { n: 2 };
  const touch = () => { dirty.n = Math.max(dirty.n, 2); };
  const earth = createEarth({ frame, mobile, invalidate: touch });
  const sky = createSky({ frame, earthUniforms: earth.uniforms });
  const stars = createStars(mobile ? 2600 : 4200);
  scene.add(stars, earth.group, sky);

  // ─── DOM: input layer + HUD ───
  const root = document.documentElement;
  const layer = document.createElement('div'); layer.className = 'gx-input'; layer.hidden = true;
  const hud = document.createElement('div'); hud.className = 'gx-hud'; hud.hidden = true;
  document.body.append(layer, hud);
  const intel = createIntel({ frame, gcam, scene, hud, mobile, invalidate: touch, uniforms: earth.uniforms, enterCity: () => { if (calm()) toCity(); }, flyTo: (lat, lon, range) => flyTo(lat, lon, range), attrib: EARTH_ATTRIB });

  // ─── poses ───
  const pose = { lat: origin.lat, lon: origin.lon, range: 20e6, head: 0, tilt: 0, h: 0 };
  let saved = null;   // the city view we left (we come back to it)
  const _t = new THREE.Vector3(), _v = new THREE.Vector3(), _u = new THREE.Vector3();
  function cityPose() {
    const t = controls.target, c = camera.position, d = _v.subVectors(c, t), range = d.length(); d.divideScalar(range);
    return { lat: origin.lat + -t.z / mLat, lon: origin.lon + t.x / mLon, h: t.y, range, tilt: Math.acos(THREE.MathUtils.clamp(d.y, -1, 1)), head: Math.atan2(-d.x, d.z) };
  }
  function applyCity(p) {
    const tx = (p.lon - origin.lon) * mLon, tz = -(p.lat - origin.lat) * mLat, st = Math.sin(p.tilt);
    controls.target.set(tx, p.h, tz);
    camera.position.set(tx - st * Math.sin(p.head) * p.range, p.h + Math.cos(p.tilt) * p.range, tz + st * Math.cos(p.head) * p.range);
    camera.lookAt(controls.target);
  }
  function applyGlobe(p) {
    const { e, n, u } = frame.enu(p.lat, p.lon);
    frame.pos(p.lat, p.lon, p.h || 0, _t);
    const ch = Math.cos(p.head), sh = Math.sin(p.head), ct = Math.cos(p.tilt), st = Math.sin(p.tilt);
    const fwd = _u.copy(n).multiplyScalar(ch).addScaledVector(e, sh);   // the heading, on the ground
    gcam.position.copy(_t).addScaledVector(u, ct * p.range).addScaledVector(fwd, -st * p.range);
    gcam.up.copy(fwd).multiplyScalar(ct).addScaledVector(u, st);
    gcam.lookAt(_t);
    // from orbit the globe centres in the free part of the screen (right of the panel; above the sheet on phones)
    const k = sstep(LOG(H1), LOG(H1 * 30), LOG(p.range)), fa = freeArea();
    if (k > 0) gcam.setViewOffset(innerWidth, innerHeight, -fa.dx * k, -fa.dy * k, innerWidth, innerHeight); else if (gcam.view?.enabled) gcam.clearViewOffset();
    // depth: from a fraction of the range to past the horizon
    const alt = gcam.position.distanceTo(frame.center) - frame.R;
    const near = Math.max(200, Math.min(alt, p.range) * 0.25), far = Math.sqrt(Math.max(0, (frame.R + alt) ** 2 - frame.R ** 2)) + 2.6e6 + p.range;
    gcam.near = near; gcam.far = far; gcam.aspect = camera.aspect; gcam.fov = camera.fov; gcam.updateProjectionMatrix();
    gcam.updateMatrixWorld();
  }
  const phone = () => innerWidth <= 640;
  function freeArea() {   // the free part of the screen's centre, relative to the screen's centre (CSS px), and its size
    if (phone()) return { dx: 0, dy: -60, w: innerWidth, h: innerHeight - 46 - 40 - 120 };
    const left = 64 + Math.min(372, innerWidth * 0.4);
    return { dx: left / 2, dy: 0, w: innerWidth - left, h: innerHeight - 46 - 40 };
  }
  // the range that frames the whole disc (with a margin) in the free part of the screen
  function fitRange() {
    const fa = freeArea(), vf = (camera.fov * D2R) / 2, t = Math.tan(vf) / (innerHeight / 2);
    const f = Math.min(Math.atan(t * fa.h / 2), Math.atan(t * fa.w / 2)) * 0.86;
    return frame.R / Math.sin(f) - frame.R;
  }
  const focal = () => (renderer.domElement.height) / (2 * Math.tan((camera.fov * D2R) / 2));

  // ─── state ───
  let mode = 'city', fl = null, mix = 0;
  const handCam = new THREE.PerspectiveCamera();
  function toGlobe() {
    if (mode !== 'city') return;
    const from = cityPose(); saved = from;
    const to = { lat: from.lat, lon: from.lon, h: 0, range: fitRange(), head: 0, tilt: 0 };
    fl = { kind: 'out', from, to, u: 0, dur: 3.6, wait: 0 };
    mode = 'out'; begin();
    act?.setActive(true);
  }
  function toCity(dest) {
    if (mode === 'city' || mode === 'in') return;
    const to = dest || saved || { lat: origin.lat, lon: origin.lon, h: 30, range: 9000, head: 0, tilt: 0.9 };
    const from = { ...pose };
    const arc = arcBetween(from, to);
    fl = { kind: 'in', from, to, u: 0, dur: THREE.MathUtils.clamp(2.6 + arc / 6e6, 2.6, 4.2), arc };
    mode = 'in'; intel.select(null);
  }
  function flyTo(lat, lon, range) {   // within the globe
    if (mode !== 'globe') return;
    const to = { lat, lon, h: 0, range: range ?? Math.min(pose.range, 2.5e6), head: 0, tilt: 0 };
    fl = { kind: 'glide', from: { ...pose }, to, u: 0, dur: THREE.MathUtils.clamp(1.4 + arcBetween(pose, to) / 8e6, 1.4, 3), arc: arcBetween(pose, to) };
  }
  const arcBetween = (a, b) => {
    const pa = a.lat * D2R, pb = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
    return frame.R * Math.acos(THREE.MathUtils.clamp(Math.sin(pa) * Math.sin(pb) + Math.cos(pa) * Math.cos(pb) * Math.cos(dl), -1, 1));
  };
  // spherical interpolation of the looked-at point
  function slerpLL(a, b, s, out) {
    const va = new THREE.Vector3().setFromSphericalCoords(1, (90 - a.lat) * D2R, a.lon * D2R), vb = new THREE.Vector3().setFromSphericalCoords(1, (90 - b.lat) * D2R, b.lon * D2R);
    const w = Math.acos(THREE.MathUtils.clamp(va.dot(vb), -1, 1));
    const v = w < 1e-6 ? va : va.multiplyScalar(Math.sin((1 - s) * w) / Math.sin(w)).add(vb.multiplyScalar(Math.sin(s * w) / Math.sin(w)));
    const sp = new THREE.Spherical().setFromVector3(v);
    out.lat = 90 - sp.phi / D2R; out.lon = sp.theta / D2R; return out;
  }
  function begin() {   // the globe takes the input as soon as a flight starts (the city stops reacting)
    layer.hidden = false; controls.enabled = false;
  }
  function settle(m) {
    mode = m; fl = null; settledAt = performance.now(); zoomedIn = false; zoomTo = null; vel = { lat: 0, lon: 0 };
    const g = m === 'globe';
    root.classList.toggle('cx-globe', g); hud.hidden = !g; layer.hidden = !g;
    controls.enabled = !g;
    if (!g) {   // hand the camera back to the city's controls with nothing left over from before the flight
      for (const k of ['_sphericalDelta', 'sphericalDelta']) controls[k]?.set?.(0, 0, 0);
      for (const k of ['_panOffset', 'panOffset']) controls[k]?.set?.(0, 0, 0);
      if ('_scale' in controls) controls._scale = 1;
      act?.setActive(false); invalidate();
    }
    intel.setActive(g); touch();
  }

  // a flight's pose at u (0…1)
  function flightPose(f, u, out) {
    const s = ease(u), a = f.from, b = f.to;
    if (f.kind === 'out') {
      const la = LOG(a.range), lb = LOG(b.range), lr = la + (lb - la) * s, q = (lr - la) / (lb - la);
      out.lat = a.lat; out.lon = a.lon; out.range = Math.exp(lr);
      out.tilt = a.tilt * (1 - sstep(0, 0.42, q));
      out.head = a.head + wrap(0 - a.head) * sstep(0.08, 0.7, q);
      out.h = a.h * (1 - sstep(0, 0.3, q));
    } else {
      // in / glide: the point glides (mostly early), the range follows an arc in log space over the distance travelled
      slerpLL(a, b, f.kind === 'in' ? sstep(0, 0.72, u) : s, out);
      // (a far trip lifts the camera so the glide reads as a flight over the globe, not a slide across it)
      const la = LOG(a.range), lb = LOG(b.range), bump = Math.max(0, LOG(Math.max(1, f.arc) * 1.25) - Math.max(la, lb));
      const k = f.kind === 'in' ? sstep(0, 1, Math.pow(u, 0.85)) : s;
      out.range = Math.exp(la + (lb - la) * k + bump * 4 * k * (1 - k));
      const tw = f.kind === 'in' ? sstep(0.7, 1, u) : s;
      out.tilt = a.tilt + (b.tilt - a.tilt) * tw;
      out.head = a.head + wrap(b.head - a.head) * (f.kind === 'in' ? sstep(0.5, 1, u) : s);
      out.h = (a.h || 0) + ((b.h || 0) - (a.h || 0)) * sstep(0.6, 1, u);
    }
    return out;
  }

  // ─── input (globe) ───
  let zoomedIn = false;
  const ptrs = new Map(); let drag = null, vel = { lat: 0, lon: 0 }, zoomTo = null, downAt = null;
  const kpx = () => (pose.range / focal()) / frame.R / D2R * renderer.getPixelRatio();   // degrees of arc per CSS pixel at the target
  layer.addEventListener('pointerdown', (e) => {
    layer.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fl && fl.kind === 'glide') fl = null;
    if (mode !== 'globe') return;
    vel = { lat: 0, lon: 0 };
    downAt = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button };
    drag = { rot: e.button === 2 || e.ctrlKey || e.shiftKey, x: e.clientX, y: e.clientY, t: performance.now() };
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 }; downAt = null; }
  });
  layer.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) { intel.hover(e.clientX, e.clientY); return; }
    p.x = e.clientX; p.y = e.clientY;
    if (mode !== 'globe' || !drag) return;
    if (drag.pinch != null && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), ang = Math.atan2(b.y - a.y, b.x - a.x), my = (a.y + b.y) / 2;
      if (calm()) { setRange(pose.range * (drag.pinch / Math.max(1, d))); zoomedIn = d > drag.pinch; }
      pose.head = wrap(pose.head - (ang - drag.ang));
      pose.tilt = clampTilt(pose.tilt - (my - drag.my) * 0.005);
      drag.pinch = d; drag.ang = ang; drag.my = my; touch(); return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), dt = Math.max(1, now - drag.t) / 1000;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    if (drag.rot) { pose.head = wrap(pose.head - dx * 0.005); pose.tilt = clampTilt(pose.tilt - dy * 0.005); touch(); return; }
    const k = kpx() * 0.92, ch = Math.cos(pose.head), sh = Math.sin(pose.head);
    const dE = (-dx * ch + dy * sh) * k, dN = (dx * sh + dy * ch) * k;
    const dlat = dN, dlon = dE / Math.max(0.05, Math.cos(pose.lat * D2R));
    move(dlat, dlon);
    vel = { lat: dlat / dt, lon: dlon / dt };
  });
  const up = (e) => {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6 && performance.now() - downAt.t < 450 && downAt.b === 0) intel.click(e.clientX, e.clientY);
      if (drag && performance.now() - (drag.t || 0) > 80) vel = { lat: 0, lon: 0 };
      drag = null; downAt = null;
    } else if (ptrs.size === 1) { const [p] = [...ptrs.values()]; drag = { x: p.x, y: p.y, t: performance.now() }; }
  };
  layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', up);
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  layer.addEventListener('dblclick', (e) => { if (mode === 'globe') { const ll = intel.groundAt(e.clientX, e.clientY); if (ll) flyTo(ll.lat, ll.lon, Math.max(70000, pose.range * 0.35)); } });
  layer.addEventListener('wheel', (e) => {
    e.preventDefault(); if (mode !== 'globe') return;
    if (fl?.kind === 'glide') fl = null;
    const k = Math.exp(THREE.MathUtils.clamp(e.deltaY * (e.deltaMode === 1 ? 33 : 1), -240, 240) * 0.0016);
    if (!calm()) return;   // (wheel ticks still arriving from the zoom-out)
    zoomTo = Math.max(MINR, Math.min(MAXR, (zoomTo ?? pose.range) * k)); zoomedIn = k < 1;
  }, { passive: false });
  const MINR = 60000, MAXR = 4.5e7;
  const setRange = (r) => { pose.range = Math.max(MINR, Math.min(MAXR, r)); zoomTo = null; };
  const clampTilt = (t) => Math.max(0, Math.min(t, 1.05 * (1 - sstep(4e5, 3.5e6, pose.range))));
  const move = (dlat, dlon) => { pose.lat = THREE.MathUtils.clamp(pose.lat + dlat, -85, 85); pose.lon = ((pose.lon + dlon + 540) % 360) - 180; touch(); };
  // the city side: zooming out against the 100 km limit carries on into the globe
  let pushOut = [];
  canvas.addEventListener('wheel', (e) => {
    if (mode !== 'city' || e.deltaY <= 0 || drivingNow()) return;
    if (camera.position.distanceTo(controls.target) < controls.maxDistance * 0.97) { pushOut = []; return; }
    const now = performance.now(); pushOut = pushOut.filter((t) => now - t < 700); pushOut.push(now);
    if (pushOut.length >= 4) { pushOut = []; toGlobe(); }
  }, { passive: true });
  const drivingNow = () => document.body.classList.contains('driving');
  addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.key === 'g' || e.key === 'G') && !e.repeat) { toggle(); return; }
    if (mode === 'globe' && e.key === 'Escape' && !e.repeat) { if (intel.selected) intel.select(null); else if (calm()) toCity(); }
    if (mode === 'globe' && (e.key === 'n' || e.key === 'N')) { pose.head = 0; pose.tilt = 0; touch(); }
  });

  // ─── explicit actions only ───
  // The way back is never implied: a toggle mid-flight (a double click on the button, a held key) is ignored, and nothing
  // returns to the city in the first moments after the globe settles (a click or wheel tick left over from the climb).
  let settledAt = 0;
  const calm = () => mode === 'globe' && performance.now() - settledAt > 900;
  function toggle() { if (mode === 'city') toGlobe(); else if (calm()) toCity(); }
  // ─── the rail button ───
  const act = registerAction?.({ id: 'globo', label: 'Globo', key: 'G', icon: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2M12 3.4c2.6 2.4 3.9 5.3 3.9 8.6s-1.3 6.2-3.9 8.6M12 3.4C9.4 5.8 8.1 8.7 8.1 12s1.3 6.2 3.9 8.6"/>', run: () => toggle() });
  hud.addEventListener('click', (e) => { if (e.target.closest('[data-gx="city"]') && calm()) toCity(); if (e.target.closest('[data-gx="north"]')) { pose.head = 0; pose.tilt = 0; touch(); } });

  // ─── the crossfade: the globe into a target, laid over the city ───
  let rt = null;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { tMap: { value: null }, uA: { value: 0 } }, depthTest: false, depthWrite: false, transparent: true,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform sampler2D tMap; uniform float uA; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tMap, vUv).rgb, uA); }',
  }));
  quad.frustumCulled = false; const qScene = new THREE.Scene(); qScene.add(quad); const qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function drawGlobe(target) {
    earth.uniforms.uSun.value.copy(sunDir);
    const alt = pose.range;
    earth.uniforms.uGrade.value = 1 - sstep(1.5e5, 2.5e6, alt);   // graded like the city's ground near it, plain from orbit
    earth.uniforms.uExposure.value = 0.34 + 0.06 * sstep(1e6, 1.5e7, alt);
    // Black Marble is ~600 m a pixel: from close up its glow would smear over the city's own lamps, so it gives way below ~400 km
    // and from orbit a pixel averages a city with the dark around it (mip-mapping): the lights are lifted so the night side
    // still reads as it does in a long-exposure photograph of the Earth at night
    earth.uniforms.uLightK.value = (intel.layers.lights.on ? 1 : 0) * (0.25 + 0.75 * sstep(6e4, 4e5, alt)) * (1 + 3 * sstep(1.5e6, 1.8e7, alt));
    stars.material.uniforms.uPx.value = renderer.getPixelRatio(); stars.material.uniforms.uFade.value = sstep(2e5, 2e6, alt);
    intel.beforeRender(alt);
    const ac = renderer.autoClear, cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0x020304, 1); renderer.autoClear = true;
    renderer.setRenderTarget(target); renderer.render(scene, gcam); renderer.setRenderTarget(null);
    renderer.setClearColor(cc, ca); renderer.autoClear = ac;
  }

  // ─── per frame (from the city loop, before anything else) ───
  let last = 0;
  const lastSun = new THREE.Vector3();
  const stepPose = {};
  function tick(dt) {
    if (mode === 'city') return 'city';
    if (fl) {
      // the climb out holds just before the fade until the hand-over view's tiles are in (at most ~2.5 s)
      if (fl.kind === 'out') {
        const nu = fl.u + dt / fl.dur, r = flightPose(fl, nu, stepPose).range;
        let ready = true;
        if (!fl.ready) {
          applyGlobe({ ...fl.to, range: H0 * 1.15, lat: fl.from.lat, lon: fl.from.lon, head: 0, tilt: 0, h: 0 }); handCam.copy(gcam);
          ready = fl.ready = earth.update(handCam, focal(), false) && earth.settled();
        }
        if (!ready && r > H0 * 0.9 && fl.wait < 2.5) fl.wait += dt; else fl.u = nu;
      } else fl.u += dt / fl.dur;
      const u = Math.min(1, fl.u);
      flightPose(fl, u, pose);
      if (u >= 1) { api.lastFlight = { kind: fl.kind, wait: +(fl.wait || 0).toFixed(2) }; settle(fl.kind === 'in' ? 'city' : 'globe'); }
      else if (fl.kind === 'glide') { /* stays in the globe */ }
      if (mode === 'city') { applyCity(pose); mix = 0; return 'city'; }
    } else if (mode === 'globe') {
      // inertia, smooth zoom
      if (!drag && (Math.abs(vel.lat) + Math.abs(vel.lon) > 1e-3)) { move(vel.lat * dt, vel.lon * dt); const k = Math.exp(-dt * 4.5); vel.lat *= k; vel.lon *= k; }
      if (zoomTo != null) { const l = LOG(pose.range), lt = LOG(zoomTo), nl = l + (lt - l) * Math.min(1, dt * 9); pose.range = Math.exp(nl); pose.tilt = clampTilt(pose.tilt); touch(); if (Math.abs(lt - nl) < 1e-3) { pose.range = zoomTo; zoomTo = null; } }
      // zoomed into Lisbon: carry on down into the city
      if (zoomedIn && calm() && pose.range < 100000 && arcBetween(pose, origin) < 160000) toCity(saved ? { ...saved } : undefined);
    }
    mix = sstep(LOG(H0), LOG(H1), LOG(pose.range));
    if (fl) touch();
    if (!lastSun.equals(sunDir)) { lastSun.copy(sunDir); touch(); }   // (the time slider moves the terminator)
    if (mix < 1 && (mode === 'out' || mode === 'in')) applyCity(pose);
    if (mix > 0) applyGlobe(pose);
    if (mix >= 1) {
      // globe only: refine, lay out the intel, draw (on demand; a slow tick keeps the moving dots alive)
      const now = performance.now();
      const moving = fl || drag || zoomTo != null || Math.abs(vel.lat) + Math.abs(vel.lon) > 1e-3;
      earth.update(gcam, focal());
      if (intel.update(dt, moving)) dirty.n = Math.max(dirty.n, 1);
      if (moving || dirty.n > 0 || now - last > 250) {
        if (dirty.n > 0) dirty.n--;
        last = now; drawGlobe(null); intel.layout(moving);
        readout();
      }
      root.classList.toggle('cx-globe', true); hud.hidden = mode !== 'globe';
      return 'globe';
    }
    if (mix > 0) earth.update(gcam, focal());
    return mix > 0 ? 'mix' : 'city';
  }
  // after the city drew itself: lay the globe over it (crossfade frames only)
  function composite() {
    if (mix <= 0 || mix >= 1) return;
    const w = renderer.domElement.width, h = renderer.domElement.height;
    if (!rt || rt.width !== w || rt.height !== h) { rt?.dispose(); rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, samples: 0 }); }
    drawGlobe(rt);
    quad.material.uniforms.tMap.value = rt.texture; quad.material.uniforms.uA.value = mix;
    const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(qScene, qCam); renderer.autoClear = ac;
    root.classList.toggle('cx-globe', mix > 0.5 && mode !== 'in');
  }
  // free the crossfade target once settled
  setInterval(() => { if (mode === 'globe' || mode === 'city') { rt?.dispose(); rt = null; } }, 5000);

  // bottom-right readout
  const read = document.createElement('div'); read.className = 'gx-read'; hud.append(read);
  function readout() {
    const alt = pose.range;
    read.innerHTML = `<span>${Math.abs(pose.lat).toFixed(2)}°${pose.lat >= 0 ? 'N' : 'S'} ${Math.abs(pose.lon).toFixed(2)}°${pose.lon >= 0 ? 'E' : 'W'}</span><span>ALT ${alt >= 1e6 ? (alt / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 0 }) : (alt / 1000).toFixed(0)} km</span><button type="button" data-gx="north" title="Norte para cima (N)">N</button>`;
  }

  // preload the coarse world and the hand-over column while the city is idle (so the first zoom-out never waits)
  setTimeout(() => {
    const p = { lat: origin.lat, lon: origin.lon, h: 0, range: H0 * 1.15, head: 0, tilt: 0 };
    let n = 0; const iv = setInterval(() => {
      if (mode !== 'city') { clearInterval(iv); return; }
      applyGlobe(p); handCam.copy(gcam);
      const done = earth.update(handCam, focal(), false) && earth.settled();
      if (done || ++n > 120) {
        clearInterval(iv); applyGlobe({ ...p, range: fitRange() }); handCam.copy(gcam); earth.update(handCam, focal(), false);
        // compile the globe's programs now, in the background (KHR_parallel_shader_compile), not on the first frame of the fade
        renderer.compileAsync(scene, gcam).then(() => renderer.compileAsync(qScene, qCam)).catch(() => {});
      }
    }, 500);
  }, 9000);

  const api = {
    tick, composite, toGlobe, toCity, flyTo,
    get mode() { return mode; }, get flying() { return !!fl && mode !== 'globe'; }, get mix() { return mix; },
    owns: () => mode !== 'city', pose, earth, intel, stats: () => ({ mode, mix, ...earth.stats() }), lastFlight: null,
    bench: () => drawGlobe(null),   // (tests: one globe frame)
  };
  window.__globe = api;
  return api;
}
