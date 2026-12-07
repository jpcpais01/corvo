// Shared track store for the judgement engines (deception, intent, horizon): every aircraft (ADS-B, /api/corvo?k=planes,
// 60 nm round Lisbon) and every ship (AIS, /api/ships) with the last 25 minutes of fixes. One poller for everyone:
// fast while a consumer is on screen (aircraft 5 s, ships 30 s), slow otherwise (20 s / 60 s) so the ops bar still hears.
import { geo } from '../../layers/registry.js';
import { $t } from '../../i18n/index.js';

const KEEP = 25 * 60;   // s of history per track
export const planes = new Map();   // hex → { hex, cs, type, reg, cat, src, sq, emer, first: [t, lat, lon, alt], h: [fix…], seen }
export const ships = new Map();    // mmsi → { mmsi, name, type, dest, call, L, B, first, h: [fix…], seen, age }
// aircraft fix: { t, lat, lon, alt (ft baro, -1 ground), geo (ft geometric), gs (kt), trk (°), vr (fpm), nic, nacp, mlat }
// ship fix: { t, lat, lon, x, y, sog (m/s), cog, hdg, nav }
const subs = new Set();
let fast = 0, pT = 0, sT = 0, tP = 0, tS = 0, stats = { planes: 0, ships: 0, pErr: '', sErr: '', pAt: 0, sAt: 0, shipSrc: '' };
export const feedStats = () => stats;
export function onTracks(f) { subs.add(f); return () => subs.delete(f); }
export function want(on) { fast = Math.max(0, fast + (on ? 1 : -1)); schedule(true); }
const emit = (k) => { for (const f of subs) try { f(k); } catch (e) { console.error(e); } };

async function pollPlanes() {
  try {
    const r = await fetch('/api/corvo?k=planes'); const j = await r.json(); if (!r.ok || !j.a) throw new Error(j.error || r.status);
    const t = j.t;
    for (const a of j.a) {
      const [hex, cs, type, reg, lat, lon, altB, altG, gs, trk, br, gr, sq, cat, src, nic, nacp, , seen, emer] = a;
      let p = planes.get(hex);
      if (!p) { p = { hex, h: [], first: [t - seen, lat, lon, altB] }; planes.set(hex, p); }
      Object.assign(p, { cs: cs || p.cs || '', type: type || p.type || '', reg: reg || p.reg || '', cat: cat || p.cat || '', src, sq, emer, seen: t - seen });
      const ft = t - seen, last = p.h[p.h.length - 1];
      if (!last || ft > last.t + 0.5) p.h.push({ t: ft, lat, lon, alt: altB, geo: altG, gs, trk, vr: gr ?? br, nic, nacp, mlat: src === 'mlat' });
    }
    for (const [k, p] of planes) { while (p.h.length && p.h[0].t < t - KEEP) p.h.shift(); if (!p.h.length || t - p.seen > 300) planes.delete(k); }
    stats.planes = j.a.length; stats.pErr = ''; stats.pAt = t;
    emit('planes');
  } catch (e) { stats.pErr = String(e.message || e); }
}
async function pollShips() {
  try {
    const r = await fetch('/api/ships'); const j = await r.json(); if (!r.ok || !j.s) throw new Error(j.error || r.status);
    const t = j.t;
    for (const s of j.s) {
      const [mmsi, name, type, x, y, sog, cog, hdg, nav, L, B, dest, age, call, , place = '', flags = ''] = s;
      let v = ships.get(mmsi);
      const [lat, lon] = geo.toLatLon(x, y);
      if (!v) { v = { mmsi: String(mmsi), h: [], first: [t - age, lat, lon] }; ships.set(mmsi, v); }
      Object.assign(v, { name: name || v.name || '', type: type || v.type || 0, dest: dest || v.dest || '', call: call || v.call || '', L: L || v.L || 0, B: B || v.B || 0, seen: t - age, age, place, flags });
      const ft = t - age, last = v.h[v.h.length - 1];
      if (!last || ft > last.t + 0.5) v.h.push({ t: ft, lat, lon, x, y, sog, cog, hdg, nav });
    }
    for (const [k, v] of ships) { while (v.h.length > 1 && v.h[0].t < t - KEEP) v.h.shift(); if (t - v.seen > 3600) ships.delete(k); }
    stats.ships = j.s.length; stats.sErr = ''; stats.sAt = t; stats.shipSrc = j.src || $t('direct'); stats.cover = j.cover || null;
    emit('ships');
  } catch (e) { stats.sErr = String(e.message || e); }
}
function schedule(now) {
  clearTimeout(tP); clearTimeout(tS);
  const loopP = () => { pollPlanes().finally(() => { tP = setTimeout(loopP, fast ? 5000 : 20000); }); };
  const loopS = () => { pollShips().finally(() => { tS = setTimeout(loopS, fast ? 30000 : 60000); }); };
  if (now) { tP = setTimeout(loopP, Date.now() - pT > 4000 ? 0 : 4000); tS = setTimeout(loopS, Date.now() - sT > 25000 ? 200 : 25000); pT = sT = Date.now(); }
}
let started = false;
window.__tracks = { planes, ships, stats: () => stats };   // (checks: inject a track, read the store)
export function startTracks() { if (started) return; started = true; schedule(true); }

// ── geometry helpers on tracks ──
const R = 6371008.8, D2R = Math.PI / 180;
export const dist = (a, b) => { const x = (b.lon - a.lon) * D2R * Math.cos(((a.lat + b.lat) / 2) * D2R), y = (b.lat - a.lat) * D2R; return Math.hypot(x, y) * R; };
export const bearing = (a, b) => { const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * D2R), y = b.lat - a.lat; return ((Math.atan2(x, y) / D2R) + 360) % 360; };
export const angDiff = (a, b) => { let d = (((b - a) % 360) + 540) % 360 - 180; return d; };
export function move(lat, lon, brg, m) { const d = m / R, b = brg * D2R; return [lat + (d * Math.cos(b)) / D2R, lon + (d * Math.sin(b)) / D2R / Math.cos(lat * D2R)]; }
// total signed turn (°) over the last `sec` seconds, from the course over ground between fixes ≥ 150 m apart
export function turned(h, sec, tNow) {
  let sum = 0, prev = null, last = null;
  for (const f of h) {
    if (f.t < tNow - sec) continue;
    if (last && dist(last, f) < 150) continue;
    if (last) { const b = bearing(last, f); if (prev != null) sum += angDiff(prev, b); prev = b; }
    last = f;
  }
  return sum;
}
