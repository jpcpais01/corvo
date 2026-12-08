// Tracking demo (simulated): what CORVO will show once a camera's pose is solved and its detector runs live — every car
// and person in view becomes a 3D model on the LiDAR ground with a track ring, a fading trail and a track id, and the
// sensor's footprint is drawn on the city. Here the tracks are generated, not detected: cars drive the real street graph
// around Martim Moniz (keeping a gap to the car ahead, keeping right on two-way streets), people stroll across the
// square. The card says so ("simulated"). Swap `tracks` for detector output and the drawing stays the same.
import * as THREE from 'three';
import { loadNetwork } from '../live/network.js';
import { cvClass, CV } from '../corvo/plate.js';
import { model, SIZE } from './standins.js';

// sensor (I love Lx camera above Martim Moniz, rough pose) and the patch of city it watches (x east, y north, metres)
export const SENSOR = { x: 575, y: 640, lat: 38.71951, lon: -9.13314, head: 215 };
const FOOT = [[224, 136], [332, 124], [374, 340], [282, 390]];          // camera footprint on the ground (the square + both streets)
const PLAZA = [[252, 165], [302, 160], [338, 316], [297, 336]];          // the square (people walk here)
const CAR_COL = [0xf2f2ef, 0xd9dadb, 0xb9bcc0, 0x7d8186, 0x2b2d31, 0x16181b, 0x1f3550, 0x6e1d1d, 0x8a8f7a, 0xe8e4d8];
const SHIRT = [0x1d2630, 0x2f3d4c, 0xd8d4cc, 0x7a2f2f, 0x3c5a3a, 0xb08c5a, 0x5b4a6e, 0x9aa3ad, 0x22201e, 0xc46a3c];
const CYAN = new THREE.Color(0x7fe7ff), AMBER = new THREE.Color(0xffb02e);
const rnd = (a, b) => a + Math.random() * (b - a), pickOf = (a) => a[(Math.random() * a.length) | 0];
function inPoly(P, x, y) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }
function inPlaza() { for (;;) { const x = rnd(250, 340), y = rnd(158, 338); if (inPoly(PLAZA, x, y)) return [x, y]; } }

export function createTrackSim({ scene, ground }) {
  const group = new THREE.Group(); group.name = 'cam-track-sim'; group.visible = false; scene.add(group);
  const mat = cvClass(new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 }), CV.LIVE);
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float shade; varying float vShade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = shade;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vShade;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;');
  };
  const KINDS = ['car', 'van', 'bus', 'motorcycle', 'person'], MAX = 80, meshes = {};
  for (const k of KINDS) {
    const m = new THREE.InstancedMesh(model(k), mat, MAX); m.count = 0; m.frustumCulled = false; m.castShadow = true;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3); group.add(m); meshes[k] = m;
  }
  // track rings: one flat ring per track, a brighter tick pointing where it is heading
  const ringG = new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);
  const tickG = new THREE.PlaneGeometry(0.16, 0.9).rotateX(-Math.PI / 2).translate(0, 0, -1.45);
  const fx = (o) => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const rings = new THREE.InstancedMesh(ringG, fx(0.9), MAX * 2), ticks = new THREE.InstancedMesh(tickG, fx(0.95), MAX * 2);
  for (const m of [rings, ticks]) { m.frustumCulled = false; m.renderOrder = 12; m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 6), 3); group.add(m); }
  // trails: the last ~7 s of each track, fading
  const TP = 28, trailPos = new Float32Array(MAX * 2 * TP * 2 * 3), trailCol = new Float32Array(MAX * 2 * TP * 2 * 3);
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  tg.setAttribute('color', new THREE.BufferAttribute(trailCol, 3).setUsage(THREE.DynamicDrawUsage));
  const trails = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
  trails.frustumCulled = false; trails.renderOrder = 12; group.add(trails);
  // sensor: footprint on the ground, the four view rays, a sweep line crossing the footprint
  const lift = (x, y, h = 0.6) => new THREE.Vector3(x, ground.at(x, y) + h, -y);
  const footG = new THREE.BufferGeometry(), sweepG = new THREE.BufferGeometry(), raysG = new THREE.BufferGeometry();
  const footFill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.06, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  const lineM = (o) => new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: o, depthWrite: false });
  const foot = new THREE.LineLoop(footG, lineM(0.75)), rays = new THREE.LineSegments(raysG, lineM(0.35)), sweep = new THREE.Line(sweepG, lineM(0.9));
  const eye = new THREE.Mesh(new THREE.OctahedronGeometry(3.2), new THREE.MeshBasicMaterial({ color: CYAN }));
  for (const o of [footFill, foot, rays, sweep, eye]) { o.frustumCulled = false; o.renderOrder = 12; group.add(o); }
  function buildSensor() {
    const loop = [];
    for (let i = 0; i < 4; i++) { const [a, b] = [FOOT[i], FOOT[(i + 1) % 4]]; for (let s = 0; s < 24; s++) { const t = s / 24; loop.push(lift(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)); } }
    footG.setFromPoints(loop);
    const tri = []; const c = loop.reduce((p, q) => p.add(q), new THREE.Vector3()).multiplyScalar(1 / loop.length);
    for (let i = 0; i < loop.length; i++) tri.push(c, loop[i], loop[(i + 1) % loop.length]);
    footFill.geometry.setFromPoints(tri);
    const E = lift(SENSOR.x, SENSOR.y, 14); eye.position.copy(E);
    raysG.setFromPoints(FOOT.flatMap(([x, y]) => [E, lift(x, y)]));
  }

  let net = null, roads = [], tracks = [], nextId = 101, running = false, last = 0, clock = 0, built = false;
  const along = (E, s) => {
    s = Math.max(0, Math.min(E.L, s)); let j = 1; while (j < E.cum.length - 1 && E.cum[j] < s) j++;
    const f = (s - E.cum[j - 1]) / ((E.cum[j] - E.cum[j - 1]) || 1), A = E.pts[j - 1], B = E.pts[j];
    const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1;
    return [A[0] + dx * f, A[1] + dy * f, dx / l, dy / l];
  };
  // inside the footprint, grown by m metres (cars drive in and out of view a little beyond its edge, already fading)
  const near = (x, y, m = 12) => { if (inPoly(FOOT, x, y)) return true; for (let i = 0; i < 4; i++) { const [ax, ay] = FOOT[i], [bx, by] = FOOT[(i + 1) % 4], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < m) return true; } return false; };
  function spawnCar(t) {
    // enter from outside the view where possible: a street whose start (in its driving direction) lies beyond the footprint
    let e, E, dir;
    for (let k = 0; k < 12; k++) {
      e = pickOf(roads); E = net.edges[e]; dir = E.oneway ? 1 : Math.random() < 0.5 ? 1 : -1;
      const P0 = dir > 0 ? E.pts[0] : E.pts[E.pts.length - 1];
      if (!t.id || !inPoly(FOOT, P0[0], P0[1])) break;
    }
    const r = Math.random(), kind = r < 0.07 ? 'bus' : r < 0.2 ? 'van' : r < 0.28 ? 'motorcycle' : 'car';
    const col = new THREE.Color(kind === 'bus' ? (Math.random() < 0.6 ? 0xf2c230 : 0xe9e7e0) : pickOf(CAR_COL));
    Object.assign(t, { kind, e, dir, s: t.id ? (dir > 0 ? 0 : E.L) : rnd(0, E.L), v: 0, vmax: kind === 'bus' ? 9 : kind === 'motorcycle' ? 13 : rnd(8.5, 12.5), col, hist: [], id: nextId++, born: clock });
  }
  function spawnPerson(t) {
    const [x, y] = inPlaza(); const [gx, gy] = inPlaza();
    Object.assign(t, { kind: 'person', x, y, gx, gy, v: rnd(0.9, 1.5), wait: Math.random() < 0.3 ? rnd(2, 12) : 0, col: new THREE.Color(pickOf(SHIRT)), hist: [], id: nextId++, born: clock, ux: 0, uy: 1 });
  }
  function build() {
    roads = net.edges.map((E, i) => [E, i]).filter(([E]) => E.k !== 2 && E.L > 6 && E.pts.some(([x, y]) => near(x, y, 0))).map(([, i]) => i);
    tracks = [];
    for (let i = 0; i < 16 && roads.length; i++) { const t = {}; spawnCar(t); tracks.push(t); }
    for (let i = 0; i < 34; i++) { const t = {}; spawnPerson(t); tracks.push(t); }
    buildSensor(); built = true;
  }
  // next edge at the end of this one: any street leaving the vertex except straight back, one-ways only forwards
  function nextEdge(t) {
    const E = net.edges[t.e], v = t.dir > 0 ? E.b : E.a;
    const opts = net.adj[v].filter((e) => e !== t.e && roads.includes(e)).map((e) => { const F = net.edges[e]; return F.a === v ? [e, 1] : F.oneway ? null : [e, -1]; }).filter(Boolean);
    if (!opts.length) return false;
    const [e, dir] = pickOf(opts); const F = net.edges[e];
    t.e = e; t.dir = dir; t.s = dir > 0 ? 0 : F.L; return true;
  }
  function pos(t) {
    if (t.kind === 'person') return [t.x, t.y, t.ux, t.uy];
    const E = net.edges[t.e], [x, y, ux, uy] = along(E, t.s), d = t.dir;
    const off = E.oneway ? 0 : 1.7;   // keep right on two-way streets
    return [x + uy * d * off, y - ux * d * off, ux * d, uy * d];
  }
  function step(dt) {
    clock += dt;
    // cars: road pace, slowing to keep a gap to the car ahead on the same street and direction
    for (const t of tracks) {
      if (t.kind === 'person') continue;
      let gap = Infinity;
      for (const o of tracks) if (o !== t && o.kind !== 'person' && o.e === t.e && o.dir === t.dir) { const a = (o.s - t.s) * t.dir; if (a > 0 && a < gap) gap = a; }
      const want = Math.max(0, Math.min(t.vmax, (gap - (SIZE[t.kind][0] + 4)) / 1.3));
      t.v += Math.max(-6 * dt, Math.min(2.5 * dt, want - t.v));
      t.s += t.v * t.dir * dt;
      const E = net.edges[t.e];
      if (t.s < 0 || t.s > E.L) { const over = t.s < 0 ? -t.s : t.s - E.L; if (!nextEdge(t)) spawnCar(t); else t.s += over * t.dir; }
      const [x, y] = pos(t); if (!near(x, y, 25)) spawnCar(t);
    }
    // people: stroll to a point on the square, linger, pick another
    for (const t of tracks) {
      if (t.kind !== 'person') continue;
      if (t.wait > 0) { t.wait -= dt; continue; }
      const dx = t.gx - t.x, dy = t.gy - t.y, d = Math.hypot(dx, dy);
      if (d < 0.6) { [t.gx, t.gy] = inPlaza(); t.wait = Math.random() < 0.35 ? rnd(3, 15) : 0; continue; }
      t.ux = dx / d; t.uy = dy / d; t.x += t.ux * t.v * dt; t.y += t.uy * t.v * dt;
    }
    // trail samples every 0.25 s
    for (const t of tracks) { const [x, y] = pos(t); if (!t.hist.length || clock - t.hist[t.hist.length - 1][2] > 0.25) { t.hist.push([x, y, clock]); if (t.hist.length > TP) t.hist.shift(); } }
  }
  const dummy = new THREE.Object3D();
  function draw() {
    const n = {}; for (const k of KINDS) n[k] = 0;
    let r = 0, tp = 0;
    const pulse = 0.75 + 0.25 * Math.sin(clock * 2 * Math.PI / 1.25);   // the CORVO 1.25 s pulse
    for (const t of tracks) {
      const [x, y, ux, uy] = pos(t), z = ground.at(x, y), m = meshes[t.kind], i = n[t.kind]++;
      const yaw = Math.atan2(-ux, uy);
      const grow = Math.min(1, (clock - t.born) / 0.6), sIn = grow * (2 - grow);
      dummy.position.set(x, z, -y); dummy.rotation.set(0, yaw, 0); dummy.scale.set(sIn, sIn, sIn); dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, t.col);
      const R = t.kind === 'person' ? 1.25 : t.kind === 'bus' ? 7.2 : t.kind === 'motorcycle' ? 1.6 : 3.4;
      const fresh = Math.min(1, (clock - t.born) / 0.8) * (near(x, y, 0) ? 1 : 0.35), c = (t.kind === 'person' ? CYAN : t.v < 0.5 ? AMBER : CYAN).clone().multiplyScalar(pulse * fresh);
      dummy.position.y = z + 0.15; dummy.scale.set(R, 1, R); dummy.updateMatrix();
      rings.setMatrixAt(r, dummy.matrix); rings.setColorAt(r, c); ticks.setMatrixAt(r, dummy.matrix); ticks.setColorAt(r, c); r++;
      const h = t.hist, tw = t.kind === 'person' ? 0.3 : 0.85;
      const j0 = t.kind === 'person' ? Math.max(1, h.length - 10) : 1, hl = h.length - j0 + 1;
      for (let j = j0; j < h.length && tp < MAX * 2 * TP; j++, tp++) {
        const a = h[j - 1], b = h[j], fa = (j - j0) / hl, fb = (j - j0 + 1) / hl, o = tp * 6;
        trailPos.set([a[0], ground.at(a[0], a[1]) + 0.25, -a[1], b[0], ground.at(b[0], b[1]) + 0.25, -b[1]], o);
        trailCol.set([CYAN.r * fa * tw, CYAN.g * fa * tw, CYAN.b * fa * tw, CYAN.r * fb * tw, CYAN.g * fb * tw, CYAN.b * fb * tw], o);
      }
    }
    for (const k of KINDS) { const m = meshes[k]; m.count = n[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    for (const m of [rings, ticks]) { m.count = r; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    tg.setDrawRange(0, tp * 2); tg.attributes.position.needsUpdate = true; tg.attributes.color.needsUpdate = true;
    // sweep: a line crossing the footprint every 4 s, near edge to far edge
    const u = (clock % 4) / 4, [A, B, C, D] = FOOT;
    const p = (P, Q) => [P[0] + (Q[0] - P[0]) * u, P[1] + (Q[1] - P[1]) * u];
    const s0 = p(A, D), s1 = p(B, C), pts = [];
    for (let s = 0; s <= 30; s++) { const f = s / 30; pts.push(lift(s0[0] + (s1[0] - s0[0]) * f, s0[1] + (s1[1] - s0[1]) * f, 0.8)); }
    sweepG.setFromPoints(pts); sweep.material.opacity = 0.9 * Math.sin(u * Math.PI);
    eye.rotation.y = clock * 0.8;
  }

  return {
    group,
    async start() { if (running) return; running = true; group.visible = true; net ||= await loadNetwork(); if (!running) return; if (!built) { build(); for (let i = 0; i < 40; i++) step(0.25); } last = performance.now(); },
    stop() { running = false; group.visible = false; },
    get running() { return running; },
    // per frame; true while it wants frames
    update() {
      if (!running || !built) return running;
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
      step(dt); draw(); return true;
    },
    // what the card lists: id, class, km/h, compass heading, x/y
    tracks() {
      return tracks.map((t) => { const [x, y, ux, uy] = pos(t); return { id: t.id, kind: t.kind, kmh: (t.kind === 'person' ? (t.wait > 0 ? 0 : t.v) : t.v) * 3.6, head: (Math.atan2(ux, uy) * 180 / Math.PI + 360) % 360, x, y }; });
    },
    FOOT, PLAZA,
  };
}
