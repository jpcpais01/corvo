// CORVO · Globo · Space (stage VI): who is in orbit, what is overhead, and what goes up next.
//
//   Satellites   every active object in the public catalogue (CelesTrak GP + SATCAT: ~15k), propagated with SGP4 in a worker
//                every 2 s and carried forward on the GPU in between. Coloured by what it is: military (CelesTrak's curated
//                military group + known military series), imaging/ISR (the city's Órbitas sensor table: optical, radar),
//                navigation (GPS, GLONASS, Galileo, BeiDou, QZSS, NavIC), megaconstellations (Starlink, OneWeb, Kuiper,
//                Qianfan, Guowang), other communications, weather, crewed stations, other. Dimmed while in Earth's shadow
//                (an optical sensor there can still image the ground; a ground telescope cannot see the satellite).
//                Select one: its orbit in space, its ground track, its footprint (where it is above 10° of elevation),
//                and its next pass over the watch point.
//   Overhead     the watch point (the city in view, or the globe's centre): every satellite above 10° now, by kind, a sightline
//                to each military / imaging / crewed one, and the next 6 h of their passes.
//   GEO watch    pairs of geostationary satellites closer than 60 km where one is military or a known inspector (Luch/Olymp-K,
//                TJS, Shijian, USA GSSAP): rendezvous-and-proximity operations show up like this. Public elements are good to a
//                few km at GEO: under ~10 km means "co-located", not a measured distance.
//   Launches     the launch schedule (The Space Devs Launch Library 2) with live countdowns, provider, rocket, mission and
//                target orbit; military / classified missions in amber. The ascent and first orbit are ESTIMATED from the pad
//                and the target orbit (inclination guessed from the orbit class; azimuth chosen within the site's range-safety
//                corridor): a guide to where it goes, not a published trajectory.
// Honest limits: classified satellites are missing or stale in public catalogues; ownership is the catalogue's (the launching
// state or operator), not the user; nothing here is tracking data, only published orbital elements.
import * as THREE from 'three';
import { $t, LOC, DP } from '../i18n/index.js';
import { sensorOf, KIND_PT } from '../intel/deep/sensors.js';

const D2R = Math.PI / 180, RE = 6371, WE = 7.2921159e-5;
// kinds: index = attribute aCat
const K = ['mil', 'eo', 'gnss', 'stn', 'sl', 'mega', 'com', 'wx', 'oth'];
const KC = { mil: '#E8A93A', eo: '#C9A2FF', gnss: '#7FE7FF', stn: '#F4F4EB', sl: '#5E7684', mega: '#7C93A3', com: '#9DB2BF', wx: '#79B8A8', oth: '#62747F' };
const KS = { mil: 3.6, eo: 3.2, gnss: 3.4, stn: 6, sl: 1.7, mega: 2, com: 2.6, wx: 2.8, oth: 2.1 };
const KL = { mil: $t('Military'), eo: $t('Imaging / ISR'), gnss: $t('Navigation'), stn: $t('Crewed stations'), sl: 'Starlink', mega: $t('Other megaconstellations'), com: $t('Communications'), wx: $t('Weather'), oth: $t('Science / other') };
const KLS = { mil: $t('MILITARY'), eo: $t('IMAGING'), gnss: 'GNSS', stn: $t('CREWED'), sl: 'STARLINK', mega: $t('MEGA'), com: $t('COMMS'), wx: $t('WEATHER'), oth: $t('OTHER') };
const OWN = { US: $t('United States'), PRC: $t('China'), CIS: $t('Russia'), UK: $t('United Kingdom'), FR: $t('France'), JPN: $t('Japan'), IND: $t('India'), ESA: 'ESA', GER: $t('Germany'),
  IT: $t('Italy'), CA: $t('Canada'), ISRA: $t('Israel'), SKOR: $t('South Korea'), NKOR: $t('North Korea'), IRAN: $t('Iran'), TURK: $t('Turkey'), UAE: $t('UAE'), SAUD: $t('Saudi Arabia'),
  SPN: $t('Spain'), POR: $t('Portugal'), ARGN: $t('Argentina'), BRAZ: $t('Brazil'), AUS: $t('Australia'), SES: 'SES', ITSO: 'Intelsat', EUME: 'EUMETSAT', EUTE: 'Eutelsat', GLOB: 'Globalstar',
  ORB: 'Orbcomm', O3B: 'O3b (SES)', IRID: 'Iridium', AB: 'Arabsat', LUXE: $t('Luxembourg'), NETH: $t('Netherlands'), FIN: $t('Finland'), TWN: $t('Taiwan'), KAZ: $t('Kazakhstan'), INDO: $t('Indonesia'),
  SING: $t('Singapore'), THAI: $t('Thailand'), MEX: $t('Mexico'), EGYP: $t('Egypt'), ALG: $t('Algeria'), PAKI: $t('Pakistan'), NOR: $t('Norway'), SWE: $t('Sweden'), SWTZ: $t('Switzerland'),
  DEN: $t('Denmark'), BEL: $t('Belgium'), AUT: $t('Austria'), POL: $t('Poland'), LTU: $t('Lithuania'), UKR: $t('Ukraine'), ISS: $t('ISS partners'), NZ: $t('New Zealand'), CHLE: $t('Chile'),
  PER: $t('Peru'), VTNM: $t('Vietnam'), MALA: $t('Malaysia'), PHIL: $t('Philippines'), BGD: $t('Bangladesh'), NIG: $t('Nigeria'), SAFR: $t('South Africa'), QAT: $t('Qatar'), GREC: $t('Greece'), CZE: $t('Czechia'), ROC: $t('Taiwan'), TBD: $t('Unknown') };
const own = (c) => OWN[c] || c || '—';

// ─── what a satellite is (name, owner, catalogue groups) ───
const RE_STN = /^(ISS|CSS|TIANHE|WENTIAN|MENGTIAN|SHENZHOU|TIANZHOU|CREW DRAGON|DRAGON|CYGNUS|PROGRESS|SOYUZ|STARLINER|HTV|AXIOM|HAVEN)/;
const RE_GNSS = /^(NAVSTAR|GPS |GSAT0|GALILEO|BEIDOU|QZS|IRNSS|NVS-|GLONASS)/;
const RE_MIL = /^(USA \d|NROL|YAOGAN|TJS|SHIYAN|SHIJIAN|OFEQ|OFEK|CSO|HELIOS|SAR-LUPE|SARAH|SYRACUSE|SKYNET|WGS|MUOS|AEHF|SBIRS|DSP |MILSTAR|LUCH|OLYMP|KOSMOS|COSMOS|GSSAP|XTJS|KONDOR|BARS|PERSONA|LOTOS|TUNDRA|GONETS|MERIDIAN|BLAGOVEST|RODNIK|GOKTURK|SICRAL|COMSATBW|SPAINSAT|ATHENA-FIDUS|CERES|ELISA|PRAETORIAN|STPSAT|X-37|OTV|DMSP|TRANCHE|SDA|YUNHAI|TIANHUI|LKW|NAOS)/;
const RE_INSPECT = /^(LUCH|OLYMP|TJS|SHIJIAN|USA (270|271|283|324|325)|GSSAP)/;
const RE_ISR = /^(HAWK|IRIDE|PIESAT|GRUS|ICEYE|UMBRA|CAPELLA|SKYSAT|BLACKSKY|PELICAN|LEGION|WORLDVIEW|SUPERVIEW|JILIN|GAOFEN|SATELLOGIC|NUSAT)/;
const RE_WX = /^(TIANMU|GOES|METEOSAT|MTG|HIMAWARI|FENGYUN|ELEKTRO|NOAA |METOP|GK-2|INSAT-3D|ARKTIKA-M|COSMIC|METEOR-M|JPSS|SUOMI NPP|DMSP)/;
const RE_COM = /^(IRIDIUM|GLOBALSTAR|ORBCOMM|INTELSAT|IS-|SES|O3B|EUTELSAT|ASTRA|INMARSAT|VIASAT|ECHOSTAR|DIRECTV|SIRIUS|XM-|TELSTAR|HISPASAT|ARABSAT|YAMAL|EXPRESS|CHINASAT|ZHONGXING|APSTAR|ASIASAT|THAICOM|NILESAT|TURKSAT|AMAZONAS|SKY|GALAXY|TDRS|AST |BLUEBIRD|LYNK|SWARM|SPACEBEE|HYLAS|KA-SAT|KINEIS|JCSAT|SUPERBIRD|BSAT|MEASAT|NSS-|ABS-|AMC-|ANIK|NIMIQ|EUTE|AL YAH|YAHSAT|THURAYA|EKSPRESS|TIANLIAN|TIANTONG)/;
const MEGA = [[/^STARLINK/, 'Starlink', 'sl'], [/^ONEWEB/, 'OneWeb', 'mega'], [/^(KUIPER|AMAZON)/, 'Kuiper', 'mega'], [/^(QIANFAN|QIANSAN|G60|SPACESAIL)/, 'Qianfan', 'mega'], [/^(GUOWANG|SATNET|HULIANWANG)/, 'Guowang', 'mega']];
// families whose orbits are worth drawing together (≤ ~200 satellites)
const FAM = [[/^NAVSTAR|^GPS /, 'GPS'], [/^GSAT0|^GALILEO/, 'Galileo'], [/^BEIDOU/, 'BeiDou'], [/^QZS/, 'QZSS'], [/^IRNSS|^NVS-/, 'NavIC'], [/^IRIDIUM/, 'Iridium'], [/^ONEWEB/, 'OneWeb'],
  [/^GLOBALSTAR/, 'Globalstar'], [/^O3B/, 'O3b'], [/^(SENTINEL)/, 'Sentinel'], [/^(WORLDVIEW|LEGION)/, 'Maxar'], [/^(ICEYE)/, 'ICEYE'], [/^CAPELLA/, 'Capella'], [/^YAOGAN/, 'Yaogan'], [/^(TJS|XTJS)/, 'TJS'],
  [/^(LUCH|OLYMP)/, 'Luch / Olymp-K'], [/^SKYSAT/, 'SkySat'], [/^(FLOCK|SUPERDOVE)/, 'Planet Dove'], [/^KUIPER/, 'Kuiper']];
function classify(r) {
  const [, name, o, , f, , n] = r, s = sensorOf(name);
  let cat, fam = '', sen = s;
  const mg = MEGA.find((m) => m[0].test(name));
  if (f & 4 || RE_STN.test(name)) cat = 'stn';
  else if (f & 2 || RE_GNSS.test(name) || (o === 'CIS' && /^COSMOS/.test(name) && n > 2 && n < 2.3)) cat = 'gnss';   // (GLONASS fly as Cosmos at ~2.13 rev/day)
  else if (f & 1 || RE_MIL.test(name) || s?.kind === 'mil') cat = 'mil';
  else if (mg) { cat = mg[2]; fam = mg[1]; }
  else if ((s && (s.kind === 'opt' || s.kind === 'sar')) || RE_ISR.test(name)) cat = 'eo';
  else if ((s && (s.kind === 'wide' || s.kind === 'dnb')) || RE_WX.test(name)) cat = 'wx';
  else if (RE_COM.test(name) || (n > 0.9 && n < 1.1)) cat = 'com';
  else cat = 'oth';
  if (!fam) fam = FAM.find((m) => m[0].test(name))?.[1] || (cat === 'gnss' && o === 'CIS' ? 'GLONASS' : '');
  return { cat, fam, sen, insp: RE_INSPECT.test(name) };
}
function orbitClass(n, e, i) {
  if (e > 0.25) return n > 1.9 && n < 2.1 ? $t('HEO · Molniya') : $t('HEO');
  if (n > 0.95 && n < 1.05) return e < 0.01 && i < 3 ? 'GEO' : $t('GSO (inclined)');
  if (n >= 11.25) return Math.abs(i - 98) < 2 ? $t('LEO · sun-synchronous') : 'LEO';
  return 'MEO';
}
const res = (r) => (r ? String(r).replace(/(\d),(\d)/g, `$1${DP}$2`) : '');   // (sensors.js writes decimals the Portuguese way)
const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

export function createSpace({ frame, gcam, group, invalidate, esc, fmt, ago, home }) {
  const layers = {
    sats: { label: $t('Satellites'), src: $t('CelesTrak GP + SATCAT (public NORAD catalogue) · SGP4'), fresh: 'live', def: true, tab: 6 },
    launches: { label: $t('Launches'), src: $t('The Space Devs Launch Library 2'), fresh: 'sched', def: true, tab: 6 },
  };
  const FRESH = { sched: $t('SCHEDULE') };
  let host = null, tab = 1, L = null;
  const D = { rows: [], info: [], t: 0, n: 0, launches: [], lt: 0, lsrc: '' };
  const st = (k, s) => host?.setState(k, s);

  // ─── ECEF (km) → scene: one matrix for every orbital object ───
  const sg = new THREE.Group(); sg.name = 'globe-space'; sg.matrixAutoUpdate = false; group.add(sg);
  {
    const ex = frame.dir([1, 0, 0]), ey = frame.dir([0, 1, 0]), ez = frame.dir([0, 0, 1]), c = frame.center;
    sg.matrix.set(ex.x * 1e3, ey.x * 1e3, ez.x * 1e3, c.x, ex.y * 1e3, ey.y * 1e3, ez.y * 1e3, c.y, ex.z * 1e3, ey.z * 1e3, ez.z * 1e3, c.z, 0, 0, 0, 1);
    sg.matrixWorldNeedsUpdate = true;
  }
  const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _sun = new THREE.Vector3(0, 1, 0);
  const sceneOf = (x, y, z, out = _v) => out.set(x, y, z).applyMatrix4(sg.matrix);
  const ecef = (lat, lon, h = 0) => { const a = lat * D2R, b = lon * D2R, r = RE + h; return [r * Math.cos(a) * Math.cos(b), r * Math.cos(a) * Math.sin(b), r * Math.sin(a)]; };
  const geod = (x, y, z) => { const r = Math.hypot(x, y, z); return { lat: Math.asin(z / r) / D2R, lon: Math.atan2(y, x) / D2R, h: r - RE }; };

  // ─── points ───
  const pts = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: { uDt: { value: 0 }, uPx: { value: 1 }, uK: { value: 1 }, uSel: { value: -1 }, uHi: { value: -1 }, uFaint: { value: 1 }, uOut: { value: 0 }, uSun: { value: _sun }, uC: { value: frame.center.clone() }, uR: { value: frame.R } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
attribute vec3 aVel; attribute vec4 aC; attribute float aCat, aId;
uniform float uDt, uPx, uK, uSel, uHi, uFaint, uOut, uR; uniform vec3 uSun, uC;
varying vec4 vC; varying float vSel;
void main() {
  if (dot(position, position) < 1.) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; return; }
  vec4 wp = modelMatrix * vec4(position + aVel * uDt, 1.);
  vec3 rc = wp.xyz - uC; float d = dot(rc, uSun);
  float lit = d < 0. && length(rc - d * uSun) < uR ? 0.32 : 1.;
  vSel = abs(aId - uSel) < .5 ? 1. : 0.;
  float hi = uHi < -.5 || abs(aCat - uHi) < .5 ? 1. : 0.13;
  if (uOut > .5 && abs(aCat - 4.) < .5 && vSel < .5) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; return; }   // (Starlink's 9k only on the space stage)
  vC = vec4(aC.rgb * mix(.7, 1., lit), lit * hi * uFaint);
  gl_PointSize = max(vSel * 22., aC.a * uPx * uK * (hi > .5 ? 1. : .8));
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: /* glsl */ `
varying vec4 vC; varying float vSel;
void main() {
  float r = length(gl_PointCoord - .5) * 2.;
  if (vSel > .5) { float ring = smoothstep(.16, 0., abs(r - .78)) + smoothstep(.3, .14, r); if (ring < .01) discard; gl_FragColor = vec4(vC.rgb, max(vC.a, .9) * ring); return; }
  if (r > 1.) discard;
  gl_FragColor = vec4(vC.rgb, vC.a * smoothstep(1., .45, r));
}`,
  }));
  pts.name = 'g-sats'; pts.frustumCulled = false; pts.renderOrder = 7; pts.visible = false; sg.add(pts);

  // lines (orbit, ground track, footprint, sightlines, launch paths): ECEF km, per-vertex colour
  const vtx = 'attribute vec4 aC; varying vec4 vC; void main() { vC = aC; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
  const frg = 'uniform float uA; varying vec4 vC; void main() { gl_FragColor = vec4(vC.rgb, vC.a * uA); }';
  const lineObj = (name, order) => { const o = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ uniforms: { uA: { value: 1 } }, vertexShader: vtx, fragmentShader: frg, transparent: true, depthWrite: false })); o.name = name; o.frustumCulled = false; o.renderOrder = order; o.visible = false; sg.add(o); return o; };
  const selLines = lineObj('g-sat-sel', 6), famLines = lineObj('g-sat-fam', 5), watchLines = lineObj('g-sat-watch', 6), launchLines = lineObj('g-launch', 6);
  function setSeg(o, P, C) { const g = o.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(C, 4)); g.computeBoundingSphere(); }
  // a polyline (flat [x,y,z,…] ECEF km) → segments; dash: draw every other segment
  function poly(P, C, a, col, dash = 0, from = 0, to = Infinity) {
    const n = a.length / 3;
    for (let j = Math.max(1, from); j < Math.min(n, to); j++) {
      if (dash && j % (2 * dash) >= dash) continue;
      const k = (j - 1) * 3; if (!a[k] && !a[k + 1] && !a[k + 2]) continue; if (!a[k + 3] && !a[k + 4] && !a[k + 5]) continue;
      P.push(a[k], a[k + 1], a[k + 2], a[k + 3], a[k + 4], a[k + 5]); C.push(...col, ...col);
    }
  }
  const circle = (lat, lon, radDeg, h, n = 72) => {   // small circle on the sphere at height h, ECEF km
    const out = [], p = lat * D2R, r = radDeg * D2R;
    for (let k = 0; k <= n; k++) {
      const t = (k / n) * 2 * Math.PI, p2 = Math.asin(Math.sin(p) * Math.cos(r) + Math.cos(p) * Math.sin(r) * Math.cos(t));
      const l2 = lon * D2R + Math.atan2(Math.sin(t) * Math.sin(r) * Math.cos(p), Math.cos(r) - Math.sin(p) * Math.sin(p2));
      out.push(...ecef(p2 / D2R, l2 / D2R, h));
    }
    return out;
  };

  // ─── worker ───
  let wk = null, pos = null, vel = null, posT = 0, busy = false, ready = false, lastTick = 0;
  const pend = new Map(); let reqN = 0;
  function startWorker() {
    wk = new Worker(new URL('./space.worker.js', import.meta.url), { type: 'module' });
    wk.onmessage = ({ data: m }) => {
      if (m.k === 'init') { ready = true; st('sats', { state: 'ok', t: D.t, n: m.ok, note: $t`${fmt(m.ok)} satellites propagated` }); tick(); }
      else if (m.k === 'tick') { busy = false; pos = m.pos; vel = m.vel; posT = m.t; upload(); afterTick(); invalidate(); }
      else if (m.k === 'orbit') onOrbit(m);
      else if (m.k === 'pass') { const f = pend.get(m.id); pend.delete(m.id); f?.(m.out); }
    };
    wk.onerror = (e) => { st('sats', { state: 'err', note: e.message }); };
  }
  const ask = (msg) => new Promise((res) => { const id = ++reqN; pend.set(id, res); wk.postMessage({ ...msg, k: 'pass', id }); });
  function tick() { if (!ready || busy) return; busy = true; lastTick = Date.now(); wk.postMessage({ k: 'tick', t: Date.now() + 300 }); }   // (+300 ms: the answer lands near its own time)

  // ─── data ───
  async function getJ(u) { const r = await fetch(u); const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` })); if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`); return j; }
  let loading = false;
  async function loadSats() {
    if (loading || (!L?.sats.on && !D.rows.length)) return;   // (2 MB: only when the layer is on)
    loading = true;
    try {
      const j = await getJ('/api/globe?k=sats');
      D.rows = j.s; D.t = j.t; D.n = j.n;
      D.info = j.s.map((r) => ({ ...classify(r), id: r[0], name: r[1], own: r[2], launch: r[3], n: r[6], e: r[7], i: r[8], cospar: r[15] }));
      build(); stats();
      if (!wk) startWorker();
      wk.postMessage({ k: 'init', s: j.s });
      st('sats', { state: 'wait', t: j.t, n: j.n, note: $t`${fmt(j.n)} in the catalogue · computing orbits…` });
    } catch (e) { st('sats', { state: D.rows.length ? 'ok' : 'err', n: D.n, note: e.message }); }
    loading = false; invalidate();
  }
  async function loadLaunches() {
    try {
      const j = await getJ('/api/globe?k=launches');
      D.launches = j.l.filter((x) => x.net > Date.now() - 36 * 3600e3).sort((a, b) => a.net - b.net); D.lt = j.t; D.lsrc = j.src;
      for (const l of D.launches) { l.milf = isMil(l); l.undis = !l.milf && undis(l); l.exact = exact(l); }
      buildLaunch(); paint(true);
      st('launches', { state: 'ok', t: j.t, n: D.launches.filter((l) => l.net > Date.now()).length, note: j.src === 'rll' ? $t('fallback: RocketLaunch.live (next 5)') : '' });
    } catch (e) { st('launches', { state: D.launches.length ? 'ok' : 'err', note: e.message }); }
    invalidate();
  }
  const polls = [[loadSats, 3 * 3600e3], [loadLaunches, 20 * 60e3]];

  // static attributes: colour + size per kind, ids
  function build() {
    const n = D.info.length, g = pts.geometry, C = new Float32Array(n * 4), cat = new Float32Array(n), id = new Float32Array(n);
    D.info.forEach((s, i) => { const c = hex(KC[s.cat]); C.set([...c, KS[s.cat]], i * 4); cat[i] = K.indexOf(s.cat); id[i] = i; });
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aVel', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aC', new THREE.BufferAttribute(C, 4)); g.setAttribute('aCat', new THREE.BufferAttribute(cat, 1)); g.setAttribute('aId', new THREE.BufferAttribute(id, 1));
    g.setDrawRange(0, n);
  }
  function upload() {
    const g = pts.geometry; if (!g.attributes.position || g.attributes.position.count !== pos.length / 3) return;
    g.attributes.position.array.set(pos); g.attributes.position.needsUpdate = true;
    g.attributes.aVel.array.set(vel); g.attributes.aVel.needsUpdate = true;
  }
  const P3 = (i) => (pos ? [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]] : null);
  const at = (i, t = Date.now()) => { if (!pos) return null; const dt = (t - posT) / 1000, k = i * 3; if (!pos[k] && !pos[k + 1] && !pos[k + 2]) return null; return [pos[k] + vel[k] * dt, pos[k + 1] + vel[k + 1] * dt, pos[k + 2] + vel[k + 2] * dt]; };

  // ─── statistics: who owns what ───
  const S = { by: [], kinds: {}, fams: [], recent: [], milBy: [] };
  function stats() {
    const own_ = new Map(), kinds = {}, fams = new Map(), rec = new Map(), mil = new Map(), cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    for (const s of D.info) {
      kinds[s.cat] = (kinds[s.cat] || 0) + 1;
      let o = own_.get(s.own); if (!o) own_.set(s.own, (o = { own: s.own, n: 0, k: {} })); o.n++; o.k[s.cat] = (o.k[s.cat] || 0) + 1;
      const f = MEGA.find((m) => m[0].test(s.name))?.[1]; if (f) fams.set(f, (fams.get(f) || 0) + 1);
      if (s.launch && s.launch >= cut) rec.set(s.own, (rec.get(s.own) || 0) + 1);
      if (s.cat === 'mil') mil.set(s.own, (mil.get(s.own) || 0) + 1);
    }
    S.by = [...own_.values()].sort((a, b) => b.n - a.n); S.kinds = kinds;
    S.fams = [...fams].sort((a, b) => b[1] - a[1]);
    S.recent = [...rec].sort((a, b) => b[1] - a[1]); S.milBy = [...mil].sort((a, b) => b[1] - a[1]);
  }

  // ─── watch point: overhead now, next passes ───
  const W = { lat: home.lat, lon: home.lon, name: home.name, home: true, now: [], counts: {}, total: 0, passes: null, passT: 0, geo: [] };
  const notable = (s) => s.cat === 'mil' || s.cat === 'eo' || s.cat === 'stn';
  function overhead() {
    if (!pos) return;
    const O = ecef(W.lat, W.lon, 0), u = [O[0] / RE, O[1] / RE, O[2] / RE], now = [], counts = {};
    let total = 0;
    for (let i = 0; i < D.info.length; i++) {
      const k = i * 3, x = pos[k], y = pos[k + 1], z = pos[k + 2]; if (!x && !y && !z) continue;
      const dx = x - O[0], dy = y - O[1], dz = z - O[2], rg = Math.hypot(dx, dy, dz), sel = (dx * u[0] + dy * u[1] + dz * u[2]) / rg;
      if (sel < 0.17365) continue;   // 10°
      total++; const s = D.info[i]; counts[s.cat] = (counts[s.cat] || 0) + 1;
      if (notable(s) || s.fam === 'GPS' || s.fam === 'Galileo') now.push({ i, el: Math.asin(sel) / D2R, rg });
    }
    W.now = now.sort((a, b) => (notable(D.info[b.i]) - notable(D.info[a.i])) || b.el - a.el); W.counts = counts; W.total = total;
  }
  let passBusy = false;
  async function passes() {
    if (!ready || passBusy) return;
    passBusy = true;
    W.passT = Date.now();
    const idx = []; D.info.forEach((s, i) => { if (notable(s) && s.n > 6) idx.push(i); });
    const t0 = Date.now(), key = `${W.lat},${W.lon}`;
    const out = await ask({ obs: { lat: W.lat, lon: W.lon }, idx, t0, t1: t0 + 6 * 3600e3, min: 15 });
    passBusy = false;
    if (key !== `${W.lat},${W.lon}`) { passes(); return; }
    W.passes = out; paint(true);
  }
  function setWatch(lat, lon, name, isHome = false) {
    Object.assign(W, { lat, lon, name, home: isHome, passes: null, now: [] }); overhead(); buildWatch(); paint(true); passes(); invalidate();
  }
  function buildWatch() {
    const P = [], C = [];
    if (L?.sats.on && pos) {
      const O = ecef(W.lat, W.lon, 0.5);
      for (const w of W.now) { const s = D.info[w.i]; if (!notable(s) || w.rg > 25000) continue;   // (GEO: always there; listed, not drawn)
        const p = P3(w.i); const c = hex(KC[s.cat]); P.push(...O, ...p); C.push(...c, 0.32, ...c, 0.05); }
      poly(P, C, circle(W.lat, W.lon, 0.3, 1), [...hex('#F4F4EB'), 0.8]);
    }
    setSeg(watchLines, P, C);
  }

  // ─── GEO proximity watch ───
  function geoWatch() {
    if (!pos) return;
    const G = []; D.info.forEach((s, i) => { if (s.n > 0.95 && s.n < 1.05 && s.e < 0.02 && pos[i * 3]) G.push(i); });
    const out = [];
    for (let a = 0; a < G.length; a++) {
      const i = G[a], si = D.info[i];
      for (let b = a + 1; b < G.length; b++) {
        const j = G[b], sj = D.info[j];
        if (!(si.cat === 'mil' || sj.cat === 'mil' || si.insp || sj.insp)) continue;
        const d = Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 1] - pos[j * 3 + 1], pos[i * 3 + 2] - pos[j * 3 + 2]);
        if (d > 60) continue;
        if (si.own === sj.own && (si.fam && si.fam === sj.fam)) continue;   // (one operator's co-located fleet)
        const ins = si.insp ? i : sj.insp ? j : si.cat === 'mil' ? i : j;
        out.push({ a: ins, b: ins === i ? j : i, d, foreign: si.own !== sj.own });
      }
    }
    W.geo = out.sort((x, y) => (y.foreign - x.foreign) || (D.info[y.a].insp - D.info[x.a].insp) || x.d - y.d).slice(0, 10);
  }

  // ─── selection: orbit, ground track, footprint ───
  let sel = null, selOrbit = null, fam = null, famOrbits = new Map();
  function selectSat(i) {
    sel = i; selOrbit = null; pts.material.uniforms.uSel.value = i ?? -1;
    if (i != null && ready) { wk.postMessage({ k: 'orbit', i, t: Date.now() }); D.info[i]._pass = undefined; nextPass(i); }
    buildSel(); invalidate();
  }
  async function nextPass(i) {
    const t0 = Date.now(), out = await ask({ obs: { lat: W.lat, lon: W.lon }, idx: [i], t0, t1: t0 + 48 * 3600e3, min: 10 });
    D.info[i]._pass = out[0] || null; if (sel === i && host?.selected?.layer === 'sat') host.select({ layer: 'sat', d: host.selected.d });
  }
  function onOrbit(m) {
    if (m.i === sel) { selOrbit = m; buildSel(); invalidate(); }
    if (fam && famOrbits.has(m.i)) { famOrbits.set(m.i, m.ring); buildFam(); }
  }
  function buildSel() {
    const P = [], C = [];
    if (sel != null && pos) {
      const s = D.info[sel], c = hex(KC[s.cat]), p = at(sel);
      if (selOrbit?.ring) poly(P, C, selOrbit.ring, [...c, 0.85]);
      if (selOrbit?.track) {   // ground track: past solid-faint, future dashed
        const tr = selOrbit.track, g = [], gt = [];
        for (let k = 0; k < tr.length; k += 4) { const r = Math.hypot(tr[k], tr[k + 1], tr[k + 2]), f = (RE + 8) / r; g.push(tr[k] * f, tr[k + 1] * f, tr[k + 2] * f); gt.push(tr[k + 3] + selOrbit.t); }
        const now = Date.now(), split = gt.findIndex((t) => t > now);
        poly(P, C, g, [...c, 0.35], 0, 1, split < 0 ? Infinity : split + 1);
        poly(P, C, g, [...c, 0.75], 2, split < 0 ? Infinity : split + 1);
      }
      if (p) {
        const q = geod(...p), r = Math.hypot(...p);
        P.push(...p, ...ecef(q.lat, q.lon, 2)); C.push(...c, 0.6, ...c, 0.2);   // nadir line
        const lam = Math.acos((RE / r) * Math.cos(10 * D2R)) - 10 * D2R;   // footprint: where it is ≥ 10° up
        if (lam > 0) poly(P, C, circle(q.lat, q.lon, lam / D2R, 3, 120), [...c, 0.55]);
      }
    }
    setSeg(selLines, P, C);
  }
  function showFamily(f) {
    fam = fam === f ? null : f; famOrbits = new Map();
    if (fam) D.info.forEach((s, i) => { if (s.fam === fam && famOrbits.size < 240 && pos?.[i * 3]) { famOrbits.set(i, null); wk.postMessage({ k: 'orbit', i, t: Date.now() }); } });
    buildFam(); if (host?.selected) host.select(host.selected); invalidate();
  }
  function buildFam() {
    const P = [], C = [];
    for (const [i, ring] of famOrbits) if (ring) poly(P, C, ring, [...hex(KC[D.info[i].cat]), 0.28]);
    setSeg(famLines, P, C); invalidate();
  }

  // ─── launches ───
  // a launch time known to the hour or better gets a countdown; NET-month/quarter/year placeholders don't
  const exact = (l) => !l.prec || /^(SEC|MIN|HR|SECOND|MINUTE|HOUR)$/i.test(l.prec);
  const undis = (l) => /unknown payload|classified|undisclosed/i.test(l.mission) || (/^unknown$/i.test(l.mtype) && /china|russia|iran|korea/i.test(l.loc));
  const isMil = (l) => /secret|military|defen[cs]e/i.test(`${l.mtype} ${l.provType}`) || /\b(NROL|USSF|USA[- ]\d|YAOGAN|KOSMOS|COSMOS|SDA|TRANCHE|GPS III|OFEK|OFEQ|CSO-|SARAH|SHIYAN|TJS|X-37|OTV|SKYNET|SYRACUSE|WGS|SBIRS|NGG|MUOS|GOKTURK|NOUR|QAEM|CHOLLIMA|MALLIGYONG)/i.test(`${l.name} ${l.mission}`);
  // the target orbit's inclination: a guess from the orbit class, mission and pad (ESTIMATE, said so in the card)
  function incOf(l) {
    const o = (l.orbit || '').toUpperCase(), nm = `${l.name} ${l.mission}`.toUpperCase(), lat = Math.abs(l.lat);
    let i;
    if (/ISS|DRAGON|CYGNUS|PROGRESS|SOYUZ MS|STARLINER|AXIOM|HTV|DREAM CHASER/.test(nm) || o === 'ISS') i = 51.6;
    else if (/SHENZHOU|TIANZHOU|MENGZHOU|CSS/.test(nm)) i = 41.5;
    else if (/STARLINK/.test(nm)) i = l.lat > 33 ? 53 : 43;
    else if (o === 'SSO') i = 97.6;
    else if (o === 'PO' || /POLAR/.test(o)) i = 90;
    else if (/GTO|GEO|GSO|SUPER|L1|L2|TLI|LO$|LUNAR|HELIO|MARS|ESCAPE|BEYOND/.test(o) || /GTO|GEO/.test(nm)) i = lat;
    else if (o === 'MEO') i = /GLONASS|KOSMOS/.test(nm) ? 64.8 : 55;
    else if (/HEO|MOLNIYA|TUNDRA/.test(o)) i = 63.4;
    else if (l.az != null) i = Math.acos(Math.max(-1, Math.min(1, Math.sin(l.az * D2R) * Math.cos(l.lat * D2R)))) / D2R;   // straight down the site's corridor
    else i = lat;
    return Math.max(i, lat + 0.1);
  }
  function azOf(l, inc) {
    const s = Math.max(-1, Math.min(1, Math.cos(inc * D2R) / Math.cos(l.lat * D2R))), a1 = (Math.asin(s) / D2R + 360) % 360, a2 = (180 - Math.asin(s) / D2R + 360) % 360;
    const pref = l.az ?? 90, d = (a) => Math.abs(((a - pref + 540) % 360) - 180);
    return d(a1) <= d(a2) ? a1 : a2;
  }
  // ascent (~9 min to ~200 km, accelerating along the great circle) then one revolution, with the Earth turning below
  function path(l) {
    const inc = incOf(l), az = azOf(l, inc), p = l.lat * D2R, sub = /SUB/i.test(l.orbit);
    const Tb = sub ? 420 : 530, w = (2 * Math.PI) / 5400, Tend = sub ? 900 : Tb + 5400;
    const asc = [], orb = [];
    for (let t = 0; t <= Tend; t += t < Tb ? 15 : 40) {
      const th = sub ? (w * 0.35 * t * t) / (2 * Tend) : t < Tb ? (w * t * t) / (2 * Tb) : w * (t - Tb / 2);
      const h = sub ? Math.max(0, 110 * Math.sin(Math.PI * Math.min(1, t / Tend))) : t < Tb ? 200 * (1 - (1 - t / Tb) ** 2) : 200;
      const p2 = Math.asin(Math.sin(p) * Math.cos(th) + Math.cos(p) * Math.sin(th) * Math.cos(az * D2R));
      const l2 = l.lon * D2R + Math.atan2(Math.sin(az * D2R) * Math.sin(th) * Math.cos(p), Math.cos(th) - Math.sin(p) * Math.sin(p2)) - WE * t;
      const pt = ecef(p2 / D2R, l2 / D2R, Math.max(h, 1));
      if (t <= Tb || sub) asc.push(...pt); if (t >= Tb && !sub) orb.push(...pt);
    }
    return { inc, az, asc, orb };
  }
  let lsel = null;
  function buildLaunch() {
    const P = [], C = [];
    if (L?.launches.on) {
      const t = Date.now(), soon = D.launches.filter((l) => l.lat != null && l.exact && l.net > t - 3 * 3600e3 && l.net < t + 72 * 3600e3).slice(0, 4);
      for (const l of new Set([...soon, ...(lsel ? [lsel] : [])])) {
        l._path ??= path(l);
        const c = hex(l.milf ? '#E8A93A' : '#7FE7FF'), on = l === lsel;
        poly(P, C, l._path.asc, [...c, on ? 0.95 : 0.6]);
        poly(P, C, l._path.orb, [...c, on ? 0.55 : 0.22], 2);
      }
    }
    setSeg(launchLines, P, C);
  }
  const T = (ms) => {   // T−/T+ hh:mm:ss (d when far)
    const s = Math.round(ms / 1000), a = Math.abs(s), d = Math.floor(a / 86400), h = Math.floor((a % 86400) / 3600), m = Math.floor((a % 3600) / 60), x = a % 60;
    const p2 = (v) => String(v).padStart(2, '0');
    return `T${s > 0 ? '−' : '+'}${d ? `${d}d ` : ''}${p2(h)}:${p2(m)}:${p2(x)}`;
  };
  const net = (l) => (l.exact ? T(l.net - Date.now()) : /^DAY$/i.test(l.prec) ? new Date(l.net).toLocaleDateString(LOC, { day: '2-digit', month: 'short', timeZone: 'UTC' }) : `NET ${netTxt(l)}`);
  const netTxt = (l) => { const d = new Date(l.net), y = d.getUTCFullYear(), p = (l.prec || '').toUpperCase(); return /^[QH][1-4]$/.test(p) ? `${p} ${y}` : /^(Y|FY|YEAR)$/.test(p) ? String(y) : d.toLocaleDateString(LOC, { month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  const dn = (l) => (l.exact ? ` data-net="${l.net}"` : '');
  const when = (t) => new Date(t).toLocaleString(LOC, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  const stCls = (l) => (/^(Go|In Flight)$/i.test(l.st) || /go for launch/i.test(l.stName) ? 'go' : /success/i.test(l.st + l.stName) ? 'ok' : /fail/i.test(l.st + l.stName) ? 'red' : /hold/i.test(l.st + l.stName) ? 'amb' : '');

  // ─── per-frame ───
  let lastSec = 0, lastDraw = 0, lastSlow = 0;
  function update() {
    if (!active) return false;
    const now = Date.now(); let draw = false;
    if (L.sats.on) {
      if (!D.rows.length && now - (update.askT || 0) > 60000) { update.askT = now; loadSats(); }
      const range = gcam.position.distanceTo(frame.center) - frame.R;
      if (now - lastTick > (range > 1.5e7 ? 4000 : 2000)) tick();
      const hz = range < 3e6 ? 15 : range < 1.5e7 ? 5 : 2;
      if (now - lastDraw > 1000 / hz) { lastDraw = now; draw = true; }
    }
    if (Math.floor(now / 1000) !== lastSec) {
      lastSec = Math.floor(now / 1000);
      if (L.launches.on || tab === 6) { paintClock(); draw = draw || L.launches.on; }
    }
    if (now - lastSlow > 10000 && pos) { lastSlow = now; overhead(); geoWatch(); buildWatch(); paint(); if (sel != null) buildSel(); if (now - W.passT > 15 * 60e3) passes(); if (L.launches.on) buildLaunch(); }
    return draw;
  }
  function afterTick() { if (sel != null) buildSel(); if (!W.now.length || !afterTick.n++) { overhead(); geoWatch(); buildWatch(); paint(); if (!W.passes) passes(); } }
  afterTick.n = 0;
  let active = false;
  function setActive(v) { active = v; }

  function apply(Lx) {
    L = Lx;
    pts.visible = selLines.visible = famLines.visible = !!L.sats.on; watchLines.visible = !!L.sats.on && tab === 6;
    launchLines.visible = !!L.launches.on;
    if (!L.sats.on && sel != null) selectSat(null);
    buildWatch(); buildLaunch();
  }
  function beforeRender(range, sunScene) {
    const u = pts.material.uniforms;
    u.uDt.value = (Date.now() - posT) / 1000;
    u.uPx.value = Math.min(2, devicePixelRatio || 1);
    u.uK.value = range < 2.5e6 ? 1.35 : range > 2.5e7 ? 0.85 : 1;
    u.uFaint.value = tab === 6 ? 1 : 0.6; u.uOut.value = tab === 6 ? 0 : 1;
    if (sunScene) u.uSun.value.copy(sunScene).normalize();
    famLines.material.uniforms.uA.value = tab === 6 ? 1 : 0.6;
  }
  // the far plane must reach geostationary satellites behind the camera's view of the Earth
  const farExtra = () => (active && L?.sats.on ? 4.3e7 : 0);

  // ─── screen: a satellite is hidden only when the Earth is between it and the camera ───
  const _c = new THREE.Vector3(), _q = new THREE.Vector3(), _o = new THREE.Vector3();
  function toScreen(x, y, z, out) {
    sceneOf(x, y, z, _w); _c.copy(gcam.position);
    const d = _q.copy(_w).sub(_c), dd = d.lengthSq(), t = Math.max(0, Math.min(1, _o.copy(frame.center).sub(_c).dot(d) / dd));
    if (t < 1 && _o.copy(_c).addScaledVector(d, t).distanceTo(frame.center) < frame.R * 0.999) return null;
    _q.copy(_w).project(gcam);
    if (_q.z > 1 || Math.abs(_q.x) > 1.1 || Math.abs(_q.y) > 1.1) return null;
    out.x = (_q.x * 0.5 + 0.5) * innerWidth; out.y = (-_q.y * 0.5 + 0.5) * innerHeight; return out;
  }

  // ─── labels ───
  const _s = { x: 0, y: 0 };
  function labels(add, addXY, range) {
    if (L.sats.on && pos) {
      const lab = (i, pri, cls, html) => { const p = at(i); if (!p) return; const s = toScreen(...p, _s); if (s) addXY('sat' + i, pri, s.x, s.y, cls, html, 'sat', D.info[i], 10, -10); };
      D.info.forEach((s, i) => { if (s.cat === 'stn' && /^(ISS|CSS|TIANHE)/.test(s.name)) lab(i, 9e6, 'gx-mk gsp-sat stn', `<b>${esc(s.name.replace(/ \(.*\)/, ''))}</b>`); });
      if (range < 6e6) for (const w of W.now.slice(0, 10)) { const s = D.info[w.i]; if (notable(s) && !(s.cat === 'stn')) lab(w.i, 3e6 + w.el * 1e3, `gx-mk gsp-sat ${s.cat}`, `<b>${esc(s.name)}</b><span>${Math.round(w.el)}°</span>`); }
      if (sel != null) { const s = D.info[sel], p = at(sel), q = p && geod(...p); lab(sel, 2e12, `gx-mk gsp-sat sel ${s.cat}`, `<b>${esc(s.name)}</b>${q ? `<span>${fmt(q.h)} km</span>` : ''}`); }
      if (tab === 6) add('watch', 8.5e6, W.lat, W.lon, 0, 'gx-mk gsp-watch', $t`<i></i><b>OVERHEAD</b><span>${W.total} in view · ${W.now.filter((w) => notable(D.info[w.i])).length} flagged</span>`, 'watch', W, 0, 22);
    }
    if (L.launches.on) {
      const t = Date.now(), seen = new Set();
      for (const l of D.launches) {
        if (l.lat == null || l.net < t - 6 * 3600e3 || !(l.exact || /^DAY$/i.test(l.prec))) continue;
        const k = `${l.lat.toFixed(1)},${l.lon.toFixed(1)}`; if (seen.has(k)) continue; seen.add(k);   // (next one per pad)
        const soon = l.net - t < 24 * 3600e3;
        add('ln' + l.id, (soon ? 9.5e6 : 4e6) - (l.net - t) / 1e3, l.lat, l.lon, 0, `gx-mk gsp-launch${l.milf || l.undis ? ' amb' : ''}${soon ? ' soon' : ''} ${stCls(l)}`,
          `<i></i><b${dn(l)}>${net(l)}</b>${range < 1.2e7 || soon ? `<span>${esc(l.rocket || l.name.split('|')[0])}</span>` : ''}`, 'launch', l, 0, 0);
      }
    }
  }

  // ─── picking ───
  function pick(x, y) {
    if (!L.sats.on || !pos) return null;
    let best = null, bd = 9 * 9; const hi = pts.material.uniforms.uHi.value;
    for (let i = 0; i < D.info.length; i++) {
      if (hi >= 0 && K.indexOf(D.info[i].cat) !== hi) continue;
      const p = at(i); if (!p) continue;
      const s = toScreen(p[0], p[1], p[2], _s); if (!s) continue;
      const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = i; }
    }
    return best == null ? null : { layer: 'sat', d: D.info[best] };
  }
  function onSelect(s) {   // intel.js tells us what is selected
    const i = s?.layer === 'sat' ? D.info.indexOf(s.d) : null;
    if (i !== sel && !(i == null && sel == null)) selectSat(i == null || i < 0 ? null : i);
    const l = s?.layer === 'launch' ? s.d : null; if (l !== lsel) { lsel = l; buildLaunch(); }
  }

  // ─── cards ───
  function card(s, row, badge) {
    const d = s.d;
    if (s.layer === 'sat') {
      const i = D.info.indexOf(d), p = at(i), q = p && geod(...p), v = vel && Math.hypot(vel[i * 3], vel[i * 3 + 1], vel[i * 3 + 2]);
      if (q) { d.lat = q.lat; d.lon = q.lon; }   // (the card's Centre button)
      const per = 1440 / d.n, a = Math.cbrt(398600.4418 * ((per * 60) / (2 * Math.PI)) ** 2), ap = a * (1 + d.e) - 6378, pe = a * (1 - d.e) - 6378;
      const ps = d._pass, lit = p && (() => { sceneOf(...p, _w); const rc = _w.sub(frame.center), dd = rc.dot(_sun); return !(dd < 0 && rc.addScaledVector(_sun, -dd).length() < frame.R); })();
      return $t`<header><span class="gx-cap">${KLS[d.cat]} · ${esc(orbitClass(d.n, d.e, d.i))}</span><h3>${esc(d.name)}</h3>${badge('sats')}</header>
        ${d.insp ? $t('<p class="gx-alert amb">KNOWN INSPECTOR / PROXIMITY-OPERATIONS SERIES</p>') : ''}
        ${row($t('Owner'), esc(own(d.own)))}${d.sen ? row($t('Sensor'), `${esc(KIND_PT[d.sen.kind] || d.sen.kind)} · ${esc(res(d.sen.res))} · ${esc(d.sen.own)}`) : ''}${d.fam ? row($t('Constellation'), esc(d.fam)) : ''}
        ${row($t('Altitude now'), q ? `${fmt(q.h)} km` : '—')}${row($t('Speed'), v ? `${fmt(v, 2)} km/s` : '—')}${row($t('Over'), q ? `${q.lat.toFixed(2)}, ${q.lon.toFixed(2)}` : '—')}
        ${row($t('Sunlight'), p ? (lit ? $t('in sunlight') : $t("in Earth's shadow")) : '—')}
        ${row($t('Orbit'), $t`${fmt(pe)} × ${fmt(ap)} km · ${d.i.toFixed(1)}° · ${fmt(per, 1)} min`)}
        ${row($t('Launched'), esc(d.launch || '—'))}${row('NORAD · COSPAR', `${d.id} · ${esc(d.cospar || '—')}`)}
        ${row($t`Next pass over ${esc(W.name)}`, ps === undefined ? $t('computing…') : ps ? (ps.a <= Date.now() ? $t`overhead now · max ${ps.el}° at ${hm(ps.tm)}` : $t`${hm(ps.a)} · max ${ps.el}° (in ${dur(ps.a - Date.now())})`) : $t('none above 10° in 48 h'))}
        ${d.fam ? `<button type="button" class="gsp-fam${fam === d.fam ? ' on' : ''}" data-fam="${esc(d.fam)}">${fam === d.fam ? $t`Hide ${esc(d.fam)} orbits` : $t`Show every ${esc(d.fam)} orbit`}</button>` : ''}
        <p class="gx-note">Public NORAD elements (CelesTrak) propagated with SGP4; good to ~1 km in LEO within a day of the epoch. Solid line: the orbit in space; dashed: the ground track ahead; circle: where it is ≥ 10° above the horizon. Ownership is the catalogue's.</p>`;
    }
    if (s.layer === 'launch') {
      const t = Date.now(), pth = d._path ?? (d.lat != null ? (d._path = path(d)) : null);
      return $t`<header><span class="gx-cap">LAUNCH · ${esc((d.provAbbr || d.prov || '').toUpperCase())}</span><h3>${esc(d.mission || d.name)}</h3>${badge('launches')}</header>
        <div class="gx-big ${d.net > t ? 'up' : 'dn'}"><b${dn(d)}>${net(d)}</b><span>${esc(d.stName || d.st)}${d.prob != null ? $t` · ${d.prob}% weather go` : ''}</span></div>
        ${d.milf ? $t('<p class="gx-alert amb">MILITARY / GOVERNMENT-CLASSIFIED PAYLOAD</p>') : d.undis ? $t('<p class="gx-alert amb">UNDISCLOSED PAYLOAD</p>') : ''}${d.hold ? `<p class="gx-alert amb">${esc(d.hold)}</p>` : ''}${d.fail ? `<p class="gx-alert">${esc(d.fail)}</p>` : ''}
        ${row($t('Rocket'), esc(d.rocket))}${row($t('Provider'), esc(d.prov))}${row($t('Mission type'), esc(d.mtype))}${row($t('Target orbit'), esc(d.orbitName || d.orbit || '—'))}
        ${row($t('Time'), `${esc(when(d.net))}${d.prec && !/^(SEC|MIN)$/i.test(d.prec) ? ` (${esc(d.prec)})` : ''}`)}${d.ws && d.we && d.we > d.ws ? row($t('Window'), `${hm(d.ws)}–${hm(d.we)}`) : ''}
        ${row($t('Pad'), esc(`${d.pad}${d.loc ? ' · ' + d.loc : ''}`))}${pth ? row($t('Est. trajectory'), $t`azimuth ${Math.round(pth.az)}° → ${pth.inc.toFixed(1)}° inclination`) : ''}
        ${d.desc ? `<p class="gsp-desc">${esc(d.desc)}</p>` : ''}
        ${d.vid ? $t`<ol class="gx-heads"><li><a href="${esc(d.vid)}" target="_blank" rel="noopener noreferrer">${d.live ? 'LIVE · ' : ''}Webcast</a></li></ol>` : ''}
        <p class="gx-note">Schedule from Launch Library 2 (The Space Devs). The drawn ascent and first orbit are an ESTIMATE from the pad and the target orbit class, not a published trajectory; real flights dog-leg and launch windows slip.</p>`;
    }
    if (s.layer === 'watch') {
      return $t`<header><span class="gx-cap">OVERHEAD · ≥ 10° ELEVATION</span><h3>${esc(W.name)}</h3>${badge('sats')}</header>
        <div class="gx-big up"><b>${W.total}</b><span>satellites above 10° now</span></div>
        ${K.filter((k) => W.counts[k]).map((k) => row(esc(KL[k]), W.counts[k])).join('')}
        <p class="gx-note">From the public catalogue: classified satellites may be overhead and absent. Lines run to each military, imaging and crewed satellite in view.</p>`;
    }
    return null;
  }
  const hm = (t) => new Date(t).toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' });
  const dur = (ms) => { const m = Math.round(ms / 60000); return m < 90 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

  // ─── panel (stage VI) ───
  let box = null, chip = 'all';
  function mount(el) {
    box = el;
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      const v = b.dataset.s;
      if (v.startsWith('k:')) { chip = v.slice(2); pts.material.uniforms.uHi.value = chip === 'all' ? -1 : K.indexOf(chip); paint(true); invalidate(); return; }
      if (v === 'w:centre') { const g = host.centre(); if (g) setWatch(g.lat, g.lon, `${g.lat.toFixed(2)}, ${g.lon.toFixed(2)}`); return; }
      if (v === 'w:home') { setWatch(home.lat, home.lon, home.name, true); return; }
      if (v === 'w:go') { host.flyTo(W.lat, W.lon, 3e6); host.select({ layer: 'watch', d: W }); return; }
      if (v.startsWith('l:')) { const l = D.launches.find((x) => String(x.id) === v.slice(2)); if (l) { if (l.lat != null) host.flyTo(l.lat, l.lon, 4e6); host.select({ layer: 'launch', d: l }); } return; }
      if (v.startsWith('s:')) { const i = +v.slice(2), p = at(i); if (p) { const q = geod(...p); host.flyTo(q.lat, q.lon, Math.max(4e6, q.h * 1e3 * 2.5)); } host.select({ layer: 'sat', d: D.info[i] }); }
    });
    paint(true);
  }
  // card buttons (constellation orbits)
  addEventListener('click', (e) => { const b = e.target.closest?.('.gsp-fam'); if (b) showFamily(b.dataset.fam); });
  function setTab(t) { tab = t; if (L) watchLines.visible = !!L.sats.on && tab === 6; paint(true); invalidate(); }
  let painted = 0;
  function paint(force) {
    if (!box) return;
    box.hidden = tab !== 6; if (tab !== 6) return;
    if (!force && Date.now() - painted < 9000) return; painted = Date.now();
    const t = Date.now(), up = D.launches.filter((l) => l.net > t - 3 * 3600e3), next = up.find((l) => l.exact && l.net > t - 600e3);
    const notableNow = W.now.filter((w) => notable(D.info[w.i]));
    const bar = (o) => `<div class="gsp-own"><span>${esc(own(o.own))}</span><b>${fmt(o.n)}</b><i>${K.filter((k) => o.k[k]).map((k) => `<em style="flex:${o.k[k]};background:${KC[k]}" title="${esc(KL[k])}: ${o.k[k]}"></em>`).join('')}</i></div>`;
    const top = S.by.slice(0, 8), mx = top[0]?.n || 1;
    let h = $t`<h3>Space <small>${D.n ? $t`${fmt(D.n)} active satellites · elements ${ago(D.t)} old` : $t('loading the catalogue…')}</small></h3>`;
    h += `<div class="gsp-chips">${['all', ...K].map((k) => `<button type="button" data-s="k:${k}" class="${chip === k ? 'on' : ''}"${k !== 'all' ? ` style="--c:${KC[k]}"` : ''}>${k === 'all' ? $t('ALL') : esc(KLS[k])}${k !== 'all' && S.kinds[k] ? ` <small>${fmt(S.kinds[k])}</small>` : ''}</button>`).join('')}</div>`;
    if (next) h += $t`<h4>Next launch <small>${esc(next.prov)}</small></h4>
      <button type="button" class="gsp-next${next.milf || next.undis ? ' amb' : ''}" data-s="l:${next.id}"><b class="gsp-t"${dn(next)}>${net(next)}</b><span>${esc(next.rocket)} · ${esc(next.mission || next.name)}</span><small>${esc(next.loc || next.pad)} · ${esc(when(next.net))} · <em class="gsp-st ${stCls(next)}">${esc(next.st)}</em></small></button>`;
    if (up.length > 1) h += $t`<h4>Launch schedule <small>${D.lsrc === 'rll' ? 'RocketLaunch.live' : 'Launch Library 2'} · ${ago(D.lt)}</small></h4>
      <div class="gsp-ls">${up.filter((l) => l !== next).slice(0, 12).map((l) => `<button type="button" data-s="l:${l.id}" class="${l.milf || l.undis ? 'amb' : ''}"><span><b>${esc(l.rocket || l.name.split('|')[0])}</b> ${esc(l.mission || '')}</span><i${dn(l)}>${net(l)}</i><small>${esc(l.cc || '')} · ${esc(l.orbit || '—')} · <em class="gsp-st ${stCls(l)}">${esc(l.st)}</em></small></button>`).join('')}</div>`;
    h += $t`<h4>Overhead ${esc(W.name)} <small>≥ 10° now</small></h4>`;
    if (pos) {
      h += `<div class="gw-roles gsp-oh"><div><b>${W.total}</b><span>${$t('in view')}</span></div>${['mil', 'eo', 'stn', 'sl', 'gnss'].map((k) => `<div><b style="color:${KC[k]}">${W.counts[k] || 0}</b><span>${esc(KL[k])}</span></div>`).join('')}</div>`;
      h += notableNow.length ? `<div class="gw-tb gsp-now">${notableNow.slice(0, 8).map((w) => { const s = D.info[w.i]; return `<button type="button" data-s="s:${w.i}" class="${s.cat === 'mil' ? 'amb' : ''}"><span>${esc(s.name)} · ${esc(own(s.own))}</span><b style="color:${KC[s.cat]}">${esc(KLS[s.cat])}</b><i>${Math.round(w.el)}°</i><i>${fmt(w.rg)} km</i></button>`; }).join('')}</div>` : `<p class="gw-empty">${$t('No military, imaging or crewed satellite above 10° right now.')}</p>`;
      const ps = (W.passes || []).filter((p) => p.b > t && !p.whole).slice(0, 10);
      h += $t`<h4>Next 6 h <small>military · imaging · crewed ≥ 15°</small></h4>` + (W.passes ? (ps.length ? `<div class="gw-tb gsp-pass">${ps.map((p) => { const s = D.info[p.i]; return `<button type="button" data-s="s:${p.i}" class="${s.cat === 'mil' ? 'amb' : ''}"><span>${esc(s.name)}</span><b style="color:${KC[s.cat]}">${p.a <= t ? $t('NOW') : hm(p.a)}</b><i>${p.el}°</i><i>${esc(res(s.sen?.res) || KLS[s.cat])}</i></button>`; }).join('')}</div>` : `<p class="gw-empty">${$t('None.')}</p>`) : `<p class="gw-empty">${$t('Computing passes…')}</p>`);
      h += `<div class="gsp-wbtn"><button type="button" data-s="w:centre">${$t('Watch the globe centre')}</button>${W.home ? '' : `<button type="button" data-s="w:home">${esc(home.name)}</button>`}<button type="button" data-s="w:go">${$t('Show')}</button></div>`;
    } else h += `<p class="gw-empty">${$t('Propagating orbits…')}</p>`;
    if (W.geo.length) h += $t`<h4>GEO proximity watch <small>&lt; 60 km · military or inspector</small></h4>
      <div class="gw-tb gsp-geo">${W.geo.map((g) => { const a = D.info[g.a], b = D.info[g.b]; return `<button type="button" data-s="s:${g.a}" class="${a.insp && g.foreign ? 'amb' : ''}"><span>${esc(a.name)} ↔ ${esc(b.name)}</span><b>${g.d < 10 ? $t('CO-LOC') : fmt(g.d) + ' km'}</b><i>${esc(a.own)}/${esc(b.own)}</i></button>`; }).join('')}</div>`;
    if (top.length) h += $t`<h4>Who owns what <small>active satellites by owner</small></h4><div class="gsp-owns">${top.map((o) => bar(o).replace('<i>', `<i style="width:${Math.max(4, (o.n / mx) * 100).toFixed(1)}%">`)).join('')}</div>`
      + (S.milBy.length ? $t`<p class="gsp-line"><b>Military</b> ${S.milBy.slice(0, 5).map(([o, n]) => `${esc(own(o))} ${fmt(n)}`).join(' · ')}</p>` : '')
      + (S.fams.length ? $t`<p class="gsp-line"><b>Megaconstellations</b> ${S.fams.map(([f, n]) => `${esc(f)} ${fmt(n)}`).join(' · ')}</p>` : '')
      + (S.recent.length ? $t`<p class="gsp-line"><b>Launched in 30 days</b> ${S.recent.slice(0, 5).map(([o, n]) => `${esc(own(o))} ${fmt(n)}`).join(' · ')}</p>` : '');
    box.innerHTML = h;
  }
  function paintClock() {   // countdowns only (the panel isn't rebuilt every second)
    const t = Date.now();
    for (const el of document.querySelectorAll('.gx-card [data-net], .gx-world-space [data-net], .gsp-launch [data-net]')) el.textContent = T(+el.dataset.net - t);
  }

  const owner = { sat: 'sats', watch: 'sats', launch: 'launches' };
  window.__space = { D, W, S, selectSat, showFamily, path, get pos() { return pos; } };
  return { layers, FRESH, owner, polls, apply, mount, setTab, labels, pick, card, beforeRender, update, setActive, onSelect, farExtra, bind(h) { host = h; } };
}
