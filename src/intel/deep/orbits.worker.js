// Pass prediction over the city (SGP4, satellite.js). For every satellite whose sensor we know (sensors.js): the windows
// in which the city sits inside its swath / field of regard, with edges bisected to ~1 s, the closest approach, the
// ground track around it and the arc across the city's sky. Runs off the main thread: ~400 satellites × 36 h ≈ 2 M SGP4 calls.
import { json2satrec, propagate, gstime, eciToEcf, ecfToLookAngles, eciToGeodetic, geodeticToEcf, degreesLat, degreesLong } from './sgp4.js';
import { sensorOf } from './sensors.js';

const R = Math.PI / 180;
self.onmessage = ({ data: { sats, lat, lon, t0, t1 } }) => {
  const obsGd = { latitude: lat * R, longitude: lon * R, height: 0.05 }, O = geodeticToEcf(obsGd), on = Math.hypot(O.x, O.y, O.z);
  const out = [], persistent = [];
  const at = (rec, t) => {
    const d = new Date(t), p = propagate(rec, d);
    if (!p || !p.position || !Number.isFinite(p.position.x)) return null;
    const g = gstime(d), E = eciToEcf(p.position, g), sn = Math.hypot(E.x, E.y, E.z);
    const cosc = (E.x * O.x + E.y * O.y + E.z * O.z) / (sn * on);
    if (cosc < 0.82) return { far: 1 };   // more than ~35° of arc away: nothing to compute
    const dx = O.x - E.x, dy = O.y - E.y, dz = O.z - E.z, dn = Math.hypot(dx, dy, dz);
    const off = Math.acos(Math.max(-1, Math.min(1, -(dx * E.x + dy * E.y + dz * E.z) / (dn * sn)))) / R;
    const la = ecfToLookAngles(obsGd, E);
    return { off, el: la.elevation / R, az: la.azimuth / R, rng: la.rangeSat, alt: sn - 6371, E, g, pos: p.position };
  };
  for (const o of sats) {
    const s = sensorOf(o.OBJECT_NAME || ''); if (!s) continue;
    if (o.MEAN_MOTION < 3) { persistent.push({ id: o.NORAD_CAT_ID, name: o.OBJECT_NAME, s }); continue; }
    if (o.MEAN_MOTION < 11) continue;   // MEO/HEO: no imaging sensors we model
    let rec; try { rec = json2satrec(o); } catch { continue; }
    const ok = (q) => q && !q.far && q.el >= 8 && q.off <= s.max && q.off >= (s.min || 0);
    const STEP = 20000;
    let prev = false, win = null;
    for (let t = t0; t <= t1; t += STEP) {
      const q = at(rec, t), a = ok(q);
      if (a && !prev) {   // window opens between t-STEP and t: bisect
        let lo = t - STEP, hi = t; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (ok(at(rec, m))) hi = m; else lo = m; }
        win = { a: hi, b: hi, best: q, tb: t };
      }
      if (a && q.off < win.best.off) { win.best = q; win.tb = t; }
      if (!a && prev && win) {
        let lo = t - STEP, hi = t; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (ok(at(rec, m))) lo = m; else hi = m; }
        win.b = lo; close(win);
        win = null;
      }
      prev = a;
    }
    if (win) { win.b = t1; close(win); }
    function close(w) {
      // refine the closest approach ±STEP (golden-ish ternary search on off-nadir angle)
      let lo = w.tb - 20000, hi = w.tb + 20000;
      for (let i = 0; i < 18; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3, a1 = at(rec, m1), a2 = at(rec, m2); if ((a1?.off ?? 1e9) < (a2?.off ?? 1e9)) hi = m2; else lo = m1; }
      const tc = (lo + hi) / 2, c = at(rec, tc) || w.best;
      const track = [];
      for (let t = w.a - 360000; t <= w.b + 360000; t += 15000) { const d = new Date(t), p = propagate(rec, d); if (!p?.position) continue; const g = eciToGeodetic(p.position, gstime(d)); track.push([+degreesLat(g.latitude).toFixed(3), +degreesLong(g.longitude).toFixed(3), Math.round(g.height)]); }
      const sky = [];
      for (let t = w.a - 120000; t <= w.b + 120000; t += 5000) { const q = at(rec, t); if (q && !q.far && q.el > 0) sky.push([t, +q.az.toFixed(2), +q.el.toFixed(2), Math.round(q.rng)]); }
      out.push({ id: o.NORAD_CAT_ID, name: o.OBJECT_NAME, cospar: o.OBJECT_ID, epoch: o.EPOCH, s, a: w.a, b: w.b, tc, off: +c.off.toFixed(1), el: +c.el.toFixed(1), az: +c.az.toFixed(1), rng: Math.round(c.rng), alt: Math.round(c.alt), track, sky });
    }
  }
  // a right/left-looking radar sees the city on both sides of the track: one pass, not two windows minutes apart
  out.sort((x, y) => x.id - y.id || x.a - y.a);
  for (let i = out.length - 1; i > 0; i--) { const p = out[i - 1], q = out[i]; if (p.id === q.id && q.a - p.b < 240000) { if (q.off < p.off) Object.assign(p, { tc: q.tc, off: q.off, el: q.el, az: q.az, rng: q.rng }); p.b = q.b; p.sky = [...p.sky, ...q.sky.filter((s) => s[0] > p.sky[p.sky.length - 1]?.[0])]; out.splice(i, 1); } }
  out.sort((x, y) => x.a - y.a);
  self.postMessage({ passes: out, persistent, t0, t1 });
};
