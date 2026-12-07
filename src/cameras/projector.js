// Projector: paints a camera's live picture onto the 3D city exactly where that camera sees it.
// The camera's pose (solved once against the LiDAR city, see calib.js) becomes a three.js camera; the city is drawn
// from there into a depth map, so a façade the camera can't see (behind a building, round a corner) never gets paint.
// Drawing: every opaque city mesh inside the projector's frustum gets a "proxy" that shares its geometry and is drawn
// again on top (depth-equal, no depth writes) with the photo as its colour — the city materials stay untouched.
// The photo is written as is (no tone mapping, no lighting): those pixels are the real light of the moment.
import * as THREE from 'three';

const VERT = /* glsl */`
#include <common>
uniform mat4 uPV;
varying vec4 vP; varying vec3 vW;
void main() {
#ifdef USE_INSTANCING
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.);
#else
  vec4 w = modelMatrix * vec4(position, 1.);
#endif
  vW = w.xyz; vP = uPV * w;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */`
#include <common>
uniform sampler2D uTex, uMask, uDepth;
uniform vec3 uPos; uniform float uA, uNear, uFar, uBias, uEdge;
uniform vec4 uCrop;     // usable part of the picture (u0, v0, u1, v1; v down, as the picture): burnt-in captions are cut
varying vec4 vP; varying vec3 vW;
float lin(float z) { float n = z * 2. - 1.; return 2. * uNear * uFar / (uFar + uNear - n * (uFar - uNear)); }
void main() {
  if (vP.w <= 0.) discard;
  vec3 ndc = vP.xyz / vP.w;
  vec2 uv = ndc.xy * .5 + .5;
  vec2 t = vec2(uv.x, 1. - uv.y);              // picture coordinates (row 0 at the top)
  if (t.x < uCrop.x || t.y < uCrop.y || t.x > uCrop.z || t.y > uCrop.w || ndc.z > 1.) discard;
  // seen by the camera? compare with the city's depth from the camera (bias grows with distance)
  float dz = lin(texture2D(uDepth, uv).r), z = lin(ndc.z * .5 + .5);
  float bias = uBias + z * .004;
  if (z > dz + bias) discard;
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 L = normalize(uPos - vW);
  float facing = abs(dot(N, L));
  vec2 e = min(t - uCrop.xy, uCrop.zw - t);
  float edge = smoothstep(0., uEdge, min(e.x, e.y));
  float keep = texture2D(uMask, t).r;          // 0 where a detected vehicle/person is cut out
  float a = uA * edge * smoothstep(.04, .22, facing) * keep;
  if (a < .004) discard;
  gl_FragColor = vec4(texture2D(uTex, t).rgb, a);
  #include <colorspace_fragment>
}`;

// heading (compass °), pitch (° up), roll (°) -> three.js quaternion (same convention as tools/cams)
export function poseQuat(h, p, r, out = new THREE.Quaternion()) {
  return out.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(p), THREE.MathUtils.degToRad(-h), THREE.MathUtils.degToRad(r), 'YXZ'));
}

export function createProjector({ renderer, scene, mobile = false }) {
  const pcam = new THREE.PerspectiveCamera(30, 16 / 9, 2, 6000);
  const DW = mobile ? 1024 : 2048;
  let depthRT = null;
  const uniforms = {
    uPV: { value: new THREE.Matrix4() }, uTex: { value: null }, uMask: { value: null }, uDepth: { value: null },
    uPos: { value: new THREE.Vector3() }, uA: { value: 0 }, uNear: { value: pcam.near }, uFar: { value: pcam.far },
    uBias: { value: 0.6 }, uEdge: { value: 0.015 }, uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
  });
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });

  const proxies = new THREE.Group(); proxies.name = 'cam-projector'; proxies.renderOrder = 12; scene.add(proxies);
  const pairs = [];   // [source mesh, proxy]
  const frustum = new THREE.Frustum(), sphere = new THREE.Sphere(), m4 = new THREE.Matrix4();
  let active = false, srcCount = -1;

  const cityMesh = (o) => o.isMesh && !o.isSkinnedMesh && o.geometry?.attributes?.position && !o.userData.camProxy
    && !/^(ambient-cars|cam-)/.test(o.name) && o.material && !(Array.isArray(o.material) ? o.material[0] : o.material).transparent;
  function inView(o) {
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    sphere.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
    if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere?.(); if (o.boundingSphere) sphere.copy(o.boundingSphere).applyMatrix4(o.matrixWorld); }
    return frustum.intersectsSphere(sphere);
  }
  const visibleUp = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };

  // (re)collect the city meshes the camera can see; cheap, runs when tiles stream in or out
  function collect() {
    const keep = new Set(), want = [];
    scene.traverse((o) => { if (o !== proxies && cityMesh(o) && visibleUp(o) && inView(o)) want.push(o); });
    for (const o of want) keep.add(o);
    for (let i = pairs.length - 1; i >= 0; i--) if (!keep.has(pairs[i][0])) { proxies.remove(pairs[i][1]); pairs.splice(i, 1); }
    const have = new Set(pairs.map((p) => p[0]));
    for (const o of want) {
      if (have.has(o)) continue;
      const px = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, mat, o.count) : new THREE.Mesh(o.geometry, mat);
      if (o.isInstancedMesh) { px.instanceMatrix = o.instanceMatrix; px.count = o.count; }
      px.matrixAutoUpdate = false; px.matrixWorldAutoUpdate = false; px.frustumCulled = false; px.userData.camProxy = true; px.renderOrder = 12;
      proxies.add(px); pairs.push([o, px]);
    }
    srcCount = want.length;
    return want;
  }

  // depth of the city as the camera sees it
  function renderDepth(meshes) {
    const asp = pcam.aspect, w = DW, h = Math.round(DW / asp);
    if (!depthRT || depthRT.width !== w || depthRT.height !== h) {
      depthRT?.dispose();
      depthRT = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), depthBuffer: true });
      depthRT.texture.generateMipmaps = false;
      uniforms.uDepth.value = depthRT.depthTexture;
    }
    const tmp = new THREE.Scene();
    const stand = meshes.map((o) => { const m = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, depthMat, o.count) : new THREE.Mesh(o.geometry, depthMat);
      if (o.isInstancedMesh) { m.instanceMatrix = o.instanceMatrix; m.count = o.count; }
      m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.matrixWorld.copy(o.matrixWorld); m.frustumCulled = false; return m; });
    for (const m of stand) tmp.add(m);
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear, prevSM = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false; renderer.autoClear = true;
    renderer.setRenderTarget(depthRT); renderer.clear(); renderer.render(tmp, pcam);
    renderer.setRenderTarget(prevRT); renderer.autoClear = prevAuto; renderer.shadowMap.autoUpdate = prevSM;
  }

  let lastDepth = 0, dirty = true;
  const api = {
    get active() { return active; },
    camera: pcam,
    get pairs() { return pairs; },
    // pose: { C: [x east, y north, z up], h, p, r, fov (vertical °), aspect }
    setPose({ C, h, p, r = 0, fov, aspect }) {
      pcam.position.set(C[0], C[2], -C[1]); poseQuat(h, p, r, pcam.quaternion);
      pcam.fov = fov; pcam.aspect = aspect; pcam.near = 2; pcam.far = 6000; pcam.updateProjectionMatrix(); pcam.updateMatrixWorld(true);
      uniforms.uNear.value = pcam.near; uniforms.uFar.value = pcam.far; uniforms.uPos.value.copy(pcam.position);
      uniforms.uPV.value.multiplyMatrices(pcam.projectionMatrix, pcam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(m4.multiplyMatrices(pcam.projectionMatrix, pcam.matrixWorldInverse));
      dirty = true;
    },
    setImage(tex, crop = [0, 0, 1, 1]) { uniforms.uTex.value = tex; uniforms.uCrop.value.set(crop[0], crop[1], crop[2], crop[3]); },
    setMask(tex) { uniforms.uMask.value = tex; },
    set opacity(a) { uniforms.uA.value = a; proxies.visible = active && a > 0.004; },
    get opacity() { return uniforms.uA.value; },
    start() { active = true; dirty = true; proxies.visible = uniforms.uA.value > 0.004; },
    stop() { active = false; proxies.visible = false; for (const [, px] of pairs) proxies.remove(px); pairs.length = 0; },
    // per frame: keep proxies in step with their sources; refresh the depth map when the city around changed
    update(now = performance.now()) {
      if (!active || !uniforms.uTex.value) return;
      if (dirty || now - lastDepth > 2500) {
        const meshes = collect();
        if (dirty || meshes.length !== srcCount || now - lastDepth > 2500) { renderDepth(meshes); lastDepth = now; dirty = false; }
      }
      for (const [o, px] of pairs) {
        px.visible = visibleUp(o);
        px.matrixWorld.copy(o.matrixWorld);
        if (o.isInstancedMesh) px.count = o.count;
      }
    },
    // ray from the camera through picture point (u, v in 0..1, v down) -> world direction (three.js axes)
    ray(u, v, out = new THREE.Vector3()) {
      return out.set(u * 2 - 1, 1 - v * 2, 0.5).unproject(pcam).sub(pcam.position).normalize();
    },
    dispose() { api.stop(); depthRT?.dispose(); mat.dispose(); scene.remove(proxies); },
  };
  return api;
}
