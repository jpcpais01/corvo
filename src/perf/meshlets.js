// Meshlets for the building tiles: same triangles, regrouped so whole groups can be skipped before the GPU sees them.
//
// The Intel iGPU spends 5-8 ms of the buildings' ~13 just pushing their ~2 M triangles through the vertex stage, and at the
// 8 km view a third of them face away from the camera (Dec 7 probe). Each tile's triangles are re-sorted (in the area
// worker) by facing (26 direction bins) and then by place (Morton order), and cut into runs of ≤128. A run gets a bounding
// sphere and a normal cone; each frame a run that faces wholly away from the camera, or lies wholly outside its view, is
// left out of the draw (WEBGL_multi_draw draws the remaining ranges in one call). Triangles the GPU would have culled anyway
// are the only ones skipped, so the picture is the same; the new order only changes which of two exactly coplanar faces
// wins a depth tie (a few hundred scattered pixels at 8 km, the same as a 1 mm camera move).
// Main camera only: the shadow and other passes draw the full index. ?meshlets=0: off.
import * as THREE from 'three';

export const MESHLETS = !(typeof location !== 'undefined' && /[?&]meshlets=0/.test(location.search));

export function createMeshlets({ renderer, camera }) {
  const gl = renderer.getContext(), MD = gl.getExtension('WEBGL_multi_draw');
  if (!MESHLETS || !MD) return null;
  let cur = null, on = true, facing = true, frust = true;
  const de0 = gl.drawElements;
  gl.drawElements = function (mode, count, type, off) {
    const c = cur;
    if (!c) return de0.call(gl, mode, count, type, off);
    cur = null;
    if (c.k) MD.multiDrawElementsWEBGL(mode, c.oc, 0, type, c.os, 0, c.k);
  };
  const fr = new THREE.Frustum(), pm = new THREE.Matrix4(); let frFrame = -1;
  const sph = new THREE.Sphere();
  function attach(o, R) {
    o.geometry.setIndex(new THREE.BufferAttribute(R.index, 1));
    const n = R.counts.length, m = { D: R.D, starts: R.starts, counts: R.counts, n, os: new Int32Array(n), oc: new Int32Array(n), k: 0 };
    const ob = o.onBeforeRender, oa = o.onAfterRender;
    o.onBeforeRender = function (r, s, c, g, mat, grp) {
      ob.call(this, r, s, c, g, mat, grp); cur = null;
      if (!on || c !== camera) return;
      const f = r.info.render.frame;
      if (f !== frFrame) { frFrame = f; pm.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); fr.setFromProjectionMatrix(pm); }
      const px = c.position.x, py = c.position.y, pz = c.position.z, D = m.D, P = fr.planes;
      let k = 0;
      for (let i = 0; i < n; i++) {
        const j = i * 9, cx = D[j], cy = D[j + 1], cz = D[j + 2], rad = D[j + 3];
        const vx = cx - px, vy = cy - py, vz = cz - pz, d = Math.hypot(vx, vy, vz);
        // faces away: every point of the sphere sees every normal of the cone from behind (with a margin for rounding)
        if (facing && D[j + 7] <= 1 && d > rad && vx * D[j + 4] + vy * D[j + 5] + vz * D[j + 6] >= d * D[j + 7] + rad * D[j + 8] + 0.01 * d + 0.01) continue;   // (margin ~0.6°: a nearly edge-on face can round either way on the GPU)
        let out = false;
        if (frust) for (let q = 0; q < 6; q++) { const p = P[q]; if (p.normal.x * cx + p.normal.y * cy + p.normal.z * cz + p.constant < -rad - 0.01) { out = true; break; } }
        if (out) continue;
        if (k && m.os[k - 1] + m.oc[k - 1] * 4 === m.starts[i]) m.oc[k - 1] += m.counts[i];
        else { m.os[k] = m.starts[i]; m.oc[k] = m.counts[i]; k++; }
      }
      m.k = k; cur = m;
    };
    o.onAfterRender = function (...a) { cur = null; oa.apply(this, a); };
    o.userData.meshlets = m;
  }
  return {
    attach,
    get on() { return on; }, set on(v) { on = !!v; }, set facing(v) { facing = !!v; }, set frust(v) { frust = !!v; },   // (A/B checks)
    // worker arguments for a mesh (positions in world space there: the tiles never move)
    args(o) {
      const g = o.geometry, P = g.attributes.position; o.updateWorldMatrix(true, false);
      return { pos: P.array, ps: P.isInterleavedBufferAttribute ? P.data.stride : 3, po: P.offset || 0, norm: P.normalized, index: g.index.array, mw: o.matrixWorld.elements.slice() };
    },
  };
}
