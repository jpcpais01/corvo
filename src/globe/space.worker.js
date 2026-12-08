// CORVO · Globo · Space worker: SGP4 for the whole public catalogue (~15k satellites) off the main thread.
//   init  {s: rows}                       build the element sets (rows: api/_lib/space.js sats)
//   tick  {t}                             every satellite's Earth-fixed position (km) and velocity (km/s) at t: the GPU carries
//                                         each one forward linearly until the next tick (a 2 s step bends ≤ 20 m)
//   orbit {i, t}                          one satellite: its orbit (one period, frozen at t's Earth rotation: the ring it flies
//                                         in space) and its ground track (−½ to +1½ periods, the path its nadir draws)
//   pass  {obs, idx, t0, t1, min}         windows in which each listed satellite is above `min`° of elevation over obs
import { json2satrec, sgp4, gstime } from '../intel/deep/sgp4.js';

const WE = 7.2921159e-5, D2R = Math.PI / 180;
let recs = [], ep = [];
const eci = (i, t) => {
  const r = recs[i]; if (!r) return null;
  const p = sgp4(r, (t - ep[i]) / 60000);
  if (!p || !p.position || !Number.isFinite(p.position.x)) return null;
  return p;
};
// ECI → Earth-fixed with the sidereal angle g
const toEcf = (v, g, o = [0, 0, 0]) => { const c = Math.cos(g), s = Math.sin(g); o[0] = c * v.x + s * v.y; o[1] = -s * v.x + c * v.y; o[2] = v.z; return o; };
// an observer on the WGS-84 ellipsoid → ECEF km, and its local up
function obsOf(lat, lon) {
  const a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f), p = lat * D2R, l = lon * D2R, N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  return { x: N * Math.cos(p) * Math.cos(l), y: N * Math.cos(p) * Math.sin(l), z: N * (1 - e2) * Math.sin(p),
    u: [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)], e: [-Math.sin(l), Math.cos(l), 0], n: [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)] };
}
const _e = [0, 0, 0];
function look(O, i, t) {   // [elevation°, azimuth°, range km] or null
  const p = eci(i, t); if (!p) return null;
  toEcf(p.position, gstime(new Date(t)), _e);
  const dx = _e[0] - O.x, dy = _e[1] - O.y, dz = _e[2] - O.z, rg = Math.hypot(dx, dy, dz);
  const up = (dx * O.u[0] + dy * O.u[1] + dz * O.u[2]) / rg, ea = dx * O.e[0] + dy * O.e[1], no = dx * O.n[0] + dy * O.n[1] + dz * O.n[2];
  return [Math.asin(up) / D2R, ((Math.atan2(ea, no) / D2R) + 360) % 360, rg];
}

self.onmessage = ({ data: m }) => {
  if (m.k === 'init') {
    recs = new Array(m.s.length); ep = new Float64Array(m.s.length);
    let ok = 0;
    m.s.forEach((r, i) => {
      try {
        const o = { OBJECT_NAME: r[1], OBJECT_ID: r[15] || '', EPOCH: new Date(r[5]).toISOString(), MEAN_MOTION: r[6], ECCENTRICITY: r[7], INCLINATION: r[8], RA_OF_ASC_NODE: r[9],
          ARG_OF_PERICENTER: r[10], MEAN_ANOMALY: r[11], EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: 'U', NORAD_CAT_ID: r[0], ELEMENT_SET_NO: 999, REV_AT_EPOCH: 0, BSTAR: r[12], MEAN_MOTION_DOT: r[13], MEAN_MOTION_DDOT: r[14] };
        const s = json2satrec(o);
        if (!s || s.error) return;
        recs[i] = s; ep[i] = r[5]; ok++;
      } catch { /* bad element set */ }
    });
    self.postMessage({ k: 'init', ok });
    return;
  }
  if (m.k === 'tick') {
    const t = m.t, n = recs.length, g = gstime(new Date(t)), c = Math.cos(g), s = Math.sin(g);
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = eci(i, t); if (!p || !p.velocity) continue;
      const { x, y, z } = p.position, v = p.velocity;
      const X = c * x + s * y, Y = -s * x + c * y;
      pos[i * 3] = X; pos[i * 3 + 1] = Y; pos[i * 3 + 2] = z;
      vel[i * 3] = c * v.x + s * v.y + WE * Y; vel[i * 3 + 1] = -s * v.x + c * v.y - WE * X; vel[i * 3 + 2] = v.z;
    }
    self.postMessage({ k: 'tick', t, pos, vel }, [pos.buffer, vel.buffer]);
    return;
  }
  if (m.k === 'orbit') {
    const { i, t } = m, r = recs[i]; if (!r) { self.postMessage({ k: 'orbit', i, ring: null, track: null }); return; }
    const T = (2 * Math.PI / r.no) * 60000, g0 = gstime(new Date(t));   // period, ms (no: rad/min)
    const ring = new Float32Array(181 * 3), track = [];
    for (let j = 0; j <= 180; j++) { const p = eci(i, t + (T * j) / 180); if (p) { toEcf(p.position, g0, _e); ring.set(_e, j * 3); } }
    const span = Math.min(T * 2, 2 * 86400e3), N = 360;
    for (let j = 0; j <= N; j++) { const tt = t - span / 4 + (span * j) / N, p = eci(i, tt); if (p) { toEcf(p.position, gstime(new Date(tt)), _e); track.push(_e[0], _e[1], _e[2], tt - t); } }
    self.postMessage({ k: 'orbit', i, t, T, ring, track: new Float32Array(track) });
    return;
  }
  if (m.k === 'pass') {
    const O = obsOf(m.obs.lat, m.obs.lon), min = m.min ?? 10, out = [];
    for (const i of m.idx) {
      const r = recs[i]; if (!r) continue;
      const leo = r.no * 1440 / (2 * Math.PI) > 6, step = leo ? 45000 : 600000;
      let win = null;
      const close = (b) => {
        // the culmination: ternary search on elevation inside the window
        let lo = win.a, hi = b;
        for (let k = 0; k < 24 && hi - lo > 2000; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if ((look(O, i, m1)?.[0] ?? -90) < (look(O, i, m2)?.[0] ?? -90)) lo = m1; else hi = m2; }
        const tm = (lo + hi) / 2, q = look(O, i, tm) || [0, 0, 0];
        out.push({ i, a: win.a, b, tm, el: +q[0].toFixed(1), az: Math.round(q[1]), rg: Math.round(q[2]), azA: win.az, whole: win.a <= m.t0 && b >= m.t1 });
        win = null;
      };
      let prev = false;
      for (let t = m.t0; t <= m.t1; t += step) {
        const q = look(O, i, t), up = !!q && q[0] >= min;
        if (up && !prev) {
          let lo = t - step, hi = t;
          if (t > m.t0) for (let k = 0; k < 6; k++) { const md = (lo + hi) / 2; if ((look(O, i, md)?.[0] ?? -90) >= min) hi = md; else lo = md; } else hi = t;
          win = { a: hi, az: Math.round(look(O, i, hi)?.[1] ?? 0) };
        }
        if (!up && prev && win) {
          let lo = t - step, hi = t;
          for (let k = 0; k < 6; k++) { const md = (lo + hi) / 2; if ((look(O, i, md)?.[0] ?? -90) >= min) lo = md; else hi = md; }
          close(lo);
        }
        prev = up;
      }
      if (win) close(m.t1);
    }
    out.sort((a, b) => a.a - b.a);
    self.postMessage({ k: 'pass', id: m.id, out });
  }
};
