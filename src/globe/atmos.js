// The globe's atmosphere: physically based single scattering (Rayleigh + Mie + ozone absorption) over a spherical Earth, the
// same model for the limb (the thin blue rim, gold-to-red at the terminator) and for the haze over the ground.
//
//  · units are kilometres in "planet space" (the Earth's centre at 0): float32 keeps ~0.5 m at the surface, and the
//    ray/sphere maths avoids the R² cancellation that metres would hit;
//  · the sunlight reaching each sample comes from a transmittance table (to the top of the atmosphere, by height and sun
//    angle) computed once here on the CPU (32×128, half floats, linear filtered), so a view sample costs one texture read,
//    not an inner loop: 8 samples over the ground, 12 on the limb, cheap enough for an Intel iGPU at full screen;
//  · the samples crowd towards the lowest point of the ray (where the air is densest): uniform steps along a 2,000 km limb
//    ray would put two in the dense part and shimmer as the camera moves;
//  · the planet's shadow on the air (the night side's sky) uses the horizon angle at each sample, softened by a few tenths of
//    a degree, which is what draws the terminator's pink "belt" on the rim.
import * as THREE from 'three';

export const RG = 6371, RT = 6471;   // ground and top of the atmosphere, km
const BR = [5.802e-3, 13.558e-3, 33.1e-3], BM = 3.996e-3, EM = 4.40e-3, BO = [0.650e-3, 1.881e-3, 0.085e-3];
const dens = (h) => [Math.exp(-h / 8), Math.exp(-h / 1.2), Math.max(0, 1 - Math.abs(h - 25) / 15)];

// transmittance from (r, mu) to the top of the atmosphere, ignoring the ground (the shader adds the planet's shadow)
export function transmittanceLUT() {
  const W = 128, H = 32, data = new Uint16Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    const h = ((j + 0.5) / H) ** 2 * (RT - RG), r = RG + h;
    for (let i = 0; i < W; i++) {
      const x = ((i + 0.5) / W) * 2 - 1, mu = Math.sign(x) * x * x;
      // distance to the top along mu
      const b = r * mu, c = r * r - RT * RT, t = -b + Math.sqrt(Math.max(0, b * b - c));
      const n = 48, ds = t / n, od = [0, 0, 0];
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) * ds, rr = Math.sqrt(r * r + s * s + 2 * r * mu * s), d = dens(rr - RG);
        for (let q = 0; q < 3; q++) od[q] += (BR[q] * d[0] + EM * d[1] + BO[q] * d[2]) * ds;
      }
      const o = (j * W + i) * 4;
      for (let q = 0; q < 3; q++) data[o + q] = THREE.DataUtils.toHalfFloat(Math.exp(-od[q]));
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return tex;
}

// GLSL shared by the ground and the limb. Needs: uniform sampler2D uTrans; uniform vec3 uSun (unit, world = planet axes);
// uniform float uSunI (sun irradiance, scene units).
export const ATMOS_GLSL = /* glsl */ `
#define RG ${RG.toFixed(1)}
#define RT ${RT.toFixed(1)}
const vec3 BR = vec3(${BR.map((v) => v.toExponential(4)).join(', ')});
const float BM = ${BM.toExponential(4)}, EM = ${EM.toExponential(4)};
const vec3 BO = vec3(${BO.map((v) => v.toExponential(4)).join(', ')});
vec3 aDens(float h) { return vec3(exp(-h / 8.), exp(-h / 1.2), max(0., 1. - abs(h - 25.) / 15.)); }
vec3 aExt(vec3 d) { return BR * d.x + EM * d.y + BO * d.z; }
vec3 aTransTop(float r, float mu) {
  float h = clamp(r - RG, 0., RT - RG);
  return texture2D(uTrans, vec2(.5 + .5 * sign(mu) * sqrt(abs(mu)), sqrt(h / (RT - RG)))).rgb;
}
vec2 aSphere(vec3 o, vec3 d, float R) {
  float b = dot(o, d), c = dot(o, o) - R * R, D = b * b - c;
  if (D < 0.) return vec2(1e9, -1e9);
  D = sqrt(D); return vec2(-b - D, -b + D);
}
float aPhaseR(float c) { return .0596831 * (1. + c * c); }
float aPhaseM(float c) { const float g = .8, g2 = g * g; return .1193662 * ((1. - g2) * (1. + c * c)) / ((2. + g2) * pow(max(1. + g2 - 2. * g * c, 1e-4), 1.5)); }
// the planet's shadow: is the sun above this point's horizon (softened over ~0.5°)
float aSunVis(float r, float mus) { float muh = -sqrt(max(0., 1. - (RG * RG) / (r * r))); return smoothstep(muh - .012, muh + .006, mus); }
// sunlight arriving at a point (transmittance × planet shadow)
vec3 aSunAt(vec3 p) { float r = length(p), mus = dot(p, uSun) / r; return aTransTop(r, mus) * aSunVis(r, mus); }
// single scattering along o + d·t for t in [t0, t1]; T = the segment's transmittance
vec3 aScatter(vec3 o, vec3 d, float t0, float t1, const int N, out vec3 T) {
  float tc = clamp(-dot(o, d), t0, t1), La = tc - t0, Lb = t1 - tc, fa = La / max(La + Lb, 1e-6);
  vec3 od = vec3(0.), sR = vec3(0.), sM = vec3(0.);
  float cs = dot(d, uSun);
  for (int i = 0; i < N; i++) {
    float u = (float(i) + .5) / float(N), t, ds;
    if (u < fa) { float v = u / fa; t = tc - La * (1. - v) * (1. - v); ds = 2. * La * (1. - v) / (float(N) * fa); }
    else { float v = (u - fa) / max(1. - fa, 1e-6); t = tc + Lb * v * v; ds = 2. * Lb * v / (float(N) * max(1. - fa, 1e-6)); }
    vec3 p = o + d * t; float r = length(p); vec3 dn = aDens(r - RG), e = aExt(dn) * ds;
    vec3 w = exp(-(od + e * .5)) * aSunAt(p) * ds;
    sR += w * dn.x; sM += w * dn.y; od += e;
  }
  T = exp(-od);
  // (+ a small isotropic share: second-order light that keeps the twilight rim from going dead)
  return uSunI * (sR * BR * (aPhaseR(cs) + .012) + sM * BM * (aPhaseM(cs) + .006));
}
// CORVO's tactical look (the city's corvoTactical in src/sky.js, on display colours): dark cool steel, luminance kept
vec3 cvTac(vec3 s) {
  vec3 c = pow(s, vec3(2.2)); float L = dot(c, vec3(.2126, .7152, .0722));
  vec3 t = pow(.5 * L / (1. + .6 * L), 1.1) * vec3(.68, .87, 1.) + (c - L) * .035 + vec3(.00075, .00175, .0025);
  return pow(max(t, 0.), vec3(1. / 2.2));
}
vec3 aTone(vec3 c) {   // ACES fit (Narkowicz), then sRGB
  c = clamp((c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14), 0., 1.);
  return pow(c, vec3(1. / 2.2));
}
`;
