// Stand-ins: what a camera saw, as 3D models standing where it really is. Each detection (car, van, truck, bus,
// motorbike, bicycle, person) becomes a model of its kind and size, painted in the colour sampled from the picture,
// set down where the camera's ray through the foot of its box meets the ground, turned along the street it is on.
// Motion is an estimate (marked so in the card): a still picture gives no speed, so each vehicle drives on along its
// own street at a speed that emerges from the gap to the vehicle ahead (a queue crawls, an open lane runs at the road's
// pace), and fades once the picture is old. Never a face, a plate or an identity: a box, a class, a colour.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadNetwork } from '../live/network.js';
import { cvClass, CV } from '../corvo/plate.js';

const box = (w, h, l, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, l).translate(x, y + h / 2, z);
const cyl = (r, h, y = 0, n = 8) => new THREE.CylinderGeometry(r, r, h, n).translate(0, y + h / 2, 0);
// models along -z = forward (three.js), unit colour on the body, darker glass/tyres baked as a second colour channel
export function model(kind) {
  const parts = [];
  const add = (g, shade) => { const n = g.attributes.position.count, c = new Float32Array(n).fill(shade); g.setAttribute('shade', new THREE.BufferAttribute(c, 1)); parts.push(g.toNonIndexed()); };
  if (kind === 'car') { add(box(1.8, 0.75, 4.4, 0, 0.3), 1); add(box(1.6, 0.55, 2.3, 0, 1.05, 0.2), 0.25); add(box(1.84, 0.34, 0.7, 0, 0, -1.35), 0.12); add(box(1.84, 0.34, 0.7, 0, 0, 1.35), 0.12); }
  else if (kind === 'van') { add(box(1.95, 1.9, 5.0, 0, 0.3), 1); add(box(1.9, 0.6, 0.5, 0, 1.3, -2.3), 0.25); add(box(2.0, 0.36, 0.8, 0, 0, -1.6), 0.12); add(box(2.0, 0.36, 0.8, 0, 0, 1.7), 0.12); }
  else if (kind === 'truck') { add(box(2.45, 2.4, 2.2, 0, 0.5, -3.6), 1); add(box(2.5, 2.9, 7.0, 0, 0.9, 1.0), 0.85); add(box(2.3, 0.9, 0.3, 0, 1.9, -4.72), 0.25); add(box(2.5, 0.5, 9.4, 0, 0, 0.1), 0.12); }
  else if (kind === 'bus') { add(box(2.55, 2.75, 12, 0, 0.35), 1); add(box(2.57, 0.9, 11.4, 0, 1.6, 0.1), 0.25); add(box(2.6, 0.4, 10, 0, 0, 0), 0.12); }
  else if (kind === 'motorcycle' || kind === 'bicycle') { add(box(0.25, 0.9, 1.8, 0, 0.1), 1); add(cyl(0.22, 0.75, 0.85), 0.35); add(box(0.4, 0.3, 0.3, 0, 1.55), 0.3); }
  else { add(cyl(0.2, 0.85, 0.0), 0.3); add(cyl(0.24, 0.62, 0.85), 1); add(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.6, 0), 0.6); }
  return mergeGeometries(parts);
}
export const SIZE = { car: [4.4, 1.8], van: [5, 2], truck: [9.4, 2.5], bus: [12, 2.55], motorcycle: [1.9, 0.7], bicycle: [1.8, 0.6], person: [0.5, 0.5] };
const KINDS = Object.keys(SIZE);

export function createStandins({ scene, ground }) {
  const group = new THREE.Group(); group.name = 'cam-standins'; scene.add(group);
  const mat = cvClass(new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.15, vertexColors: false, transparent: true }), CV.LIVE);
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float shade; attribute float aFade; varying float vShade; varying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = shade; vFade = aFade;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vShade; varying float vFade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade; diffuseColor.a *= vFade;');
  };
  const MAX = 160, meshes = {};
  for (const k of KINDS) {
    const g = model(k); const fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX).fill(1), 1); fade.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aFade', fade);
    const m = new THREE.InstancedMesh(g, mat, MAX); m.count = 0; m.frustumCulled = false; m.castShadow = true; m.name = `cam-standin-${k}`;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3); group.add(m); meshes[k] = m;
  }
  let net = null; loadNetwork().then((n) => { net = n; }).catch(() => {});
  let items = [], t0 = 0;
  const dummy = new THREE.Object3D(), col = new THREE.Color(), v3 = new THREE.Vector3();

  // where the ray from the camera meets the ground (march + bisection on the terrain height field)
  function hitGround(o, d, maxD = 2500) {
    let prev = 0, step = 1;
    for (let t = 2; t < maxD; t += step) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y <= ground.at(x, -z)) {
        let a = prev, b = t;
        for (let i = 0; i < 18; i++) { const m = (a + b) / 2, yy = o.y + d.y * m, h = ground.at(o.x + d.x * m, -(o.z + d.z * m)); if (yy <= h) b = m; else a = m; }
        return { t: b, x: o.x + d.x * b, y: -(o.z + d.z * b) };
      }
      prev = t; step = Math.min(4, 0.5 + t * 0.004);
    }
    return null;
  }
  const along = (E, s) => {
    s = Math.max(0, Math.min(E.L, s)); let j = 1; while (j < E.cum.length - 1 && E.cum[j] < s) j++;
    const f = (s - E.cum[j - 1]) / ((E.cum[j] - E.cum[j - 1]) || 1), A = E.pts[j - 1], B = E.pts[j];
    return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, B[0] - A[0], B[1] - A[1]];
  };

  return {
    group,
    // dets: [{kind, x0..y1 (0..1), colour [r,g,b] sRGB 0..1}], proj: the projector (its camera casts the rays), at: ms epoch of the picture
    set(dets, proj, at) {
      t0 = at; items = [];
      const o = proj.camera.position;
      for (const d of dets) {
        let kind = d.kind; if (kind === 'train' || kind === 'boat') continue;
        const foot = proj.ray((d.x0 + d.x1) / 2, d.y1 - (d.y1 - d.y0) * (kind === 'person' ? 0.02 : 0.08), new THREE.Vector3());
        const g = hitGround(o, foot); if (!g) continue;
        // true size from the box width at that distance: a "car" wider than 2.1 m seen side-on or 2 m tall is a van
        const side = proj.ray(d.x1, d.y1, new THREE.Vector3()), wM = g.t * foot.angleTo(side) * 2;
        const top = proj.ray((d.x0 + d.x1) / 2, d.y0, new THREE.Vector3()), hM = g.t * foot.angleTo(top);
        if (kind === 'car' && hM > 2.2) kind = 'van';
        if (kind === 'truck' && hM < 2.2) kind = 'van';
        let ux = foot.x, uy = -foot.z, e = null, s = 0, dir = 1;
        const n = Math.hypot(ux, uy) || 1; ux /= n; uy /= n;
        if (net) {
          const sn = net.snap(g.x, g.y, false, kind === 'person' ? 12 : 22);
          if (sn) {
            e = sn.e; s = sn.s; ux = sn.ux; uy = sn.uy;
            const E = net.edges[e];
            // one-way: the way the street runs; two-way: keep right (Portugal)
            if (!E.oneway) { const cross = ux * (g.y - sn.y) - uy * (g.x - sn.x); dir = cross < 0 ? 1 : -1; }
            if (kind === 'person') dir = ((d.x0 * 1e4) | 0) % 2 ? 1 : -1;
            ux *= dir; uy *= dir;
          }
        }
        const [L] = SIZE[kind];
        // the foot of the box is the near end: the centre is half a length further along the view
        const back = Math.abs(ux * foot.x + uy * -foot.z) * L / 2 + 0.3;
        const fx = foot.x / Math.hypot(foot.x, foot.z), fy = -foot.z / Math.hypot(foot.x, foot.z);
        const x = g.x + fx * back, y = g.y + fy * back;
        const c = d.colour ? col.setRGB(d.colour[0], d.colour[1], d.colour[2], THREE.SRGBColorSpace).clone() : col.set(0x888888).clone();
        items.push({ kind, x, y, ux, uy, e, s, dir, c, speed: 0, p: d.p });
      }
      // speed: the road's pace, slowed to keep a safe gap behind the next one ahead on the same street and direction
      for (const it of items) {
        const E = it.e != null && net ? net.edges[it.e] : null;
        const free = it.kind === 'person' ? 1.35 : it.kind === 'bicycle' ? 5 : !E ? 8 : E.oneway && E.lanes >= 3 ? 24 : E.lanes >= 2 ? 14 : 9;
        let gap = Infinity;
        for (const o2 of items) {
          if (o2 === it || o2.kind === 'person' || it.kind === 'person' || o2.e !== it.e || o2.dir !== it.dir) continue;
          const ahead = (o2.x - it.x) * it.ux + (o2.y - it.y) * it.uy; if (ahead > 0 && ahead < gap) gap = ahead;
        }
        it.speed = it.kind === 'person' ? free : Math.max(0, Math.min(free, (gap - 7) / 1.4));
      }
    },
    clear() { items = []; for (const k of KINDS) meshes[k].count = 0; },
    get count() { return items.length; },
    summary() { const o = {}; for (const it of items) o[it.kind] = (o[it.kind] || 0) + 1; return o; },
    // per frame: move along the street from the picture's moment, fade as the picture ages
    update(now = Date.now()) {
      const age = (now - t0) / 1000, fadeAll = THREE.MathUtils.clamp(1 - (age - 40) / 20, 0, 1);
      const n = {}; for (const k of KINDS) n[k] = 0;
      for (const it of items) {
        const m = meshes[it.kind], i = n[it.kind]; if (i >= MAX) continue;
        let x = it.x, y = it.y, ux = it.ux, uy = it.uy, f = fadeAll;
        const dist = it.speed * Math.min(age, 60);
        if (it.e != null && net && it.kind !== 'person') {
          const E = net.edges[it.e], s = it.s + it.dir * dist, P = along(E, s), q = along(E, it.s);
          x = it.x + (P[0] - q[0]); y = it.y + (P[1] - q[1]);
          const l = Math.hypot(P[2], P[3]) || 1; ux = P[2] / l * it.dir; uy = P[3] / l * it.dir;
          if (s < 0 || s > E.L) f *= THREE.MathUtils.clamp(1 - Math.abs(s < 0 ? s : s - E.L) / 30, 0, 1);
        } else { x += ux * dist; y += uy * dist; }
        const z = ground.at(x, y);
        dummy.position.set(x, z, -y); dummy.rotation.set(0, Math.atan2(-ux, uy) , 0);
        dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, it.c);
        m.geometry.attributes.aFade.setX(i, f); n[it.kind]++;
      }
      for (const k of KINDS) { const m = meshes[k]; m.count = n[k]; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.geometry.attributes.aFade.needsUpdate = true; }
      return items.length > 0 && fadeAll > 0;
    },
    dispose() { scene.remove(group); },
  };
}
