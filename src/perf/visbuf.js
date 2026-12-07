// Shade each building pixel once (opt-in: ?vb=1). Exact to the forward renderer, MSAA included.
//
// Why: far off, the city is micro-triangles. Under 4× MSAA the GPU runs the fragment shader once per triangle per pixel
// it touches, in 2×2 quads, so the big façade shader ran ~24 times per covered pixel at the 8 km view (Arc iGPU).
// Geometry itself is nearly free; only that shader costs.
//
// How (all inside the main render, so lights, shadows, fog, env and tone mapping are the buildings' own):
//  1. for each of the 4 MSAA sample positions, draw the buildings with a tiny shader into float targets, the projection
//     shifted so the pixel centre lands on that sample: which face covers the sample, and that face's attributes and
//     derivatives extrapolated back to the pixel centre (what the forward shader would have seen there)
//  2. per sample layer, one full-screen pass of the real building shader (stencil: covered pixels only; a face already
//     shaded at this pixel in an earlier layer is skipped) into an RGBA8 colour layer + (face, depth) layer
//  3. the buildings are drawn as usual (same vertex maths, same depth test, same MSAA coverage) with a shader that only
//     looks up its own face's colour at this pixel. Every sample a face ends up owning is one where it was front-most,
//     so the lookup always finds it; samples later covered by something nearer are overwritten as before.
import * as THREE from 'three';
import { measureSamplePositions } from './samplepos.js';

export const VISBUF = typeof location !== 'undefined' && /[?&]vb=1/.test(location.search);
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const DBG = Q.has('vbdbg');

const VS1 = /* glsl */`
invariant gl_Position;
attribute vec2 surf; attribute vec2 aFace;
varying vec2 vSurf; varying vec2 vFace; varying vec3 vW;
void main() {
  vec3 transformed = vec3(position);
  vSurf = (surf - .5) * 512.; vFace = aFace;
  vW = (modelMatrix * vec4(transformed, 1.)).xyz;
  vec4 mvPosition = vec4(transformed, 1.);
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
}`;
const FS1 = /* glsl */`
uniform vec2 uOff;
varying vec2 vSurf; varying vec2 vFace; varying vec3 vW;
layout(location = 1) out highp vec4 o1; layout(location = 2) out highp vec4 o2;
layout(location = 3) out highp vec4 o3; layout(location = 4) out highp vec4 o4;
void main() {
  // values at this sample, moved back to the pixel centre along their own gradients
  vec2 sx0 = dFdx(vSurf), sy0 = dFdy(vSurf); vec3 wx0 = dFdx(vW), wy0 = dFdy(vW);
  float z = gl_FragCoord.z, zx = dFdx(z), zy = dFdy(z);
  vec2 sc = vSurf - uOff.x * sx0 - uOff.y * sy0;
  vec3 wc = vW - uOff.x * wx0 - uOff.y * wy0;
  float zc = z - uOff.x * zx - uOff.y * zy;
  // and their derivatives taken across the centres, as the forward shader takes them
  vec2 sx = dFdx(sc), sy = dFdy(sc); vec3 wx = dFdx(wc), wy = dFdy(wc);
  float fx = dFdx(fract(sc.x)), fy = dFdy(fract(sc.x));
  float k = floor(vFace.y + .5) * 1024. + floor(vFace.x + .5);
  gl_FragColor = vec4(wc, k);
  o1 = vec4(sc, sx); o2 = vec4(sy, fx, fy); o3 = vec4(wx, zc); o4 = vec4(wy, max(abs(zx), abs(zy)));
}`;
const VS3 = /* glsl */`
attribute vec2 aFace; varying vec2 vFace;
void main() {
  vec3 transformed = vec3(position);
  vFace = aFace;
  vec4 mvPosition = vec4(transformed, 1.);
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
}`;
const FS3 = /* glsl */`
uniform highp sampler2D uKZ0, uKZ1, uKZ2, uKZ3; uniform sampler2D uC0, uC1, uC2, uC3;
varying vec2 vFace;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float k = floor(vFace.y + .5) * 1024. + floor(vFace.x + .5), z = gl_FragCoord.z;
  float tol = ${Q.has('vbnoz') ? '1e9' : 'max(abs(dFdx(z)), abs(dFdy(z))) + 4e-6'};
  vec2 a;
  a = texelFetch(uKZ0, p, 0).xy; if (a.x == k && abs(a.y - z) < tol) { gl_FragColor = texelFetch(uC0, p, 0); return; }
  a = texelFetch(uKZ1, p, 0).xy; if (a.x == k && abs(a.y - z) < tol) { gl_FragColor = texelFetch(uC1, p, 0); return; }
  a = texelFetch(uKZ2, p, 0).xy; if (a.x == k && abs(a.y - z) < tol) { gl_FragColor = texelFetch(uC2, p, 0); return; }
  a = texelFetch(uKZ3, p, 0).xy; if (a.x == k && abs(a.y - z) < tol) { gl_FragColor = texelFetch(uC3, p, 0); return; }
  // no exact match: the same face at another depth, else the nearest shaded face (rare: rounding at tile seams)
  vec2 q0 = texelFetch(uKZ0, p, 0).xy, q1 = texelFetch(uKZ1, p, 0).xy, q2 = texelFetch(uKZ2, p, 0).xy, q3 = texelFetch(uKZ3, p, 0).xy;
  float d0 = q0.x < 0. ? 1e9 : abs(q0.y - z) + (q0.x == k ? 0. : 1.), d1 = q1.x < 0. ? 1e9 : abs(q1.y - z) + (q1.x == k ? 0. : 1.);
  float d2 = q2.x < 0. ? 1e9 : abs(q2.y - z) + (q2.x == k ? 0. : 1.), d3 = q3.x < 0. ? 1e9 : abs(q3.y - z) + (q3.x == k ? 0. : 1.);
  float dm = min(min(d0, d1), min(d2, d3));
  gl_FragColor = dm == d0 ? texelFetch(uC0, p, 0) : dm == d1 ? texelFetch(uC1, p, 0) : dm == d2 ? texelFetch(uC2, p, 0) : texelFetch(uC3, p, 0);
  ${DBG ? 'gl_FragColor = vec4(1., 0., 1., 1.);' : ''}
}`;

// the real building shader, turned into a full-screen pass that reads its inputs from step 1
function pass2Shader(s, layer) {
  const must = (src, a, b, all) => { if (!src.includes(a)) throw new Error('visbuf: shader changed: ' + a.slice(0, 40)); return all ? src.split(a).join(b) : src.replace(a, b); };
  s.vertexShader = 'void main() { gl_Position = vec4(position.xy * 2., 0., 1.); }';
  let f = s.fragmentShader;
  let lio = f.indexOf('// dressed lioz stone');
  if (lio < 0) throw new Error('visbuf: lioz branch moved');
  // lioz: t.x = vSurf.x · (bw or 1), so its width scales the same way
  f = f.slice(0, lio) + must(f.slice(lio), 'fwidth(t.x)', '(abs(vbSX.x) + abs(vbSY.x)) * (vInfo.z > .5 ? bw : 1.)');
  f = must(f, 'fwidth(bx)', '(abs(vbSX.x) + abs(vbSY.x))', true);
  f = must(f, 'fwidth(y)', '(abs(vbSX.y) + abs(vbSY.y))', true);
  f = must(f, 'fwidth(t.x)', '(abs(vbSX.x) + abs(vbSY.x))', true);
  f = must(f, 'fwidth(t.y)', '(abs(vbSX.y) + abs(vbSY.y))', true);
  f = must(f, 'dFdx(vWP)', 'vbWX', true); f = must(f, 'dFdy(vWP)', 'vbWY', true);
  f = must(f, 'dFdx(ux)', '(vbFX.x * bw)', true); f = must(f, 'dFdy(ux)', '(vbFX.y * bw)', true);
  f = must(f, 'dFdx(y)', 'vbSX.y', true); f = must(f, 'dFdy(y)', 'vbSY.y', true);
  if (/dFdx|dFdy|fwidth/.test(f)) throw new Error('visbuf: an unmapped derivative is left in the building shader');
  // three's physical lighting adds 'geometry roughness' from the normal's screen derivative: per face the normal is one constant,
  // so on the forward path that derivative is exactly 0 (a 2×2 quad never spans two faces); across a full-screen pass it isn't
  const LPF = '#include <lights_physical_fragment>', GR = 'vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );';
  if (!THREE.ShaderChunk.lights_physical_fragment.includes(GR)) throw new Error('visbuf: three lights_physical_fragment changed');
  f = must(f, LPF, THREE.ShaderChunk.lights_physical_fragment.replace(GR, 'vec3 dxy = vec3(0.);'));
  let dedupe = '';
  for (let t = 0; t < layer; t++) dedupe += `{ vec2 q = texelFetch(uVbKZ${t}, vbP, 0).xy; if (q.x == vbA.w && abs(q.y - vbD.w) < vbE.w + 4e-6) discard; }\n`;
  const decl = ['uVbT0', 'uVbT1', 'uVbT2', 'uVbT3', 'uVbT4', ...Array.from({ length: layer }, (_, t) => 'uVbKZ' + t)];
  f = `#undef varying
#define varying
uniform highp sampler2D ${decl.join(', ')};
layout(location = 1) out highp vec4 vbKZ;
vec2 vbSX, vbSY, vbFX; vec3 vbWX, vbWY;
` + f;
  f = must(f, 'void main() {', `void main() {
  ivec2 vbP = ivec2(gl_FragCoord.xy);
  vec4 vbA = texelFetch(uVbT0, vbP, 0);
  if (vbA.w < 0.) discard;
  vec4 vbB = texelFetch(uVbT1, vbP, 0), vbC = texelFetch(uVbT2, vbP, 0), vbD = texelFetch(uVbT3, vbP, 0), vbE = texelFetch(uVbT4, vbP, 0);
  ${dedupe}
  vDsW = vbA.xyz; vSurf = vbB.xy; vbSX = vbB.zw; vbSY = vbC.xy; vbFX = vbC.zw; vbWX = vbD.xyz; vbWY = vbE.xyz;
  vFace = vec2(mod(vbA.w, 1024.), floor(vbA.w / 1024.));
  vbKZ = vec4(vbA.w, vbD.w, 0., 0.);`);
  s.fragmentShader = f;
}

export function createVisBuf({ renderer, scene, camera, makeMaterial }) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float') || gl.getParameter(gl.SAMPLES) !== 4) return null;
  const SP = measureSamplePositions();   // this GPU's 4 sample offsets from the pixel centre (px, y up)
  if (!SP) return null;
  const meshes = new Set();
  let W = 0, H = 0, fb1 = null, fb2 = [], T = [], C = [], KZ = [], DS = null;
  const wrap = () => new THREE.Texture();
  const tT = [0, 1, 2, 3, 4].map(wrap), tC = [0, 1, 2, 3].map(wrap), tKZ = [0, 1, 2, 3].map(wrap);
  const bindWrap = (t, g) => { const p = renderer.properties.get(t); p.__webglTexture = g; p.__webglInit = true; };
  function tex(ifmt, fmt, type) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, ifmt, W, H);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  function ensure(w, h) {
    if (w === W && h === H) return;
    for (const t of [...T, ...C, ...KZ]) gl.deleteTexture(t);
    for (const f of [fb1, ...fb2]) if (f) gl.deleteFramebuffer(f);
    if (DS) gl.deleteRenderbuffer(DS);
    W = w; H = h;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D), prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING), prevRb = gl.getParameter(gl.RENDERBUFFER_BINDING);
    T = [0, 1, 2, 3, 4].map(() => tex(gl.RGBA32F)); C = [0, 1, 2, 3].map(() => tex(gl.RGBA8)); KZ = [0, 1, 2, 3].map(() => tex(gl.RG32F));
    DS = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, DS); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, W, H);
    fb1 = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb1);
    T.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, DS);
    gl.drawBuffers([0, 1, 2, 3, 4].map((i) => gl.COLOR_ATTACHMENT0 + i));
    let ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    fb2 = [0, 1, 2, 3].map((s) => {
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, C[s], 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, KZ[s], 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, DS);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      return f;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb); gl.bindRenderbuffer(gl.RENDERBUFFER, prevRb); gl.bindTexture(gl.TEXTURE_2D, prevTex);
    T.forEach((g, i) => bindWrap(tT[i], g)); C.forEach((g, i) => bindWrap(tC[i], g)); KZ.forEach((g, i) => bindWrap(tKZ[i], g));
    if (!ok) { console.warn('visbuf: framebuffer incomplete, off'); broken = true; }
  }
  let broken = false;

  const m1 = new THREE.ShaderMaterial({ vertexShader: VS1, fragmentShader: FS1, uniforms: { uOff: { value: new THREE.Vector2() } } });
  // two steps per sample: depth alone (cheap, early-z), then the 80-byte record written only by the front-most face (depth
  // EQUAL) — written by every overlapping micro-triangle, that record was ~1 GB a frame of memory traffic on an iGPU
  Object.assign(m1, { depthWrite: false, depthFunc: THREE.EqualDepth, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  const m1z = new THREE.ShaderMaterial({ vertexShader: VS1, fragmentShader: 'void main() { }', colorWrite: false, uniforms: m1.uniforms });
  const m2 = [0, 1, 2, 3].map((s) => {
    const m = makeMaterial(), ob = m.onBeforeCompile, key = m.customProgramCacheKey();
    m.onBeforeCompile = (sh, r) => {
      ob(sh, r); pass2Shader(sh, s);
      tT.forEach((t, i) => { sh.uniforms['uVbT' + i] = { value: t }; });
      for (let t = 0; t < s; t++) sh.uniforms['uVbKZ' + t] = { value: tKZ[t] };
    };
    m.customProgramCacheKey = () => key + '-vb2-' + s;
    Object.assign(m, { depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.KeepStencilOp, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp });
    return m;
  });
  const m3 = new THREE.ShaderMaterial({ vertexShader: VS3, fragmentShader: FS3,
    uniforms: Object.fromEntries([...tC.map((t, i) => ['uC' + i, { value: t }]), ...tKZ.map((t, i) => ['uKZ' + i, { value: t }])]) });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false })); quad.frustumCulled = false; quad.receiveShadow = true;   // (a program variant: the buildings receive shadows)
  { // renderBufferDirect draws only geometry the renderer has uploaded: one invisible render of the quad does that
    const tmp = new THREE.Scene(), ac = renderer.autoClear; tmp.add(quad); renderer.autoClear = false;
    renderer.render(tmp, camera); renderer.autoClear = ac; tmp.remove(quad);
  }

  // the hook: first in the opaque list of the main render
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  const hook = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }));
  hook.frustumCulled = false; hook.renderOrder = -1e9; hook.name = 'visbuf-hook';
  scene.add(hook);
  const jcam = camera.clone(false), vp = new THREE.Vector4();
  let active = false, swapped = [];
  hook.onBeforeRender = (r, sc, cam) => {
    if (!active || broken || cam !== camera || r.getRenderTarget() !== null) return;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    ensure(w, h); if (broken) return;
    // exactly the buildings this render draws: the renderer's own list (its culling, and only geometry it has uploaded —
    // drawing a mesh before its upload would cache a vertex-array state without those buffers, for good)
    const list = [];
    for (const it of r.renderLists.get(sc, 0).opaque) if (it.material === m3) { const o = it.object; o.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, o.matrixWorld); o.normalMatrix.getNormalMatrix(o.modelViewMatrix); list.push(o); }
    const st = r.state;
    st.viewport(vp.set(0, 0, w, h)); st.setScissorTest(false);
    quad.modelViewMatrix.copy(cam.matrixWorldInverse); quad.normalMatrix.getNormalMatrix(quad.modelViewMatrix);
    for (let s = 0; s < 4; s++) {
      jcam.copy(cam, false); const e = jcam.projectionMatrix.elements;
      const ox = SP[s][0], oy = SP[s][1], dx = -2 * ox / w, dy = -2 * oy / h;   // shift the scene so the centre sees the sample
      for (let c = 0; c < 4; c++) { e[c * 4] += dx * e[c * 4 + 3]; e[c * 4 + 1] += dy * e[c * 4 + 3]; }
      jcam.projectionMatrixInverse.copy(jcam.projectionMatrix).invert();
      m1.uniforms.uOff.value.set(ox, oy); m1.uniformsNeedUpdate = true;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb1);
      st.buffers.color.setMask(true); st.buffers.depth.setMask(true); st.buffers.stencil.setMask(0xff);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, -1]); gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
      for (const o of list) r.renderBufferDirect(jcam, sc, o.geometry, m1z, o, null);
      for (const o of list) r.renderBufferDirect(jcam, sc, o.geometry, m1, o, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb2[s]);
      gl.clearBufferfv(gl.COLOR, 1, [-1, 0, 0, 0]);
      if (list.length) r.renderBufferDirect(cam, sc, quad.geometry, m2[s], quad, null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  return {
    add(o) { meshes.add(o); }, remove(o) { meshes.delete(o); },
    begin() { if (broken) return; active = true; swapped = []; for (const o of meshes) { swapped.push(o, o.material); o.material = m3; } },
    end() { active = false; for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1]; swapped = []; },
    get stats() { return { SP, meshes: meshes.size, W, H, broken }; }, _m: { m1, m2, m3 },
    probe() {   // read the layers back (tests only): covered pixels per layer, shaded pixels, faces found
      const out = [], prev = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), n = W * H;
      for (let s = 0; s < 4; s++) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb2[s]);
        gl.readBuffer(gl.COLOR_ATTACHMENT1); const kz = new Float32Array(n * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, kz);
        gl.readBuffer(gl.COLOR_ATTACHMENT0); const c = new Uint8Array(n * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, c);
        let k = 0, a = 0; for (let i = 0; i < n; i++) { if (kz[i * 4] >= 0) k++; if (c[i * 4 + 3] > 0) a++; }
        out.push({ kz: k, alpha: a });
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb1); gl.readBuffer(gl.COLOR_ATTACHMENT0); const t = new Float32Array(n * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, t);
      let cov = 0; for (let i = 0; i < n; i++) if (t[i * 4 + 3] >= 0) cov++;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev);
      return { layers: out, lastCovered: cov };
    },
  };
}
