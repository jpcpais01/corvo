// The worker half of src/perf/meshlets.js (no imports: it runs in the area worker).
// regroup one mesh's triangles; returns { index, D, starts, counts }
export function buildMeshlets({ pos, ps, po, norm, index, mw }) {
  const unit = norm ? (pos instanceof Int16Array ? 32767 : pos instanceof Uint16Array ? 65535 : pos instanceof Int8Array ? 127 : pos instanceof Uint8Array ? 255 : 1) : 1;
  const sgn = pos instanceof Int16Array || pos instanceof Int8Array;
  const nv = Math.floor((pos.length - po) / ps + 1e-9), W = new Float64Array(nv * 3), M = mw;
  for (let i = 0; i < nv; i++) {
    let x = pos[po + i * ps], y = pos[po + i * ps + 1], z = pos[po + i * ps + 2];
    if (norm) { x /= unit; y /= unit; z /= unit; if (sgn) { x = Math.max(x, -1); y = Math.max(y, -1); z = Math.max(z, -1); } }   // (as WebGL reads a normalized attribute)
    W[i * 3] = M[0] * x + M[4] * y + M[8] * z + M[12]; W[i * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; W[i * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
  }
  const nt = index.length / 3, N = new Float32Array(nt * 3), C = new Float32Array(nt * 3), bin = new Uint8Array(nt);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < nt; t++) {
    const a = index[t * 3] * 3, b = index[t * 3 + 1] * 3, c = index[t * 3 + 2] * 3;
    const e1x = W[b] - W[a], e1y = W[b + 1] - W[a + 1], e1z = W[b + 2] - W[a + 2], e2x = W[c] - W[a], e2y = W[c + 1] - W[a + 1], e2z = W[c + 2] - W[a + 2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x; const L = Math.hypot(nx, ny, nz);
    if (L > 0) { nx /= L; ny /= L; nz /= L; }
    N[t * 3] = nx; N[t * 3 + 1] = ny; N[t * 3 + 2] = nz;
    // slivers (sine of the corner below 0.1): their facing is rounding noise, the GPU may see either side → never culled
    bin[t] = L > 0.1 * Math.hypot(e1x, e1y, e1z) * Math.hypot(e2x, e2y, e2z) ? (Math.round(nx * 1.4) + 1) * 9 + (Math.round(ny * 1.4) + 1) * 3 + (Math.round(nz * 1.4) + 1) : 27;   // 27: degenerate (never culled)
    for (let k = 0; k < 3; k++) { const v = (W[a + k] + W[b + k] + W[c + k]) / 3; C[t * 3 + k] = v; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  }
  const part = (v) => { v &= 0x3ff; v = (v | (v << 16)) & 0x30000ff; v = (v | (v << 8)) & 0x300f00f; v = (v | (v << 4)) & 0x30c30c3; return (v | (v << 2)) & 0x9249249; };
  const key = new Float64Array(nt), ord = new Uint32Array(nt);
  for (let t = 0; t < nt; t++) {
    const q = (k) => Math.min(1023, Math.floor(((C[t * 3 + k] - mn[k]) / (mx[k] - mn[k] + 1e-6)) * 1024));
    key[t] = bin[t] * 2 ** 30 + (part(q(0)) | (part(q(1)) << 1) | (part(q(2)) << 2)); ord[t] = t;
  }
  ord.sort((x, y) => key[x] - key[y] || x - y);
  const out = new Uint32Array(index.length);
  for (let i = 0; i < nt; i++) { const t = ord[i]; out[i * 3] = index[t * 3]; out[i * 3 + 1] = index[t * 3 + 1]; out[i * 3 + 2] = index[t * 3 + 2]; }
  const runs = []; let s = 0;
  for (let i = 1; i <= nt; i++) if (i === nt || i - s >= 128 || bin[ord[i]] !== bin[ord[s]]) { runs.push(s, i); s = i; }
  const n = runs.length / 2, D = new Float32Array(n * 9), starts = new Int32Array(n), counts = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    const s0 = runs[r * 2], s1 = runs[r * 2 + 1], degen = bin[ord[s0]] === 27;
    let ax = 0, ay = 0, az = 0;
    for (let i = s0; i < s1; i++) { const t = ord[i]; ax += N[t * 3]; ay += N[t * 3 + 1]; az += N[t * 3 + 2]; }
    const L = Math.hypot(ax, ay, az) || 1; ax /= L; ay /= L; az /= L;
    let cosA = 1;
    for (let i = s0; i < s1; i++) { const t = ord[i]; cosA = Math.min(cosA, ax * N[t * 3] + ay * N[t * 3 + 1] + az * N[t * 3 + 2]); }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = s0 * 3; i < s1 * 3; i++) { const v = out[i] * 3; for (let k = 0; k < 3; k++) { if (W[v + k] < lo[k]) lo[k] = W[v + k]; if (W[v + k] > hi[k]) hi[k] = W[v + k]; } }
    const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, cz = (lo[2] + hi[2]) / 2;
    let rad = 0; for (let i = s0 * 3; i < s1 * 3; i++) { const v = out[i] * 3; rad = Math.max(rad, Math.hypot(W[v] - cx, W[v + 1] - cy, W[v + 2] - cz)); }
    rad = rad * 1.001 + 0.01;   // (float32 storage and the vertex shader's own rounding)
    cosA -= 1e-4;
    D[r * 9] = cx; D[r * 9 + 1] = cy; D[r * 9 + 2] = cz; D[r * 9 + 3] = rad; D[r * 9 + 4] = ax; D[r * 9 + 5] = ay; D[r * 9 + 6] = az;
    D[r * 9 + 7] = !degen && cosA > 0.05 ? Math.sqrt(1 - cosA * cosA) : 2;   // sin of the cone's half-angle (2: never culled by facing)
    D[r * 9 + 8] = cosA;
    starts[r] = s0 * 3 * 4; counts[r] = (s1 - s0) * 3;
  }
  return { index: out, D, starts, counts };
}
