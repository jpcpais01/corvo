// Building constants from a table, not from interpolants.
//
// Every building vertex carries its face's constants — wall top, storey height, bays, ground floor (aInfo), kind, variant,
// seed, bay width (aStyle), the façade genome (aGene), paint (color) and normal — and the vertex shader used to hand all of
// them to the fragment shader as 18 interpolated floats per triangle, although they are the same at all three corners. On
// the Intel iGPU that per-triangle setup was most of the buildings' cost (Dec 7 measurement: 13 ms of 31 for interpolants).
//
// Here consecutive vertices with identical constants share a face record (≈1 record per 8 vertices); the records of every
// building mesh on screen live in one RGBA32UI texture (2 texels each), and the vertex shader passes only the record's index,
// split into two small floats so that interpolating a constant stays exact after rounding. The fragment shader fetches and
// decodes the same integers the vertex attributes held, so it sees the same values (up to the last float bit of the
// normalisation; it no longer sees the interpolation wobble the seed had to be snapped against).
// ?facetab=0 turns it off.
import * as THREE from 'three';

export const FACETAB = typeof location === 'undefined' || !/[?&]facetab=0/.test(location.search);
const W = 2048;                 // texels per row: 1024 records
const PER_ROW = W / 2;

export function createFaceTable(renderer) {
  const gl = renderer.getContext();
  let rows = 256, data = new Uint32Array(W * rows * 4);
  const tex = new THREE.DataTexture(data, W, rows, THREE.RGBAIntegerFormat, THREE.UnsignedIntType);
  tex.internalFormat = 'RGBA32UI'; tex.generateMipmaps = false; tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.flipY = false;
  tex.needsUpdate = true;
  const uniform = { value: tex };
  const free = [[0, rows * PER_ROW]];   // [start, count] in records, sorted by start
  let dirty0 = Infinity, dirty1 = -1, full = true, used = 0;

  function alloc(n) {
    for (let i = 0; i < free.length; i++) {
      const f = free[i];
      if (f[1] < n) continue;
      const s = f[0]; f[0] += n; f[1] -= n; if (!f[1]) free.splice(i, 1);
      used += n; return s;
    }
    // grow: 1.5× the rows (at least enough), keep the contents, re-upload whole
    const old = rows; rows = Math.max(Math.ceil(rows * 1.5), Math.ceil((old * PER_ROW + n) / PER_ROW) + 16);
    const d2 = new Uint32Array(W * rows * 4); d2.set(data); data = d2;
    tex.image = { data, width: W, height: rows }; tex.dispose(); tex.needsUpdate = true; full = true;
    release(old * PER_ROW, (rows - old) * PER_ROW, true);
    return alloc(n);
  }
  function release(s, n, fresh = false) {
    if (!fresh) used -= n;
    let i = 0; while (i < free.length && free[i][0] < s) i++;
    free.splice(i, 0, [s, n]);
    // merge with neighbours
    if (i + 1 < free.length && free[i][0] + free[i][1] === free[i + 1][0]) { free[i][1] += free[i + 1][1]; free.splice(i + 1, 1); }
    if (i > 0 && free[i - 1][0] + free[i - 1][1] === free[i][0]) { free[i - 1][1] += free[i][1]; free.splice(i, 1); }
  }

  // a building mesh: records for its runs of identical constants, and the per-vertex record index (aFace)
  function attach(mesh) {
    const g = mesh.geometry, A = g.attributes, n = A.position.count;
    const I = A.aInfo.array, S = A.aStyle.array, G = A.aGene ? A.aGene.array : null;
    const rd = (at) => { const il = at.isInterleavedBufferAttribute; return { a: il ? at.data.array : at.array, st: il ? at.data.stride : at.itemSize, o: il ? at.offset : 0 }; };
    const C = rd(A.color), N = rd(A.normal);
    if (!(I instanceof Uint16Array) || !(S instanceof Uint16Array) || (G && !(G instanceof Uint8Array)) || !(C.a instanceof Uint8Array) || !(N.a instanceof Int8Array)) return false;   // (not the tile format this decodes)
    let recs = new Uint32Array(Math.max(16, n >> 2) * 8), nr = 0;
    const face = new Uint32Array(n);
    let p0 = -1, p1 = -1, p2 = -1, p3 = -1, p4 = -1, p5 = -1, p6 = -1;
    for (let v = 0; v < n; v++) {
      const i4 = v * 4;
      const w0 = I[i4] | (I[i4 + 1] << 16), w1 = I[i4 + 2] | (I[i4 + 3] << 16), w2 = S[i4] | (S[i4 + 1] << 16), w3 = S[i4 + 2] | (S[i4 + 3] << 16);
      const w4 = G ? (G[i4] | (G[i4 + 1] << 8) | (G[i4 + 2] << 16) | (G[i4 + 3] << 24)) : (255 << 24);   // (no genome: the default attribute value (0, 0, 0, 1))
      const c = v * C.st + C.o, m = v * N.st + N.o;
      const w5 = C.a[c] | (C.a[c + 1] << 8) | (C.a[c + 2] << 16);
      const w6 = (N.a[m] & 255) | ((N.a[m + 1] & 255) << 8) | ((N.a[m + 2] & 255) << 16);
      if (w0 !== p0 || w1 !== p1 || w2 !== p2 || w3 !== p3 || w4 !== p4 || w5 !== p5 || w6 !== p6) {
        if ((nr + 1) * 8 > recs.length) { const r2 = new Uint32Array(recs.length * 2); r2.set(recs); recs = r2; }
        const o = nr * 8;
        recs[o] = w0; recs[o + 1] = w1; recs[o + 2] = w2; recs[o + 3] = w3; recs[o + 4] = w4; recs[o + 5] = w5; recs[o + 6] = w6; recs[o + 7] = 0;
        nr++; p0 = w0; p1 = w1; p2 = w2; p3 = w3; p4 = w4; p5 = w5; p6 = w6;
      }
      face[v] = nr - 1;
    }
    const base = alloc(nr);
    data.set(recs.subarray(0, nr * 8), base * 8);
    const r0 = Math.floor(base / PER_ROW), r1 = Math.floor((base + nr - 1) / PER_ROW);
    if (r0 < dirty0) dirty0 = r0; if (r1 > dirty1) dirty1 = r1;
    // record index as two small exact floats (lo 0…1023, hi): interpolating a constant keeps it within ~1e-4 of the integer
    const af = new Uint16Array(n * 2);
    for (let v = 0; v < n; v++) { const k = base + face[v]; af[v * 2] = k & 1023; af[v * 2 + 1] = k >> 10; }
    g.setAttribute('aFace', new THREE.BufferAttribute(af, 2));
    mesh.userData.faceRange = [base, nr];
    return true;
  }
  function detach(mesh) { const r = mesh.userData.faceRange; if (r) { release(r[0], r[1]); mesh.userData.faceRange = null; } }

  // once per frame, before drawing: the rows that changed go up (the whole texture only after it grew)
  function flush() {
    if (full) { full = false; dirty0 = Infinity; dirty1 = -1; tex.needsUpdate = true; return; }
    if (dirty1 < dirty0) return;
    const t = renderer.properties.get(tex).__webglTexture;
    if (!t) { tex.needsUpdate = true; dirty0 = Infinity; dirty1 = -1; return; }
    renderer.state.activeTexture(gl.TEXTURE0 + renderer.capabilities.maxTextures - 1);
    renderer.state.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, dirty0, W, dirty1 - dirty0 + 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, data, dirty0 * W * 4);
    renderer.state.bindTexture(gl.TEXTURE_2D, null);
    dirty0 = Infinity; dirty1 = -1;
  }
  return { attach, detach, flush, uniform, get stats() { return { rows, records: used, MB: +(rows * W * 16 / 1e6).toFixed(1) }; } };
}

// shader side: buildingMaterial's onBeforeCompile calls this last
export function faceTableShader(s, uniform) {
  s.uniforms.uFaceTab = uniform;
  const must = (src, a, b) => { if (!src.includes(a)) throw new Error('facetab: shader changed: ' + a.slice(0, 40)); return src.replace(a, b); };
  s.vertexShader = must(s.vertexShader, 'attribute vec2 surf;', 'attribute vec2 surf; attribute vec2 aFace; varying vec2 vFace;');
  s.vertexShader = must(s.vertexShader, 'vSurf = (surf - .5) * 512.;', 'vSurf = (surf - .5) * 512.; vFace = aFace;');
  let f = s.fragmentShader;
  f = must(f, 'varying vec2 vSurf; varying vec4 vInfo; varying vec4 vStyle; varying vec3 vWP; varying vec4 vGene;',
    `varying vec2 vSurf; varying vec2 vFace; uniform highp usampler2D uFaceTab; uniform mat3 normalMatrix;
vec4 vInfo, vStyle, vGene;
#ifdef DS_DERIVE
#define vWP vDsW
#else
varying vec3 vWP;
#endif`);
  f = must(f, '#include <color_pars_fragment>', 'vec3 vColor;');
  f = must(f, '#include <normal_pars_fragment>', 'vec3 vNormal;');
  f = must(f, 'void main() {', `void main() {
{
  int k = int(vFace.y + .5) * 1024 + int(vFace.x + .5);
  ivec2 c = ivec2((k * 2) & ${W - 1}, (k * 2) >> ${Math.log2(W)});
  uvec4 a = texelFetch(uFaceTab, c, 0), b = texelFetch(uFaceTab, c + ivec2(1, 0), 0);
  vInfo = vec4(uvec4(a.x & 65535u, a.x >> 16, a.y & 65535u, a.y >> 16)) / 65535. * vec4(128., 8., 128., 8.);
  vStyle = vec4(uvec4(a.z & 65535u, a.z >> 16, a.w & 65535u, a.w >> 16)) / 65535. * vec4(8., 8., 1., 6.);
  vGene = vec4(uvec4(b.x & 255u, (b.x >> 8) & 255u, (b.x >> 16) & 255u, b.x >> 24)) / 255.;
  vColor = vec3(uvec3(b.y & 255u, (b.y >> 8) & 255u, (b.y >> 16) & 255u)) / 255.;
  vec3 on = vec3(ivec3(int(b.z << 24) >> 24, int(b.z << 16) >> 24, int(b.z << 8) >> 24));
  vNormal = normalize(normalMatrix * max(on / 127., vec3(-1.)));
}`);
  s.fragmentShader = f;
}
