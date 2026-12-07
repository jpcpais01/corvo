// The city during a flight, without drawing the city: one frame of it (colour + depth) taken at the flight's city end, and
// re-projected as a depth mesh from the moving camera, laid over the globe.
//
// The city costs 40–80 ms a frame on an Intel iGPU from high up (all of it in view), the globe 2–5 ms. Drawing the city every
// frame of the climb was the passage's lag. Now the city is drawn once: on the way out, the frame the button was pressed on;
// on the way in, the view the flight lands on (the city still has it loaded), drawn while the descent starts. In between,
// each pixel of that frame stands where it was in 3D (depth → world position), so the city keeps its relief as the camera
// rises and tilts; where a pixel would be stretched over many screen pixels (behind a building, or the far ground seen from
// above) the frame gives way to the globe under it. At the city end the projected frame IS the city's frame (same camera,
// same picture), so the hand-over to the live city has nothing to change.
// The target poses as an XR target (three's only switch for it): the city draws into it with exactly the programs it uses
// for the screen (tone mapping + sRGB output), so taking the frame compiles nothing (as a plain target it recompiled ~19
// city programs: a 700 ms frame on an Intel Arc) and the stored pixels are the screen's pixels.
import * as THREE from 'three';

export function createSnap(renderer, mobile) {
  let rt = null, grid = null, ok = false;
  const size = new THREE.Vector2();
  const cap = { invProj: new THREE.Matrix4(), world: new THREE.Matrix4(), pos: new THREE.Vector3(), far: 1 };
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null }, uInvProj: { value: cap.invProj }, uWorld: { value: cap.world }, uCapP: { value: cap.pos },
      uSize: { value: new THREE.Vector2(1, 1) }, uScreen: { value: new THREE.Vector2(1, 1) }, uA: { value: 1 }, uSkyA: { value: 1 },
    },
    vertexShader: /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uInvProj, uWorld; uniform vec3 uCapP;
varying vec2 vUv; varying float vSky;
void main() {
  vUv = uv;
  float z = textureLod(tDepth, uv, 0.).x;
  vec4 v = uInvProj * vec4(uv * 2. - 1., z * 2. - 1., 1.); v /= v.w;
  vec3 w = (uWorld * vec4(v.xyz, 1.)).xyz;
  vSky = step(.9999995, z);
  if (vSky > .5) w = uCapP + normalize(w - uCapP) * 1.5e7;   // the sky: at infinity, so it turns with the camera
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D tColor; uniform vec2 uSize, uScreen; uniform float uA, uSkyA;
varying vec2 vUv; varying float vSky;
void main() {
  vec4 c = texture2D(tColor, vUv);
  // how many of the frame's pixels one screen pixel covers, along its worst direction (smallest singular value): below ~0.5
  // the frame is being stretched (a disocclusion, or ground seen far more steeply than it was taken) and the globe shows
  vec2 a = dFdx(vUv * uSize), b = dFdy(vUv * uSize);
  float f = dot(a, a) + dot(b, b), d = abs(a.x * b.y - a.y * b.x), smin = sqrt(max(0., (f - sqrt(max(0., f * f - 4. * d * d))) * .5));
  // the frame's own border fades into the globe, except where it still lies on the screen's border (the first frames)
  vec2 e = min(vUv, 1. - vUv) * uSize, sc = min(gl_FragCoord.xy, uScreen - gl_FragCoord.xy);
  float me = min(e.x, e.y), wd = clamp((min(sc.x, sc.y) - me) * 4., 0., 140.), edge = wd < 1. ? 1. : smoothstep(0., wd, me);   // (wider as it leaves the screen's edge)
  float k = uA * smoothstep(.3, .65, smin) * edge * mix(1., uSkyA, vSky);
  if (k < .004) discard;
  gl_FragColor = vec4(c.rgb, k);   // (already the screen's colours)
}`,
    transparent: true, depthTest: true, depthWrite: true, toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat); mesh.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(mesh);
  const cam = new THREE.PerspectiveCamera();

  // a vertex every ~4 device pixels
  function buildGrid(w, h) {
    const nx = Math.max(2, Math.round(w / 4)), ny = Math.max(2, Math.round(h / 4)), uv = new Float32Array((nx + 1) * (ny + 1) * 2), idx = new Uint32Array(nx * ny * 6);
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k += 2) { uv[k] = i / nx; uv[k + 1] = j / ny; }
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.set([a, b, c, b, d, c], k); k += 6; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((nx + 1) * (ny + 1) * 3), 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    mesh.geometry.dispose(); mesh.geometry = g; grid = `${w}x${h}`;
  }
  // the target the city draws its frame into (the drawing buffer's size, MSAA like the canvas, depth kept). Kept between
  // flights on desktop (~70 MB at 1536×1152); phones take it without MSAA.
  function target() {
    renderer.getDrawingBufferSize(size);
    const w = size.x, h = size.y;
    if (!rt || rt.width !== w || rt.height !== h) {
      rt?.dispose();
      rt = new THREE.WebGLRenderTarget(w, h, { samples: mobile ? 0 : 4, depthBuffer: true, colorSpace: THREE.SRGBColorSpace });
      rt.isXRRenderTarget = true; rt.texture.internalFormat = 'RGBA8';   // (raw sRGB bytes, as on screen)
      rt.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
      rt.texture.minFilter = THREE.LinearFilter; rt.texture.generateMipmaps = false;
    }
    ok = false;
    return rt;
  }
  // the city just drew into target() with this camera
  function captured(camera) {
    camera.updateMatrixWorld();
    cap.invProj.copy(camera.projectionMatrixInverse); cap.world.copy(camera.matrixWorld); cap.pos.copy(camera.position); cap.far = camera.far;
    mat.uniforms.tColor.value = rt.texture; mat.uniforms.tDepth.value = rt.depthTexture; mat.uniforms.uSize.value.set(rt.width, rt.height);
    if (grid !== `${rt.width}x${rt.height}`) buildGrid(rt.width, rt.height);
    ok = true;
  }
  // over the globe just drawn to the screen, from its camera
  function draw(gcam, a, skyA, ground) {
    if (!ok || a <= 0.004) return;
    cam.copy(gcam);
    cam.near = Math.max(2, ground * 0.25); cam.far = 3e7; cam.updateProjectionMatrix();
    renderer.getDrawingBufferSize(mat.uniforms.uScreen.value);
    mat.uniforms.uA.value = Math.min(1, a); mat.uniforms.uSkyA.value = skyA;
    const ac = renderer.autoClear; renderer.autoClear = false;
    renderer.clearDepth(); renderer.render(scene, cam);
    renderer.autoClear = ac;
  }
  // the frame shrunk to w×h cells (for the globe's colour match): the mean colour of each cell's ground (sRGB bytes, averaged
  // in linear) and the share of it that is ground (alpha; the sky is left out)
  let small = null; const redMat = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: null }, tDepth: { value: null }, uN: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */ `
uniform sampler2D tColor, tDepth; uniform vec2 uN; varying vec2 vUv;
void main() {
  vec3 s = vec3(0.); float n = 0.;
  for (int j = 0; j < 6; j++) for (int i = 0; i < 6; i++) {
    vec2 uv = vUv + (vec2(float(i), float(j)) - 2.5) / 6. / uN;
    float g = step(textureLod(tDepth, uv, 0.).x, .9999995);
    s += pow(textureLod(tColor, uv, 0.).rgb, vec3(2.2)) * g; n += g;
  }
  gl_FragColor = vec4(pow(s / max(n, 1.), vec3(1. / 2.2)), n / 36.);
}`,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const redQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), redMat); redQuad.frustumCulled = false;
  const redScene = new THREE.Scene(); redScene.add(redQuad);
  function reduce(w, h, out) {
    if (!ok) return null;
    if (!small || small.width !== w || small.height !== h) { small?.dispose(); small = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false }); }
    redMat.uniforms.tColor.value = rt.texture; redMat.uniforms.tDepth.value = rt.depthTexture; redMat.uniforms.uN.value.set(w, h);
    const prev = renderer.getRenderTarget(); renderer.setRenderTarget(small); renderer.render(redScene, cam); renderer.setRenderTarget(prev);
    renderer.readRenderTargetPixels(small, 0, 0, w, h, out);
    return out;
  }
  // allocate and bind the target once while idle (its first use otherwise costs the flight's first frame)
  function prime() { const prev = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.clear(); renderer.setRenderTarget(prev); }
  const dispose = () => { rt?.dispose(); rt = null; ok = false; };
  return { target, captured, draw, dispose, prime, reduce, get ok() { return ok; }, scene, cam, mat };
}
