// CORVO · Globo: the whole Earth around the city, and one continuous zoom between them.
//
// The globe has its own scene and camera (src/globe/earth.js, intel.js) in Lisbon's local frame, so near Lisbon the two
// worlds share coordinates. One "pose" describes the view in both: the point looked at (lat, lon), the range to it, the
// heading and the tilt. A flight animates the pose and draws ONLY the globe: the city is one frame of itself (colour + depth,
// src/globe/snap.js) re-projected in 3D over the globe, drawn once at the flight's city end. Near the city the globe camera
// follows the city's own camera formula, so the first and last frames are the city's frame exactly.
//  · out (button, key G, or zooming out past the city's 100 km): range grows evenly in log scale (the "powers of ten" feel:
//    every second covers the same factor), the tilt straightens and north turns up on the way; the globe tiles along the
//    climb are preloaded (and sent to the GPU, a few at a time) while the city is idle;
//  · in (click Lisboa, the panel's button, or zooming into Lisbon on the globe): a great-circle glide, an arc in log range,
//    and the descent ends on the exact view the city was left at.
// While the globe owns the screen the city loop does nothing (zero cost); input goes to a transparent layer over the canvas,
// so the city's pickers never see a globe click. The globe redraws on demand (motion, tiles, data), at a slow tick otherwise.
import * as THREE from 'three';
import './globe.css';
import { createEarth, createSky, createStars, createSun, makeFrame, EARTH_ATTRIB } from './earth.js';
import { createIntel } from './intel.js';
import { createSnap } from './snap.js';
import { $t, LOC } from '../i18n/index.js';

const LOG = Math.log, H1 = 85000;   // past this range the globe centres in the free part of the screen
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
  const sun = createSun(earth.uniforms); scene.add(sun);
  for (const o of [stars, earth.group, sky, sun]) o.userData.world = true;   // (photo mode's clean view keeps these: src/ui/photo.js)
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
  function applyCity(p, cam = camera, target = controls.target) {
    const tx = (p.lon - origin.lon) * mLon, tz = -(p.lat - origin.lat) * mLat, st = Math.sin(p.tilt);
    target.set(tx, p.h, tz);
    cam.position.set(tx - st * Math.sin(p.head) * p.range, p.h + Math.cos(p.tilt) * p.range, tz + st * Math.cos(p.head) * p.range);
    cam.lookAt(target);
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
    const near = Math.max(200, Math.min(alt, p.range) * 0.25), far = Math.sqrt(Math.max(0, (frame.R + alt) ** 2 - frame.R ** 2)) + 2.6e6 + p.range + (intel?.farExtra?.() || 0);   // (+ satellites out to GEO: space.js)
    gcam.near = near; gcam.far = far; gcam.aspect = camera.aspect; gcam.fov = camera.fov; gcam.updateProjectionMatrix();
    gcam.updateMatrixWorld();
  }
  const phone = () => innerWidth <= 640;
  function freeArea() {   // the free part of the screen's centre, relative to the screen's centre (CSS px), and its size
    if (phone()) return { dx: 0, dy: -60, w: innerWidth, h: innerHeight - 46 - 40 - 120 };
    const left = intel?.freeLeft ? intel.freeLeft() : 64 + Math.min(372, innerWidth * 0.4);   // (rail + the stage panel as it slides)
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
  const handCam = new THREE.PerspectiveCamera(), cityCam = new THREE.PerspectiveCamera(), _tg = new THREE.Vector3();
  const snap = createSnap(renderer, mobile);
  // Before the climb, a short hold (the city stays live, ≤ 1.6 s): the globe under the climb's own views (its exact poses,
  // ~2000 km around at the top) is loaded and sent to the GPU, so the way up is sharp from the first frame instead of
  // refining while it moves. Usually much shorter: the idle preload has most of it already.
  let prep = null;
  function toGlobe() {
    if (mode !== 'city' || prep) return;
    const from = cityPose(); saved = from;
    const to = { lat: from.lat, lon: from.lon, h: 0, range: fitRange(), head: 0, tilt: 0 };
    prep = { t0: performance.now(), f: { kind: 'out', from, to, u: 0, dur: 3.6, snap: 1, rs: from.range }, i: 0, ok: new Set() };
    controls.enabled = false; act?.setActive(true);
  }
  const PREP_U = [0.1, 0.2, 0.3, 0.42, 0.56, 0.72, 0.9], PREP_IN = [0.3, 0.5, 0.65, 0.78, 0.88, 0.95, 1];
  function prepStep() {
    const P = prep, U = P.f.kind === 'in' ? PREP_IN : PREP_U, n = U.length, _p = {};
    for (let k = 0; k < 2; k++) {   // (two of the flight's views a frame)
      const i = P.i++ % n; if (P.ok.has(i)) continue;
      flightPose(P.f, U[i], _p); Object.assign(_p, { h: _p.h || 0 });
      const keep = { ...pose }; Object.assign(pose, _p); applyGlobe(_p); Object.assign(pose, keep);
      handCam.copy(gcam);
      if (earth.update(handCam, focal(), false, true) && earth.settled()) P.ok.add(i);
    }
    earth.warm(renderer, 6);
    if (P.ok.size < n && performance.now() - P.t0 < 1600) return;
    prep = null;
    Object.assign(pose, P.f.from); fl = P.f;
    if (P.f.kind === 'in') { mode = 'in'; return; }
    mode = 'out'; begin(); root.classList.add('cx-globe');
  }
  function toCity(dest) {
    if (mode === 'city' || mode === 'in' || prep) return;
    const to = dest || saved || { lat: origin.lat, lon: origin.lon, h: 30, range: 9000, head: 0, tilt: 0.9 };
    const from = { ...pose };
    const arc = arcBetween(from, to);
    // (the same short hold as on the way out: the descent's own views, down to the city's surroundings, load first)
    zoomTo = null; zoomAt = null; vel = { lat: 0, lon: 0 }; drag = null;
    prep = { t0: performance.now(), f: { kind: 'in', from, to, u: 0, dur: THREE.MathUtils.clamp(2.6 + arc / 6e6, 2.6, 4.2), arc, snap: 1, rs: to.range }, i: 0, ok: new Set() };
    intel.select(null);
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
      slerpLL(a, b, f.kind === 'in' ? sstep(0, 0.45, u) : s, out);   // (in: aim at the city first, done while still high)
      // (a far trip lifts the camera so the glide reads as a flight over the globe, not a slide across it)
      const la = LOG(a.range), lb = LOG(b.range), bump = Math.max(0, LOG(Math.max(1, f.arc) * 1.25) - Math.max(la, lb));
      const k = f.kind === 'in' ? sstep(0, 1, Math.pow(u, 0.85)) : s;
      out.range = Math.exp(la + (lb - la) * k + bump * 4 * k * (1 - k));
      if (f.kind === 'in') {
        // tilt, heading and height follow the descent itself (by log range, from ~300× the landing range to 6×), not the
        // clock: the view leans into the landing angle evenly as it zooms, with no late swing round the city, and is on the
        // landing view's own line of sight before the city's frame shows (from ~12×), so that frame is never seen stretched
        const w = sstep(LOG(b.range * 300), LOG(b.range * 6), LOG(out.range));
        out.tilt = a.tilt + (b.tilt - a.tilt) * w;
        out.head = a.head + wrap(b.head - a.head) * w;
        out.h = (a.h || 0) + ((b.h || 0) - (a.h || 0)) * w;
        if (u >= 1) { out.tilt = b.tilt; out.head = b.head; out.h = b.h || 0; }
      } else {
        out.tilt = a.tilt + (b.tilt - a.tilt) * s;
        out.head = a.head + wrap(b.head - a.head) * s;
        out.h = (a.h || 0) + ((b.h || 0) - (a.h || 0)) * s;
      }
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
    vel = { lat: 0, lon: 0 }; zoomAt = null;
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
      if (calm()) {
        if (!drag.at) { const ll = intel.groundAt((a.x + b.x) / 2, (a.y + b.y) / 2); drag.at = ll ? { ll } : 0; }
        setRange(pose.range * (drag.pinch / Math.max(1, d))); zoomedIn = d > drag.pinch;
        if (drag.at) { drag.at.x = (a.x + b.x) / 2; drag.at.y = (a.y + b.y) / 2; anchor(drag.at); }
      }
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
    // towards the point under the cursor (it stays under the cursor while the range changes)
    if (!zoomAt || Math.hypot(e.clientX - zoomAt.x, e.clientY - zoomAt.y) > 3) { const ll = intel.groundAt(e.clientX, e.clientY); zoomAt = ll ? { x: e.clientX, y: e.clientY, ll } : null; }
  }, { passive: false });
  // keep a ground point under a screen point: shift the looked-at point by how far it has drifted (a step a frame converges)
  let zoomAt = null;
  function anchor(a) {
    if (!a) return;
    applyGlobe(pose);
    const now = intel.groundAt(a.x, a.y); if (!now) return;
    move(a.ll.lat - now.lat, wrap((a.ll.lon - now.lon) * D2R) / D2R);
  }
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
  const act = registerAction?.({ id: 'globo', label: $t('Globe'), key: 'G', icon: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2M12 3.4c2.6 2.4 3.9 5.3 3.9 8.6s-1.3 6.2-3.9 8.6M12 3.4C9.4 5.8 8.1 8.7 8.1 12s1.3 6.2 3.9 8.6"/>', run: () => toggle() });
  hud.addEventListener('click', (e) => { if (e.target.closest('[data-gx="city"]') && calm()) toCity(); if (e.target.closest('[data-gx="north"]')) { pose.head = 0; pose.tilt = 0; touch(); } });

  function look(alt) {
    earth.uniforms.uSun.value.copy(sunDir);
    earth.uniforms.uGrade.value = 1 - sstep(1.5e5, 2.5e6, alt);   // graded like the city's ground near it, plain from orbit
    earth.uniforms.uExposure.value = 0.34 + 0.06 * sstep(1e6, 1.5e7, alt);
    // Black Marble is ~600 m a pixel: from close up its glow would smear over the city's own lamps, so it gives way below ~400 km
    // and from orbit a pixel averages a city with the dark around it (mip-mapping): the lights are lifted so the night side
    // still reads as it does in a long-exposure photograph of the Earth at night
    earth.uniforms.uLightK.value = (intel.layers.lights.on ? 1 : 0) * sstep(6e4, 9e5, alt) * (1 + 3 * sstep(1.5e6, 1.8e7, alt));
    // yesterday's clouds are ~2 km pixels: from close up they would be blocks, so they fade in from ~600 km
    earth.uniforms.uCloudK.value = (intel.layers.clouds.on ? 1 : 0) * sstep(4e5, 1.2e6, alt);
    // the city's look (TÁTICA / REAL: the sign of the renderer's exposure, src/corvo/view.js), and the coast as a hairline
    const tac = renderer.toneMappingExposure < 0;
    earth.uniforms.uTac.value = tac ? 1 : 0; earth.uniforms.uCoastK.value = 0;   // (João Dec 7: no outline round the land, in either look)
    // the colour match with the city's frame: full near the city, gone from orbit
    earth.uniforms.uMatchK.value = M.on ? 1 - sstep(LOG(M.rs * 10), LOG(1.5e6), LOG(alt)) : 0;
  }
  function drawGlobe() {
    const alt = pose.range;
    look(alt);
    stars.material.uniforms.uPx.value = renderer.getPixelRatio(); stars.material.uniforms.uFade.value = sstep(2e5, 2e6, alt);
    sun.material.uniforms.uFade.value = sstep(1.5e5, 1.5e6, alt);   // (from space; inside the air the sky draws the disc)
    intel.beforeRender(alt);
    const ac = renderer.autoClear, cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0x020304, 1); renderer.autoClear = true;
    renderer.setRenderTarget(null); renderer.render(scene, gcam);
    renderer.setClearColor(cc, ca); renderer.autoClear = ac;
    // the city's frame, re-projected, while the flight is near the city end
    if (fl && fl.rs) {
      const a = 1 - sstep(LOG(Math.max(fl.rs * 3, 12000)), LOG(Math.max(fl.rs * 12, 50000)), LOG(alt));
      const skyA = 1 - sstep(LOG(fl.rs * 1.1), LOG(fl.rs * 2.2), LOG(alt));
      snap.draw(gcam, a, skyA, Math.max(10, gcam.position.distanceTo(frame.center) - frame.R - Math.max(0, pose.h || 0)));
    }
  }
  // The colour match. The city's frame and the satellite picture under it are graded differently (the city warmer, its river
  // teal, the picture cooler and hazier): where the frame gives way to the globe that was a visible change of colour. At each
  // flight's city end both are drawn from the same camera at 48×32 cells; the mean colour of land and of water in each gives
  // per-channel gains, applied to the globe around the city (src/globe/earth.js uMatch*), full near it and gone from orbit.
  const M = { on: false, rs: 3000, L: [1, 1, 1], W: [1, 1, 1], ms: 0 };
  const MW = 48, MH = 32, mA = new Uint8Array(MW * MH * 4), mB = new Uint8Array(MW * MH * 4), mS = new Uint8Array(MW * MH * 4);
  let mRT = null;
  function match(at) {
    const t0 = performance.now();
    // (the same view in the same light and look as last time, e.g. landing back where we left: the last measurement holds)
    const key = [at.lat, at.lon, at.range, at.tilt, at.head].map((v) => v.toFixed(4)).join() + sunDir.toArray().map((v) => v.toFixed(3)).join() + (renderer.toneMappingExposure < 0);
    if (M.on && M.key === key) { M.ms = 0; return; }
    if (!snap.reduce(MW, MH, mA)) return;
    M.key = key;
    const keep = { ...pose }; Object.assign(pose, at); flightCam(); Object.assign(pose, keep);   // (the frame's own camera)
    earth.update(gcam, focal());
    look(at.range); earth.uniforms.uMatchK.value = 0;
    if (!mRT) { mRT = new THREE.WebGLRenderTarget(MW, MH, { depthBuffer: true, colorSpace: THREE.SRGBColorSpace }); mRT.isXRRenderTarget = true; mRT.texture.internalFormat = 'RGBA8'; }   // (as the screen: the same programs, nothing compiles)
    const hid = scene.children.filter((o) => o !== earth.group && o.visible); for (const o of hid) o.visible = false;
    const prev = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0, 1); renderer.setRenderTarget(mRT);
    renderer.render(scene, gcam); renderer.readRenderTargetPixels(mRT, 0, 0, MW, MH, mB);
    earth.uniforms.uProbe.value = 1; renderer.render(scene, gcam); renderer.readRenderTargetPixels(mRT, 0, 0, MW, MH, mS); earth.uniforms.uProbe.value = 0;
    renderer.setRenderTarget(prev); renderer.setClearColor(cc, ca);
    for (const o of hid) o.visible = true;
    const lin = (v) => (v / 255) ** 2.2, acc = { L: [0, 0, 0, 0, 0, 0, 0], W: [0, 0, 0, 0, 0, 0, 0] };
    for (let i = 0; i < MW * MH; i++) {
      const k = i * 4; if (mA[k + 3] < 230) continue;   // (sky in the frame)
      const s = mS[k] / 255, a = s < 0.15 ? acc.L : s > 0.85 ? acc.W : null; if (!a) continue;
      for (let c = 0; c < 3; c++) { a[c] += lin(mA[k + c]); a[c + 3] += lin(mB[k + c]); }
      a[6]++;
    }
    // per channel: a gain (0.4–2.5), and what it can't reach as a lift (linear, mean over the class)
    const gains = (a) => (a[6] < 24 ? [1, 1, 1] : [0, 1, 2].map((c) => THREE.MathUtils.clamp(a[c] / Math.max(1e-5, a[c + 3]), 0.4, 2.5)));
    const lift = (a, g) => (a[6] < 24 ? [0, 0, 0] : [0, 1, 2].map((c) => Math.max(0, (a[c] - a[c + 3] * g[c]) / a[6])));
    M.L = gains(acc.L); M.W = acc.W[6] < 24 ? M.L : gains(acc.W);
    M.BL = lift(acc.L, M.L); M.BW = acc.W[6] < 24 ? M.BL : lift(acc.W, M.W);
    earth.uniforms.uMatchBL.value.fromArray(M.BL); earth.uniforms.uMatchBW.value.fromArray(M.BW); M.on = true; M.rs = at.range; M.n = [acc.L[6], acc.W[6]];
    earth.uniforms.uMatchL.value.fromArray(M.L); earth.uniforms.uMatchW.value.fromArray(M.W);
    frame.pos(at.lat, at.lon, 0, earth.uniforms.uMatchC.value).sub(frame.center).multiplyScalar(0.001);
    M.ms = performance.now() - t0;
    const av = (a, o) => [0, 1, 2].map((c) => +(a[c + o] / Math.max(1, a[6])).toFixed(4)); M.dbg = { cityL: av(acc.L, 0), globeL: av(acc.L, 3), cityW: av(acc.W, 0), globeW: av(acc.W, 3) };
  }
  // the camera of a flight: the globe's, turned into the city's own camera near the city end (the same formula the city
  // uses), so the first and last frames are the city's frame to the pixel
  function flightCam() {
    applyGlobe(pose);
    if (!fl) return;
    const w = 1 - sstep(LOG(fl.rs * 1.2), LOG(fl.rs * 8), LOG(pose.range));
    if (w <= 0) return;
    cityCam.copy(gcam); applyCity(pose, cityCam, _tg);
    gcam.position.lerp(cityCam.position, w); gcam.quaternion.slerp(cityCam.quaternion, w); gcam.updateMatrixWorld();
  }

  // ─── per frame (from the city loop, before anything else) ───
  // returns 'city' (the city draws as usual), 'snap' (the city draws ONE frame into the snapshot target: call afterSnap()),
  // or 'globe' (the globe drew the frame; the city does nothing)
  let last = 0;
  const lastSun = new THREE.Vector3();
  function tick(dt) {
    if (mode === 'city') { if (prep) prepStep(); return 'city'; }
    if (fl && fl.snap === 1) {
      // the city's frame at the flight's city end: where the city camera is now (out), or the view we land on (in)
      fl.snap = 2;
      if (fl.kind === 'in') applyCity(fl.to);
      return 'snap';
    }
    if (fl) {
      fl.u += dt / fl.dur;
      const u = Math.min(1, fl.u);
      flightPose(fl, u, pose);
      if (u >= 1) {
        api.lastFlight = { kind: fl.kind, ms: Math.round(performance.now() - fl.t0) };
        const k = fl.kind; settle(k === 'in' ? 'city' : 'globe');
        if (k === 'in') { applyCity(pose); mix = 0; return 'city'; }
      }
    } else if (mode === 'globe') {
      if (prep) { prepStep(); if (fl) return tick(0); }
      // inertia, smooth zoom
      if (!drag && (Math.abs(vel.lat) + Math.abs(vel.lon) > 1e-3)) { move(vel.lat * dt, vel.lon * dt); const k = Math.exp(-dt * 4.5); vel.lat *= k; vel.lon *= k; }
      if (zoomTo != null) {
        const l = LOG(pose.range), lt = LOG(zoomTo), nl = l + (lt - l) * Math.min(1, dt * 9); pose.range = Math.exp(nl); pose.tilt = clampTilt(pose.tilt); touch();
        if (Math.abs(lt - nl) < 1e-3) { pose.range = zoomTo; zoomTo = null; }
        anchor(zoomAt); if (zoomTo == null) zoomAt = null;
      }
      // zoomed into Lisbon: carry on down into the city
      if (zoomedIn && calm() && pose.range < 100000 && arcBetween(pose, origin) < 160000) toCity(saved ? { ...saved } : undefined);
      if (fl && fl.snap === 1) return tick(0);
    }
    mix = 1;
    if (fl) touch();
    if (!lastSun.equals(sunDir)) { lastSun.copy(sunDir); touch(); }   // (the time slider moves the terminator)
    if (fl) flightCam(); else applyGlobe(pose);
    // refine, send a few new tiles to the GPU, lay out the intel, draw (on demand; a slow tick keeps the moving dots alive)
    const now = performance.now();
    const moving = fl || drag || zoomTo != null || Math.abs(vel.lat) + Math.abs(vel.lon) > 1e-3;
    earth.update(gcam, focal());
    earth.warm(renderer, fl ? 1 : 2);   // (~3 ms of GPU a texture on an Intel Arc: one tile a frame while flying)
    if (intel.update(dt, moving)) dirty.n = Math.max(dirty.n, 1);
    if (moving || dirty.n > 0 || now - last > 250) {
      if (dirty.n > 0) dirty.n--;
      last = now; drawGlobe(); if (mode === 'globe') intel.layout(moving);
      readout();
    }
    hud.hidden = mode !== 'globe';
    return 'globe';
  }
  // the city just drew its frame into snapTarget() (a 'snap' frame): keep it, and draw this frame as the globe
  function afterSnap() {
    snap.captured(camera);
    if (fl && (mode === 'in' || mode === 'out')) { try { match(fl.kind === 'in' ? fl.to : fl.from); } catch (e) { console.warn('globe match', e); } }
    if (fl) fl.t0 = performance.now();
    if (mode === 'in' || mode === 'out') { flightCam(); earth.update(gcam, focal()); drawGlobe(); }
  }
  const composite = () => {};

  // ─── photo mode on the globe (src/ui/photo.js): the globe drawn again at the photo's own size ───
  // The view is the screen's, centred (photo mode has no panel to leave room for), in the real look like every photo.
  // photoPrep(W, H) pulls the tiles that size needs (call until it returns 0); photoRender(W, H, T, ctx) draws it in tiles of
  // at most T px onto a 2D canvas (each copied in the same task as its draw: the buffer is still there).
  function photoCam(W, H) {
    applyGlobe(pose); gcam.clearViewOffset(); gcam.aspect = W / H; gcam.updateProjectionMatrix(); gcam.updateMatrixWorld();
    return H / (2 * Math.tan((gcam.fov * D2R) / 2));
  }
  function photoPrep(W, H) {
    if (mode !== 'globe') return 1;
    const f = photoCam(W, H);
    const done = earth.update(gcam, f) && earth.settled();
    earth.warm(renderer, 4); applyGlobe(pose); earth.update(gcam, focal()); touch();
    return done ? 0 : Math.max(1, earth.stats().loading + earth.stats().queued);
  }
  function photoRender(W, H, T, ctx) {
    const f = photoCam(W, H), exp = renderer.toneMappingExposure, size = renderer.getSize(new THREE.Vector2()), ratio = renderer.getPixelRatio();
    earth.update(gcam, f);
    renderer.toneMappingExposure = Math.abs(exp);
    const gl = renderer.getContext(), one = W <= T && H <= T, M = one ? 0 : 48, step = T - 2 * M;
    const sh = { x: 0, y: 0 };
    if (document.body.classList.contains('photo-full')) {
      const k = sstep(LOG(H1), LOG(H1 * 30), LOG(pose.range)), fa = freeArea();
      sh.x = -fa.dx * k * (W / innerWidth); sh.y = -fa.dy * k * (H / innerHeight);
    }
    try {
      renderer.setPixelRatio(1);
      for (let iy = 0; iy < H; iy += step) for (let ix = 0; ix < W; ix += step) {
        const iw = Math.min(step, W - ix), ih = Math.min(step, H - iy);
        const rx = Math.max(0, ix - M), ry = Math.max(0, iy - M), rw = Math.min(W, ix + iw + M) - rx, rh = Math.min(H, iy + ih + M) - ry;
        renderer.setSize(rw, rh, false);
        if (gl.drawingBufferWidth !== rw || gl.drawingBufferHeight !== rh) throw new Error('small');
        // (with the whole interface painted into the photo, the globe keeps its place in the free area, as on screen)
        if (sh.x || sh.y) gcam.setViewOffset(W, H, rx + sh.x, ry + sh.y, rw, rh);
        else if (one) gcam.clearViewOffset(); else gcam.setViewOffset(W, H, rx, ry, rw, rh);
        gcam.updateProjectionMatrix();
        look(pose.range); intel.beforeRender(pose.range);
        stars.material.uniforms.uPx.value = 1; stars.material.uniforms.uFade.value = sstep(2e5, 2e6, pose.range); sun.material.uniforms.uFade.value = sstep(1.5e5, 1.5e6, pose.range);
        const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(), ac = renderer.autoClear;
        renderer.setClearColor(0x020304, 1); renderer.autoClear = true; renderer.setRenderTarget(null);
        renderer.render(scene, gcam);
        renderer.setClearColor(cc, ca); renderer.autoClear = ac;
        ctx.drawImage(renderer.domElement, ix - rx, iy - ry, iw, ih, ix, iy, iw, ih);
      }
    } finally {
      renderer.toneMappingExposure = exp; renderer.setPixelRatio(ratio); renderer.setSize(size.x, size.y, false);
      gcam.aspect = camera.aspect; applyGlobe(pose); earth.update(gcam, focal()); touch();
    }
  }   // (no crossfade any more: kept for the city loop's call)

  // bottom-right readout
  const read = document.createElement('div'); read.className = 'gx-read'; hud.append(read);
  function readout() {
    const alt = pose.range;
    read.innerHTML = $t`<span>${Math.abs(pose.lat).toFixed(2)}°${pose.lat >= 0 ? 'N' : 'S'} ${Math.abs(pose.lon).toFixed(2)}°${pose.lon >= 0 ? 'E' : 'W'}</span><span>ALT ${alt >= 1e6 ? (alt / 1000).toLocaleString(LOC, { maximumFractionDigits: 0 }) : (alt / 1000).toFixed(0)} km</span><button type="button" data-gx="north" title="North up (N)">N</button>`;
  }

  // Preload, while the city is idle: the globe along the climb (a few views from the hand-over to the whole disc), built and
  // sent to the GPU a few tiles at a time, so the first zoom-out never waits and never uploads a burst. Re-checked every
  // few seconds (tiles evicted while browsing the globe come back before the next flight).
  const PATH = [14000, 40000, 140000, 600000, 3e6];
  let pi = 0, prog = 0;
  setTimeout(function step() {
    // (on the globe only the landing view is kept warm, and only while the view itself is settled: the whole path competed with
    // the place being looked at for downloads and memory, so a far place never got sharp)
    if (mode === 'globe' && pi < PATH.length + 1) pi = PATH.length + 1;
    const busy = mode === 'out' || mode === 'in' || (mode === 'globe' && (drag || zoomTo != null || !earth.settled()));
    if (!busy) {
      const c = mode === 'city' ? cityPose() : (saved || { lat: origin.lat, lon: origin.lon });
      // (then the landing view itself and a step above it, tilted as it is: the last part of the way in looks along it)
      const n = PATH.length, range = pi < n ? PATH[pi] : pi === n ? fitRange() : (c.range || 3000) * (pi === n + 1 ? 1 : 3.5);
      handCam.copy(camera);
      const p = pi > n ? { lat: c.lat, lon: c.lon, h: 0, range, head: c.head || 0, tilt: c.tilt || 0 } : { lat: c.lat, lon: c.lon, h: 0, range, head: 0, tilt: 0 };
      const keep = { ...pose }; Object.assign(pose, p); applyGlobe(p); Object.assign(pose, keep);
      handCam.copy(gcam);
      if (!compiled) { snap.target(); snap.prime(); compiled = true; renderer.compileAsync(scene, handCam).then(() => renderer.compileAsync(snap.scene, handCam)).catch(() => {}); }
      const done = earth.update(handCam, focal(), false, true) && earth.settled();
      earth.warm(renderer, 8);
      if (done || ++prog > 40) { pi = (pi + 1) % (PATH.length + 3); prog = 0;
        if (mode === 'globe' && pi === 0) pi = PATH.length + 1; }
      if (mode === 'globe') { applyGlobe(pose); }
    }
    setTimeout(step, busy ? 1000 : (pi === 0 || (mode === 'globe' && pi === PATH.length + 1)) && prog === 0 ? 4000 : 250);
  }, 4000);
  let compiled = false;

  const api = {
    tick, composite, afterSnap, snapTarget: () => snap.target(), toGlobe, toCity, flyTo,
    get mode() { return mode; }, get flying() { return !!fl && mode !== 'globe'; }, get mix() { return mix; },
    owns: () => mode !== 'city', pose, earth, intel, stats: () => ({ mode, mix, ...earth.stats() }), lastFlight: null, match: M, photoPrep, photoRender, _match: (at) => match(at),
    bench: () => drawGlobe(),   // (tests: one globe frame)
  };
  window.__globe = api;
  return api;
}
