// The globe's Earth: a web-mercator quadtree of tiles bent onto the sphere, four streamed layers per tile, one shader.
//
//   imagery  EOX Sentinel-2 cloudless 2024 (the same tiles src/country.js drapes on Portugal: at the hand-over to the city the
//            ground is the same picture)                                                         own zoom, up to 14
//   relief   AWS Terrain Tiles (Terrarium) → a normal map + land/sea mask, built on the CPU once per DEM tile; the relief is
//            exaggerated at coarse zooms (a 40 km pixel averages the Andes flat) so mountains still catch a low sun       ≤ 9
//   lights   NASA Black Marble (VIIRS night lights, GIBS)                                                                  ≤ 8
//   clouds   NASA GIBS VIIRS NOAA-20 true colour of yesterday: real clouds (bright, grey pixels; snow and ice that the
//            cloudless picture also has are left out)                                                                     ≤ 6
// A coarser layer rides on an ancestor tile's texture (a sub-rectangle of it), so a deep tile costs one new image.
//
// Geometry: the scene's frame is Lisbon's local frame (x east, y up, z south, metres, the city's own axes), with the Earth's
// centre at (0, −R, 0): near Lisbon the globe and the city share coordinates, so the camera hands over without a jump. Each
// tile is a 32×32 grid (+ skirts) placed relative to its own centre (float32 stays exact), culled by frustum and horizon,
// refined while one of its texels would cover more than ~1.2 px, and drawn until all four children are ready (no holes).
// Past ±85.05° (where mercator ends) two caps of ice close the poles.
import * as THREE from 'three';
import { ATMOS_GLSL, RG, RT, transmittanceLUT } from './atmos.js';
import { $t } from '../i18n/index.js';

const R = RG * 1000;
export const IMG = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`;
const DEM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const LIT = (z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;
const CLD = (d, z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${d}/GoogleMapsCompatible_Level9/${z}/${y}/${x}.jpg`;
// the night pass's cloud mask (VIIRS clear-sky confidence, infrared: it sees clouds in the dark), and its palette
const CSK = (d, z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_Clear_Sky_Confidence_Night/default/${d}/GoogleMapsCompatible_Level7/${z}/${y}/${x}.png`;
const CSK_MAP = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/VIIRS_Clear_Sky_Confidence.xml';
export const EARTH_ATTRIB = $t('Sentinel-2 cloudless 2024 © EOX (Copernicus data); relief: AWS Terrain Tiles; lights: NASA Black Marble; clouds: NASA GIBS VIIRS NOAA-20');
const N = 32, ZMAX_IMG = 14, ZMAX_DEM = 9, ZMAX_LIT = 8, ZMAX_CLD = 6, Z0 = 2, MERC = 85.0511;

const x2lon = (x, z) => (x / 2 ** z) * 360 - 180;
const y2lat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
const D2R = Math.PI / 180;

// the local frame at the origin (lat0, lon0): ECEF → scene
export function makeFrame(lat0, lon0) {
  const p = lat0 * D2R, l = lon0 * D2R;
  const E = [-Math.sin(l), Math.cos(l), 0], Nn = [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)], U = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // a direction in ECEF → scene
  const dir = (v, out = new THREE.Vector3()) => out.set(dot(E, v), dot(U, v), -dot(Nn, v));
  // a geodetic point (spherical Earth) → scene, metres
  const pos = (lat, lon, h = 0, out = new THREE.Vector3()) => {
    const a = lat * D2R, b = lon * D2R, r = R + h, v = [r * Math.cos(a) * Math.cos(b), r * Math.cos(a) * Math.sin(b), r * Math.sin(a)];
    return dir(v, out).add(_c.set(0, -R, 0));
  };
  const _c = new THREE.Vector3();
  const center = new THREE.Vector3(0, -R, 0), axis = dir([0, 0, 1]);
  // scene → lat/lon/height
  const inv = (v) => {
    const x = v.x, y = v.y + R, z = v.z;   // relative to the centre, scene axes
    const ex = E[0] * x + U[0] * y - Nn[0] * z, ey = E[1] * x + U[1] * y - Nn[1] * z, ez = E[2] * x + U[2] * y - Nn[2] * z;
    const r = Math.hypot(ex, ey, ez);
    return { lat: Math.asin(ez / r) / D2R, lon: Math.atan2(ey, ex) / D2R, h: r - R };
  };
  // the local east/north/up at a geodetic point, in scene axes
  const enu = (lat, lon) => {
    const a = lat * D2R, b = lon * D2R;
    return { e: dir([-Math.sin(b), Math.cos(b), 0]), n: dir([-Math.sin(a) * Math.cos(b), -Math.sin(a) * Math.sin(b), Math.cos(a)]), u: dir([Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]) };
  };
  return { pos, inv, enu, dir, center, axis, R };
}

export function createEarth({ frame, mobile, invalidate, sun }) {
  const group = new THREE.Group(); group.name = 'globe-earth';
  const trans = transmittanceLUT();
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
  const none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); none.needsUpdate = true;   // (no clouds: neither pass)
  const flat = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); flat.needsUpdate = true;   // up, land
  const ice = new THREE.DataTexture(new Uint8Array([214, 222, 228, 255]), 1, 1); ice.colorSpace = THREE.SRGBColorSpace; ice.needsUpdate = true;
  const shared = {
    uTrans: { value: trans }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunI: { value: 22 }, uCamP: { value: new THREE.Vector3() },
    uAxis: { value: frame.axis.clone() }, uExposure: { value: 1 }, uGrade: { value: 1 }, uCloudK: { value: 1 }, uLightK: { value: 1 }, uTime: { value: 0 }, uTac: { value: 0 }, uCoastK: { value: 0 },
    // the colour match with the city's frame (src/globe/index.js match()): gains for land and water, around a point, by height
    uMatchL: { value: new THREE.Vector3(1, 1, 1) }, uMatchW: { value: new THREE.Vector3(1, 1, 1) }, uMatchBL: { value: new THREE.Vector3() }, uMatchBW: { value: new THREE.Vector3() }, uMatchC: { value: new THREE.Vector3() }, uMatchR: { value: new THREE.Vector2(25, 150) }, uMatchK: { value: 0 }, uProbe: { value: 0 },
  };

  // The air between the camera and the ground is solved per vertex (33×33 a tile, ~25k vertices for the whole globe instead
  // of ~250k+ pixels: measured 6 ms → see below on an Intel Arc iGPU at 1024×768). It varies slowly across the ground; where it
  // varies fast (towards the limb) the vertices crowd together on screen anyway.
  const vert = /* glsl */ `
uniform vec3 uTileP;   // the tile's centre in planet space, km (computed in double on the CPU)
uniform sampler2D uTrans; uniform vec3 uSun, uCamP; uniform float uSunI;
varying vec3 vP, vIns, vT; varying vec2 vUv;
${ATMOS_GLSL}
void main() {
  vUv = uv; vP = uTileP + position * .001;
  vec3 d = vP - uCamP; float t1 = length(d); d /= t1;
  vec2 ta = aSphere(uCamP, d, RT); float t0 = max(ta.x, 0.);
  vT = vec3(1.); vIns = vec3(0.);
#ifndef ATM_PX
  if (t0 < t1) vIns = aScatter(uCamP, d, t0, t1, 8, vT);
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;
  const frag = /* glsl */ `
uniform sampler2D uTrans, uMap, uNrm, uLit, uCld; uniform vec4 uMapBox;
uniform vec4 uNrmBox, uLitBox, uCldBox;
uniform vec3 uSun, uCamP, uAxis, uMatchL, uMatchW, uMatchBL, uMatchBW, uMatchC; uniform vec2 uMatchR; uniform float uSunI, uExposure, uGrade, uCloudK, uLightK, uCap, uTac, uCoastK, uMatchK, uProbe;
varying vec3 vP, vIns, vT; varying vec2 vUv;
${ATMOS_GLSL}
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
void main() {
  vec3 p = vP, up = normalize(p);
  vec3 east = normalize(cross(uAxis, up) + vec3(1e-6, 0., 0.)), north = cross(up, east);
  vec4 nm = texture2D(uNrm, uNrmBox.xy + vUv * uNrmBox.zw);
  vec3 nt = nm.rgb * 2. - 1.;
  float sea = uCap > .5 ? 0. : smoothstep(.6, .4, nm.a);
  vec3 n = normalize(east * nt.x + north * nt.y + up * max(nt.z, .05));
  n = normalize(mix(n, up, sea));
  // the ground's colour: graded like the city's far ground near Lisbon (contrast 0.6 about the local mean, warmer), plain
  // satellite colour from orbit
  vec2 mUv = uMapBox.xy + vUv * uMapBox.zw;   // (the tile's own picture, or a sub-rectangle of its parent's when its own can't be had)
  vec3 tex = texture2D(uMap, mUv).rgb;
  if (uGrade > 0.) { vec3 mn = textureLod(uMap, mUv, 4.5).rgb; tex = mix(tex, max(mn + (tex - mn) * .6, 0.) * vec3(.9, .93, .78), uGrade); }
  vec3 alb = lin(tex);
  vec3 d = normalize(p - uCamP);
  // sunlight here, the sky's light, the planet's shadow
  vec3 sunL = aSunAt(p * (RG + .05) / length(p)) * uSunI;
  float mus = dot(up, uSun);
  vec3 sky = uSunI * vec3(.035, .05, .085) * smoothstep(-.18, .25, mus);
  vec3 col = alb / 3.14159 * (sunL * max(dot(n, uSun), 0.) + sky);
  // the sea's glint (GGX, rough 0.2, Schlick)
  if (sea > 0.) {
    vec3 v = -d, h = normalize(v + uSun); float nh = max(dot(up, h), 0.), nl = max(dot(up, uSun), 0.), nv = max(dot(up, v), .02);
    float a2 = .04 * .04 * 4., dd = nh * nh * (a2 - 1.) + 1., D = a2 / (3.14159 * dd * dd);
    float F = .02 + .98 * pow(1. - max(dot(h, v), 0.), 5.), G = .5 / (nl * sqrt(nv * nv * (1. - a2) + a2) + nv * sqrt(nl * nl * (1. - a2) + a2) + 1e-4);
    col += sea * sunL * D * F * G * nl * .6;
  }
  // clouds, unmixed from yesterday's pass: observed = a·cloud + (1−a)·ground, with the ground known (the cloudless picture,
  // coarse) and a cloud ~0.85 bright. That gives a soft, translucent cover with the pass's own structure instead of a white
  // paint where anything bright was. Colourful or snow-bright ground is left alone. (Faded out close up, where the 2 km
  // pixels would show: src/globe/index.js.)
  // Where the day pass saw nothing (the polar night, in winter the whole Arctic) the night pass's infrared cloud mask stands in
  // (alpha: 1 − clear-sky confidence; 0 = no data).
  vec4 c4 = texture2D(uCld, uCldBox.xy + vUv * uCldBox.zw);
  vec3 cc = c4.rgb;
  float lo = min(cc.r, min(cc.g, cc.b)), hi = max(cc.r, max(cc.g, cc.b)), Lo = dot(cc, vec3(.3, .55, .15));
  vec3 base = textureLod(uMap, mUv, 3.).rgb; float Lb = dot(base, vec3(.3, .55, .15));
  float seen = smoothstep(.008, .02, lo);   // (the day pass has data here)
  float ca = clamp((Lo - Lb - .06) / max(.82 - Lb, .12), 0., 1.) * (1. - smoothstep(.07, .2, hi - lo)) * (1. - smoothstep(.45, .7, Lb)) * seen;
  ca = max(smoothstep(0., 1., ca), (1. - seen) * smoothstep(.55, .95, c4.a) * .8);
  ca *= uCloudK;
  cc = mix(vec3(.82), cc, seen);
  // (lit by the sun; on the night side a faint moonlit grey, so the cover stays readable all round the planet)
  vec3 cloud = mix(vec3(.9), lin(cc) * 1.15, .35) / 3.14159 * (sunL * (max(mus, 0.) * .85 + .15 * smoothstep(-.1, .2, mus)) + sky * 1.6 + uSunI * vec3(.0035, .0045, .0065));
  col = mix(col, cloud, ca);
  // city lights on the night side (dimmed through cloud): kept apart, so the tactical look greys the Earth but not them
  // (Black Marble is ~600 m a pixel: read through a cubic B-spline (4 bilinear taps) so a close view shows soft pools of
  // light, not squares; the curve keeps the cores and lets the faint spill go)
  float night = 1. - smoothstep(-.14, .04, mus);
  vec3 li = vec3(0.), lights = vec3(0.);
  vec2 luv = uLitBox.xy + vUv * uLitBox.zw, ldx = dFdx(luv), ldy = dFdy(luv);   // (derivatives outside the branch)
  if (night > 0. && uLightK > 0.) {
    vec2 ts = vec2(textureSize(uLit, 0)), q = luv * ts - .5, f = fract(q), i0 = q - f;
    vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
    vec2 s0 = w0 + w1, s1 = w2 + w3, o0 = (i0 - .5 + w1 / s0) / ts, o1 = (i0 + 1.5 + w3 / s1) / ts;
    li = (textureGrad(uLit, vec2(o0.x, o0.y), ldx, ldy).rgb * s0.x + textureGrad(uLit, vec2(o1.x, o0.y), ldx, ldy).rgb * s1.x) * s0.y
       + (textureGrad(uLit, vec2(o0.x, o1.y), ldx, ldy).rgb * s0.x + textureGrad(uLit, vec2(o1.x, o1.y), ldx, ldy).rgb * s1.x) * s1.y;
    // (by brightness only: Black Marble's dark ground is blue, which became a violet wash over the whole night side)
    float lv = max(dot(li, vec3(.35, .45, .2)) - .11, 0.) / .89;
    lights = pow(lv, 2.2 * 1.25) * vec3(1., .74, .46) * 2.6 * uLightK * night * (1. - .8 * ca);
  }
#ifdef ATM_PX
  vec3 T = vec3(1.), ins = vec3(0.); { float t1 = length(p - uCamP); vec2 ta = aSphere(uCamP, d, RT); float t0 = max(ta.x, 0.); if (t0 < t1) ins = aScatter(uCamP, d, t0, t1, 8, T); }
  col = col * T + ins; lights *= T;
#else
  col = col * vT + vIns; lights *= vT;
#endif
  vec3 c = aTone((col + lights) * uExposure);
  float land = nm.a, fl = fwidth(land);
  float coast = (1. - smoothstep(.0, 1.2, abs(land - .5) / max(fl, 1e-4))) * step(.02, fl) * (1. - uCap);
  if (uTac > .5) {
    // TÁTICA: the Earth as the city's tactical plate (src/sky.js corvoPlate) continued to the whole planet: an ink chart under
    // a fixed drafting light from the north-west (the same at noon and at night), relief as hillshade, the sea as a nautical
    // chart (deeper is darker), the shoreline as one line, clouds a faint veil.
    // The day/night line stays as information from orbit only; near the city the plate is time-free, like the city.
    vec3 Ld = normalize(east * -.46 + north * .49 + up * .74);
    vec3 nl = normalize(east * nt.x + north * nt.y + up * max(nt.z, .05));
    float lam = max(dot(nl, Ld), 0.), aL = dot(lin(tex), vec3(.2126, .7152, .0722)), green = smoothstep(.01, .06, tex.g - max(tex.r, tex.b) + .02);
    vec3 pl = mix(vec3(.0040, .0056, .0080), vec3(.0116, .0168, .0225), smoothstep(.02, .3, aL));   // #0D1115 → #1C232A by the ground's value
    pl = mix(pl, vec3(.0065, .0137, .0091), green * .8);                                             // vegetation recedes (#132019)
    pl *= .62 + .62 * lam;
    float dep = nm.r * nm.r * 8000.;   // (no isobath lines: João removed height/depth lines from TÁT, Dec 7)
    vec3 sea0 = mix(vec3(.0052, .0123, .0185), vec3(.0018, .0037, .0049), smoothstep(0., 4500., dep));   // #0F1D26 → #060B0F
    pl = mix(pl, sea0, sea * (1. - uCap));
    pl = mix(pl, vec3(.020, .025, .030), uCap);        // the ice caps: a step above the land
    pl = mix(pl, vec3(.030, .038, .046), ca * .55);    // clouds: a faint veil (weather stays readable, the chart stays dark)
    float far = (1. - exp(-length(p - uCamP) / 16.)) * .85 * (1. - smoothstep(30., 250., length(uCamP) - RG));
    pl = mix(pl, vec3(.0052, .0091, .0130), far);       // close to the city the far ground sinks into the horizon's ink (#101820)
    float nk = night * smoothstep(250., 2500., length(uCamP) - RG);
    pl *= 1. - .45 * nk;
    c = pow(max(pl, 0.), vec3(1. / 2.2)) + (aTone(lights * uExposure)) * .9;
    c = mix(c, vec3(.616, .698, .749), coast * uCoastK);   // shoreline #9DB2BF
  } else c = mix(c, vec3(.957, .957, .922), coast * uCoastK);
  if (uProbe > .5) { gl_FragColor = vec4(sea * (1. - uCap), 0., 0., 1.); return; }   // (the colour match's water mask)
  // matched to the city's frame around the city (measured per flight: src/globe/index.js match()); none from orbit
  float mk = uMatchK * (1. - smoothstep(uMatchR.x, uMatchR.y, length(p - uMatchC)));
  // (a gain, and a lift where the globe is darker than any gain reaches: at night the city glows and the picture is black)
  float sw = sea * (1. - uCap);
  if (mk > 0.) c = pow(pow(max(c, 0.), vec3(2.2)) * mix(vec3(1.), mix(uMatchL, uMatchW, sw), mk) + mix(uMatchBL, uMatchBW, sw) * mk, vec3(1. / 2.2));
  gl_FragColor = vec4(c, 1.);
}`;
  const ATM_PX = /[?&]gatm=px\b/.test(location.search);   // (?gatm=px: the air per pixel, for A/B checks)
  const mat = (map, nrm, nBox, lit, lBox, cld, cBox, tileP, cap = 0, mBox = new THREE.Vector4(0, 0, 1, 1)) => new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, defines: ATM_PX ? { ATM_PX: 1 } : {},
    uniforms: { ...shared, uMap: { value: map }, uMapBox: { value: mBox }, uNrm: { value: nrm }, uNrmBox: { value: nBox }, uLit: { value: lit }, uLitBox: { value: lBox }, uCld: { value: cld }, uCldBox: { value: cBox }, uTileP: { value: tileP }, uCap: { value: cap } },
  });

  // ─── image layers (shared between tiles: a coarse layer's tile serves all its descendants) ───
  const getImage = async (u) => {
    const r = await fetch(u, { mode: 'cors' });
    if (!r.ok) throw new Error(`${r.status}`);
    return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  };
  const cloudDay = (back) => { const d = new Date(Date.now() - back * 86400000); return d.toISOString().slice(0, 10); };
  let cloudBack = 1;   // yesterday; if GIBS hasn't the day yet, the day before
  const cache = new Map();   // key → Promise<{ tex, users }>
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  function texOf(kind, z, x, y) {
    const k = `${kind}/${z}/${x}/${y}`;
    if (!cache.has(k)) cache.set(k, (async () => {
      let tex;
      if (kind === 'dem') tex = await normalTex(z, x, y);
      else {
        let bmp;
        if (kind === 'cld') {
          try { bmp = await getImage(CLD(cloudDay(cloudBack), z, x, y)); } catch (e) { if (cloudBack === 1) { cloudBack = 2; bmp = await getImage(CLD(cloudDay(2), z, x, y)); } else throw e; }
          tex = await withMask(bmp, z, x, y);
        } else bmp = await getImage(kind === 'img' ? IMG(z, x, y) : LIT(z, x, y));
        if (!tex) tex = new THREE.Texture(bmp);
        tex.flipY = false; tex.colorSpace = THREE.NoColorSpace;   // (decoded by hand in the shader)
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = kind === 'img' ? 4 : 1;
        tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
      }
      return { tex, users: 0, k };
    })().catch((e) => { cache.delete(k); throw e; }));
    return cache.get(k);
  }
  // yesterday's day-pass picture (RGB) + the night pass's cloud mask in alpha (1 − clear-sky confidence; 0 where it has no data)
  let cskLut = null;
  const cskTable = () => (cskLut ||= fetch(CSK_MAP).then((r) => r.text()).then((t) => {
    const m = new Map();
    for (const e of t.matchAll(/rgb="(\d+),(\d+),(\d+)"[^>]*?value="\[([\d.]+),([\d.]+)\)"/g)) m.set((+e[1] << 16) | (+e[2] << 8) | +e[3], 1 - (+e[4] + +e[5]) / 2);
    return m;
  }).catch(() => new Map()));
  async function withMask(bmp, z, x, y) {
    cx.clearRect(0, 0, 256, 256); cx.drawImage(bmp, 0, 0, 256, 256); bmp.close?.();
    const im = cx.getImageData(0, 0, 256, 256), d = im.data;
    for (let i = 3; i < d.length; i += 4) d[i] = 0;
    try {
      const [mb, lut] = await Promise.all([getImage(CSK(cloudDay(cloudBack), z, x, y)), cskTable()]);
      const c2 = new OffscreenCanvas(256, 256).getContext('2d'); c2.imageSmoothingEnabled = false; c2.drawImage(mb, 0, 0, 256, 256); mb.close?.();
      const md = c2.getImageData(0, 0, 256, 256).data;
      for (let i = 0; i < d.length; i += 4) if (md[i + 3] > 127) { const v = lut.get((md[i] << 16) | (md[i + 1] << 8) | md[i + 2]); if (v != null) d[i + 3] = Math.round(v * 255); }
    } catch { /* no night mask: the day pass alone */ }
    const tex = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), 256, 256, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }
  // Terrarium heights → normals (east, north, up) + land mask in alpha. The relief is exaggerated where a pixel is coarse.
  const heights = new Map();
  async function normalTex(z, x, y) {
    const bmp = await getImage(DEM(z, x, y));
    cx.drawImage(bmp, 0, 0, 256, 256); bmp.close?.();
    const d = cx.getImageData(0, 0, 256, 256).data, h = new Float32Array(256 * 256);
    for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    heights.set(`${z}/${x}/${y}`, h);
    const lat = y2lat(y + 0.5, z), px = (2 * Math.PI * R * Math.cos(lat * D2R)) / (256 * 2 ** z);
    const ex = 1 + 0.5 * Math.log2(Math.max(1, px / 100)), out = new Uint8Array(256 * 256 * 4);
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const k = j * 256 + i, a = h[j * 256 + Math.max(0, i - 1)], b = h[j * 256 + Math.min(255, i + 1)], c = h[Math.max(0, j - 1) * 256 + i], e = h[Math.min(255, j + 1) * 256 + i];
      const land = h[k] > 0;
      const gx = land ? ((b - a) / (2 * px)) * ex : 0, gy = land ? ((c - e) / (2 * px)) * ex : 0;   // (north is up the image)
      const L = Math.hypot(gx, gy, 1);
      out[k * 4] = Math.round((-gx / L * 0.5 + 0.5) * 255); out[k * 4 + 1] = Math.round((-gy / L * 0.5 + 0.5) * 255); out[k * 4 + 2] = Math.round((1 / L * 0.5 + 0.5) * 255);
      if (!land) out[k * 4] = Math.round(Math.min(1, Math.sqrt(Math.max(0, -h[k]) / 8000)) * 255);   // the sea is flat: red carries its depth (√, to 8 km) for the chart
      out[k * 4 + 3] = land ? 255 : 0;
    }
    const tex = new THREE.DataTexture(out, 256, 256, THREE.RGBAFormat); tex.flipY = false;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
    return tex;
  }
  // a layer's texture for tile (z,x,y): its own, or an ancestor's sub-rectangle at the layer's maximum zoom
  function layerFor(kind, zmax, z, x, y) {
    const dz = Math.max(0, z - zmax), s = 2 ** dz, ax = Math.floor(x / s), ay = Math.floor(y / s);
    return { p: texOf(kind, z - dz, ax, ay), box: new THREE.Vector4((x - ax * s) / s, (y - ay * s) / s, 1 / s, 1 / s), key: `${z - dz}/${ax}/${ay}` };
  }
  const sampleH = (h, u, v) => {   // bilinear, u/v in DEM pixels
    const x = Math.max(0, Math.min(254.999, u - 0.5)), y = Math.max(0, Math.min(254.999, v - 0.5)), i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = j * 256 + i;
    return (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fy) + (h[k + 256] * (1 - fx) + h[k + 257] * fx) * fy;
  };

  // ─── tiles ───
  const tiles = new Map();
  const keyOf = (z, x, y) => `${z}/${x}/${y}`;
  const _v = new THREE.Vector3();
  function tileOf(z, x, y) {
    const k = keyOf(z, x, y);
    let t = tiles.get(k);
    if (!t) {
      const lat = y2lat(y + 0.5, z), lon = x2lon(x + 0.5, z), c = frame.pos(lat, lon, 0);
      // bounding sphere over the corners and edge midpoints
      let rad = 0;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]]) rad = Math.max(rad, frame.pos(y2lat(y + v, z), x2lon(x + u, z), 0, _v).distanceTo(c));
      const w = (2 * Math.PI * R * Math.cos(lat * D2R)) / 2 ** z;   // its width, m
      t = { z, x, y, k, c, rad: rad + 9000, size: w, up: frame.pos(lat, lon, 1000).sub(c).normalize(), ready: false, loading: false, fails: 0, used: 0 };
      tiles.set(k, t);
    }
    return t;
  }
  async function build(t) {
    const { z, x, y } = t;
    // (a picture that won't come (EOX refused or timed out twice) is stood in for by the parent's, so the tile still
    // becomes ready: one tile's failure must not hold a whole area at a coarser level, which is what got stuck blurry)
    const own = texOf('img', z, x, y), up = z > Z0 && t.fails >= 2 ? layerFor('img', z - 1, z, x, y) : null;
    const L = { img: { p: up ? own.catch(() => up.p) : own, box: null }, dem: layerFor('dem', ZMAX_DEM, z, x, y), lit: layerFor('lit', ZMAX_LIT, z, x, y), cld: layerFor('cld', ZMAX_CLD, z, x, y) };
    const [img, dem, lit, cld] = await Promise.all([L.img.p, L.dem.p, L.lit.p.catch(() => null), L.cld.p.catch(() => null)]);
    if (t.dead) return;
    // vertices: a grid in mercator, heights off the DEM (the sea flat at 0), skirts down the edges
    const H = heights.get(L.dem.key), b = L.dem.box, V = N + 1, n = V * V + 4 * V;
    const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, u = i / N, v = j / N;
      const lat = y2lat(y + v, z), lon = x2lon(x + u, z);
      const e = H ? Math.max(0, sampleH(H, (b.x + u * b.z) * 256, (b.y + v * b.w) * 256)) : 0;
      frame.pos(lat, lon, e, _v).sub(t.c);
      pos.set([_v.x, _v.y, _v.z], k * 3); uv.set([u, v], k * 2);
    }
    const idx = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * V + i, b2 = a + 1, c = a + V, d = c + 1; idx.push(a, c, b2, b2, c, d); }
    const drop = Math.max(300, t.size * 0.02);
    const edges = [[...Array(V).keys()].map((i) => i), [...Array(V).keys()].map((i) => N * V + i), [...Array(V).keys()].map((j) => j * V), [...Array(V).keys()].map((j) => j * V + N)];
    let o = V * V;
    for (const E of edges) {
      const base = o;
      for (const k of E) { pos.set([pos[k * 3] - t.up.x * drop, pos[k * 3 + 1] - t.up.y * drop, pos[k * 3 + 2] - t.up.z * drop], o * 3); uv.set(uv.subarray(k * 2, k * 2 + 2), o * 2); o++; }
      for (let q = 0; q < N; q++) idx.push(E[q], base + q, E[q + 1], E[q + 1], base + q, base + q + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    const tileP = t.c.clone().sub(frame.center).multiplyScalar(0.001);
    for (const l of [img, dem, lit, cld]) if (l) l.users++;
    const mBox = up && img.k !== `img/${z}/${x}/${y}` ? up.box : undefined;
    const m = mat(img.tex, dem.tex, L.dem.box, lit?.tex || black, L.lit.box, cld?.tex || none, L.cld.box, tileP, 0, mBox);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(t.c); mesh.updateMatrix(); mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; mesh.visible = false;
    mesh.name = `gt_${t.k}`;
    t.mesh = mesh; t.layers = [img, dem, lit, cld]; t.built = true;   // (ready once warm() has sent it to the GPU)
    group.add(mesh); fresh.push(t);
  }
  // the poles past mercator's edge: caps of ice
  for (const s of [1, -1]) {
    const rows = 6, cols = 96, pos = [], uv = [], idx = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const lat = s * (MERC - 0.02 + ((90 - MERC + 0.02) * j) / rows), lon = -180 + (360 * i) / cols;
      frame.pos(lat, lon, 0, _v); pos.push(_v.x, _v.y, _v.z); uv.push(0.5, 0.5);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1; if (s > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const tileP = frame.center.clone().multiplyScalar(-0.001);   // (positions are absolute: the "tile centre" is the scene origin)
    const cap = new THREE.Mesh(g, mat(ice, flat, new THREE.Vector4(0, 0, 1, 1), black, new THREE.Vector4(0, 0, 1, 1), none, new THREE.Vector4(0, 0, 1, 1), tileP, 1));
    cap.frustumCulled = false; cap.name = s > 0 ? 'gt_arctic' : 'gt_antarctic'; group.add(cap);
  }
  const roots = []; for (let y = 0; y < 2 ** Z0; y++) for (let x = 0; x < 2 ** Z0; x++) roots.push([x, y]);

  // ─── selection ───
  const queue = []; let inflight = 0, frameN = 0;
  // K: a tile splits once its texels exceed K screen pixels (João Dec 7: sharper from high up too: 1.15 → 0.7 on desktop,
  // about one zoom level more at every height; CAP grows to match)
  const MAXQ = mobile ? 8 : 16, K = mobile ? 1.2 : 0.7, CAP = mobile ? 340 : 960;
  const frustum = new THREE.Frustum(), _m = new THREE.Matrix4(), _s = new THREE.Sphere();
  let keepNow = false, applyNow = true, nowT = 0;   // (keep: a preload's tiles are loaded and kept for 30 s even while no frame shows them)
  const request = (t, pri) => { if (keepNow) pri += 1e9;   // (a preload's tiles wait behind everything the screen needs)
    if (!t.built && !t.loading && !(t.retryAt > nowT)) {   // (a failed tile is asked again after 2, 4, 8… s, never given up on)
      if (!t.queued) { t.queued = true; t.pri = pri; queue.push(t); } else t.pri = Math.min(t.pri, pri); } };   // (the most urgent need wins)
  const show = [];
  let cam = null, camR = 0, camD = new THREE.Vector3(), focal = 1000;
  function visible(t) {
    _s.center.copy(t.c); _s.radius = t.rad * 1.2;   // (a margin: the next tiles in are loaded before they come into view)
    if (!frustum.intersectsSphere(_s)) return false;
    // horizon: the tile's nearest point must not be wholly behind the limb (angle from the camera's nadir)
    const ang = Math.acos(THREE.MathUtils.clamp(_v.copy(t.c).sub(frame.center).normalize().dot(camD), -1, 1));
    return ang - t.rad / R < Math.acos(Math.min(1, R / camR)) + 0.02;
  }
  // The tiles a view needs, and what it shows meanwhile. The needed tiles (the finest each place calls for) are requested
  // all at once, nearest first, not one level after another (that was "loading many times": every level its own wait and
  // its own pop). Each place shows its needed tiles once ALL of them under a shown tile are ready, else that tile stays:
  // one swap, straight from what is on screen to the final detail, never a mix of levels over the same ground. A tile
  // splits above K px a texel and joins again only below 0.7 K, so small moves and zooms never flip it back and forth.
  // (look-ahead is bounded: at most LOOK levels below the finest ready tile above, so a big view (the horizon from close
  // up) never queues thousands at once; a far jump refines in at most a couple of steps)
  const LOOK = 2;
  function visit(t, out, rz = -1) {
    t.used = frameN; if (keepNow) t.keep = nowT + 30000;
    if (!visible(t)) return true;
    const d = Math.max(1, cam.position.distanceTo(t.c) - t.rad * 0.7), px = (t.size / 256) * focal / d;
    const split = t.z < ZMAX_IMG && px > (t.split ? K * 0.7 : K);
    if (!keepNow && applyNow) t.split = split;   // (the hysteresis remembers the screen's view only: a preload's camera must not reset it)
    t.splitNow = split;
    if (t.ready) rz = t.z;
    if (t.splitNow && !t.ready && rz >= 0 && t.z - rz >= LOOK) { request(t, d * 1e-3); return false; }
    if (t.splitNow) {
      const sub = []; let ok = true;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) ok = visit(tileOf(t.z + 1, t.x * 2 + i, t.y * 2 + j), sub, rz) && ok;
      if (ok) { for (const c of sub) out.push(c); return true; }
      if (t.ready) { out.push(t); return true; }
      request(t, t.z === Z0 ? -1 : 1e7 + t.z * 1e5 + d * 1e-3);   // (the roots before anything: the whole planet, coarse)   // (a stand-in: only where nothing above is ready yet, coarse first)
      return false;
    }
    if (t.ready) { out.push(t); return true; }
    request(t, t.z === Z0 ? -1 : d * 1e-3);   // (needed detail: nearest first)
    return false;
  }
  function pump() {
    if (!queue.length || inflight >= MAXQ) return;
    queue.sort((a, b) => a.pri - b.pri);
    while (queue.length && inflight < MAXQ) {
      const t = queue.shift(); t.queued = false;
      if (t.built || t.loading || (frameN - t.used > 3 && t.z > Z0 && !(t.keep >= nowT))) continue;
      t.loading = true; inflight++;
      build(t).catch((e) => { t.fails++; t.retryAt = performance.now() + Math.min(30000, 1000 * 2 ** t.fails); if (t.fails === 4) console.warn('globe tile', t.k, e.message); }).finally(() => { t.loading = false; inflight--; pump(); });
    }
  }
  function release(l) { if (l && --l.users <= 0) { l.tex.image?.close?.(); l.tex.dispose(); cache.delete(l.k); if (l.k.startsWith('dem/')) heights.delete(l.k.slice(4)); } }
  function evict() {
    if (tiles.size < CAP) return;
    // (never a tile the view touched in the last ~2 s: those are the children waiting for their siblings before they show;
    // dropping them was the endless fuzzy flicker. A preload's keep holds only while the budget has room for it.)
    const over = tiles.size > CAP * 1.4;
    const old = [...tiles.values()].filter((t) => t.built && !t.mesh.visible && t.z > Z0 && frameN - t.used > 120 && (over || !(t.keep >= nowT))).sort((a, b) => a.used - b.used);
    for (const t of old.slice(0, tiles.size - CAP * 0.8)) {
      group.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.dispose();
      for (const l of t.layers) release(l);
      tiles.delete(t.k); t.dead = true;
    }
    for (const [k, t] of tiles) if (!t.built && !t.loading && frameN - t.used > 600) tiles.delete(k);
  }
  // pull the tiles a view needs (also used to preload the hand-over view before the city leaves the screen)
  let lastKey = '';
  function update(camera, f, apply = true, keep = false) {
    frameN++; cam = camera; focal = f; keepNow = keep; applyNow = apply; nowT = performance.now();
    camera.updateMatrixWorld();
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(_m);
    camR = camera.position.distanceTo(frame.center); camD.copy(camera.position).sub(frame.center).normalize();
    show.length = 0;
    let complete = true;
    for (const [x, y] of roots) complete = visit(tileOf(Z0, x, y), show) && complete;
    keepNow = false;
    pump();
    if (frameN % 90 === 0) evict();
    if (!apply) return complete && !queue.some((t) => frameN - t.used <= 1) && inflight === 0;
    const key = show.map((t) => t.k).join();
    if (key !== lastKey) { lastKey = key; for (const t of tiles.values()) if (t.mesh) t.mesh.visible = false; for (const t of show) t.mesh.visible = true; }
    shared.uCamP.value.copy(camera.position).sub(frame.center).multiplyScalar(0.001);
    return complete;
  }
  // Send built tiles to the GPU a few at a time (geometry buffers + textures + mip-maps), drawn into a 1×1 target: a tile's
  // first real frame then uploads nothing. (Measured on an Intel Arc: the first globe frame of a flight uploaded ~70 tiles at
  // once, 215 buffers, ~400 ms; ~3 ms of GPU a tile.) A tile counts as ready only once warmed, so the view refines at a
  // steady 2 tiles a frame instead of in bursts.
  const fresh = [], warmScene = new THREE.Scene(), warmCam = new THREE.PerspectiveCamera();
  let warmRT = null;
  function warm(renderer, n) {
    if (!fresh.length) return 0;
    const batch = [];
    if (fresh.length > n) fresh.sort((a, b) => b.used - a.used);   // (what the view needs now first)
    while (fresh.length && batch.length < n) { const t = fresh.shift(); if (!t.dead && t.mesh) batch.push(t); }
    if (!batch.length) return 0;
    warmRT ||= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    const vis = batch.map((t) => t.mesh.visible);
    for (const t of batch) { t.mesh.visible = true; warmScene.add(t.mesh); }
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(warmRT); renderer.render(warmScene, warmCam); renderer.setRenderTarget(prev);
    batch.forEach((t, i) => { t.mesh.visible = vis[i]; group.add(t.mesh); t.ready = true; });
    invalidate();
    return batch.length;
  }
  // is the view (as last updated) fully refined? (nothing it needs still loading)
  const settled = () => inflight === 0 && !queue.some((t) => frameN - t.used <= 1) && !fresh.some((t) => frameN - t.used <= 1);
  const stats = () => ({ tiles: tiles.size, shown: show.length, loading: inflight, queued: queue.length, maxZ: Math.max(0, ...show.map((t) => t.z)), cache: cache.size });
    return { group, update, settled, stats, uniforms: shared, trans, warm };
}

// the limb: a shell at the top of the atmosphere, drawn where the view ray misses the planet
export function createSky({ frame, earthUniforms }) {
  const g = new THREE.SphereGeometry(RT * 1000, 96, 64);
  const m = new THREE.ShaderMaterial({
    uniforms: earthUniforms,
    vertexShader: /* glsl */ `
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
uniform sampler2D uTrans; uniform vec3 uSun, uCamP; uniform float uSunI, uExposure, uTac;
uniform vec3 uCenter;
varying vec3 vW;
${ATMOS_GLSL}
void main() {
  vec3 d = normalize(vW - uCenter - uCamP * 1000.);
  vec2 tg = aSphere(uCamP, d, RG);
  if (tg.y > 0. && tg.x > 0.) discard;   // the ground draws its own air
  vec2 ta = aSphere(uCamP, d, RT);
  float t0 = max(ta.x, 0.), t1 = ta.y;
  if (t1 <= t0) discard;
  vec3 T; vec3 L = aScatter(uCamP, d, t0, t1, 12, T);
  // the sun's disc, seen through the air
  float cs = dot(d, uSun); L += T * uSunI * 60. * smoothstep(.99996, .99999, cs);
  vec3 c = aTone(L * uExposure);
  if (uTac > .5) c = cvTac(c);
  float a = 1. - dot(T, vec3(.3333));
  gl_FragColor = vec4(c, max(a, max(c.r, max(c.g, c.b))));
}`,
    side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  m.uniforms = { ...earthUniforms, uCenter: { value: frame.center.clone() } };
  const mesh = new THREE.Mesh(g, m); mesh.position.copy(frame.center); mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.name = 'globe-sky';
  return mesh;
}

// stars: a fixed random sky with a real magnitude distribution (many faint, few bright), drawn at infinity
export function createStars(count = 4200) {
  const pos = new Float32Array(count * 3), mag = new Float32Array(count), tint = new Float32Array(count);
  let s = 1234567;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    // a faint band of the galaxy: a third of the stars crowd towards a great circle
    let x = r * Math.cos(a), y = u, z = r * Math.sin(a);
    if (i % 3 === 0) { const k = 0.18 * (rnd() - 0.5); const v = new THREE.Vector3(x, k, z).normalize(); x = v.x; y = v.y * 0.9 + 0.3 * v.z; z = v.z * 0.95 - 0.3 * v.y; }
    pos.set([x, y, z], i * 3);
    mag[i] = Math.pow(rnd(), 3.2); tint[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aMag', new THREE.BufferAttribute(mag, 1)); g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
attribute float aMag, aTint; uniform float uPx; varying float vB; varying vec3 vC;
void main() {
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; gl_Position.z = p.w * .99999;
  vB = .25 + 1.6 * aMag; gl_PointSize = (1.1 + 2.2 * aMag) * uPx;
  vC = mix(vec3(.75, .85, 1.), vec3(1., .88, .72), aTint);
}`,
    fragmentShader: /* glsl */ `
uniform float uFade; varying float vB; varying vec3 vC;
void main() { vec2 q = gl_PointCoord - .5; float a = smoothstep(.5, .1, length(q)); gl_FragColor = vec4(vC * vB * a * uFade, 1.); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = -1; pts.name = 'globe-stars';
  return pts;
}

// The Sun from space: its disc (0.53°, white) with the glare a camera sees round it, drawn at infinity like the stars, so the
// Earth (nearer, depth-tested) hides it behind the limb. From inside the air the sky shell draws the disc itself: this
// fades in above the atmosphere. In TÁTICA a plain cream disc with a faint ring, no glare.
export function createSun(earthUniforms) {
  const R = 7 * Math.PI / 180;   // the quad's half-size: 7° of sky (the wide glare)
  const m = new THREE.ShaderMaterial({
    uniforms: { uSun: earthUniforms.uSun, uTac: earthUniforms.uTac, uFade: { value: 0 }, uT: { value: Math.tan(R) } },
    vertexShader: /* glsl */ `
uniform vec3 uSun; uniform float uT; varying vec2 vQ;
void main() {
  vQ = position.xy;
  vec3 dv = mat3(viewMatrix) * uSun;
  vec4 p = projectionMatrix * vec4(dv, 1.);
  p.xy += position.xy * uT * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * p.w;
  gl_Position = p; gl_Position.z = p.w * .99998;
}`,
    fragmentShader: /* glsl */ `
uniform float uFade, uTac; varying vec2 vQ;
void main() {
  float a = length(vQ) * 7.;   // degrees from the Sun's centre
  float disc = smoothstep(.3, .24, a);
  vec3 c;
  if (uTac > .5) c = vec3(.96, .96, .92) * (disc + .06 * exp(-a / .9));
  else c = vec3(1., .97, .9) * (disc * 1.4 + .55 * exp(-a / .35) + .16 * exp(-a / 1.6) + .05 * exp(-a / 4.5));
  c *= uFade * smoothstep(7., 5.5, a);
  if (max(c.r, max(c.g, c.b)) < .002) discard;
  gl_FragColor = vec4(c, 1.);
}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; q.renderOrder = 6; q.name = 'globe-sun';
  return q;
}
