// CORVO · Globo · Análise global: world signals on the globe, and one analysis that reads them together.
//
// Layers (each says its source and age; server reductions in api/_lib/world.js):
//   Conflito         GDELT 2.0 machine-coded reports of material conflict (CAMEO 18–20) and protests, last 24 h vs the 7 days
//                    before, per 2° cell (where it happens) and per country (the trend). Media reports, not ground truth.
//   Interferência GNSS  live share of aircraft whose ADS-B says their GPS position is degraded or lost, per 1° cell over the
//                    watched regions (outlined). Cells need ≥ 3 aircraft. Jamming and spoofing look the same from here.
//   Estreitos        IMF PortWatch daily transits (satellite AIS) of 28 chokepoints: last 7 days vs 12 weeks before and vs a year ago.
//   Aviação militar ISR / tankers / bombers heard by adsb.lol with their last 2 h track; orbits (loiter) flagged.
//   Riscos naturais  USGS M4.5+ (7 days), GDACS alerts (cyclones, floods, volcanoes, droughts, fires), NOAA Kp.
//   Incêndios        NASA FIRMS VIIRS (NOAA-20/21) active fires, 24 h, 0.25° cells (includes gas flares and industry).
//   Internet         IODA outage events of the last 24 h, by country (national signal) and networks.
//   Cabos submarinos TeleGeography Submarine Cable Map (CC BY-SA 4.0).
// ANALYSIS (panel "Análise global"): every signal is dropped into 5° cells; a cell where ≥ 2 independent sources agree is a
// "convergence" (amber), ≥ 3 is red. The SITREP sentences are built from the same numbers, each one a link to its place.
import * as THREE from 'three';
import { $t, localNames } from '../i18n/index.js';

const D2R = Math.PI / 180;
const CREAM = [0.957, 0.957, 0.922], AMB = [0.91, 0.663, 0.227], RED = [0.898, 0.282, 0.302], CABLE = [0.45, 0.56, 0.64];
const GDACS = { TC: $t('Tropical cyclone'), FL: $t('Flood'), VO: $t('Volcano'), DR: $t('Drought'), WF: $t('Wildfire'), EQ: $t('Earthquake'), TS: 'Tsunami' };
const ROLE = { isr: $t('Surveillance / ISR'), tanker: $t('Refuelling'), bomber: $t('Bomber'), fighter: $t('Fighter'), transport: $t('Transport'), heli: $t('Helicopter'), other: $t('Other') };
const ROLE_S = { isr: 'ISR', tanker: $t('TANKER'), bomber: $t('BOMBER'), fighter: $t('FIGHTER'), transport: $t('TRANSPORT'), heli: 'HELI', other: $t('OTHER') };
const sgn = (v, d = 0) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`);
function km(a, b, c, d) { const x = (d - b) * D2R * Math.cos(((a + c) / 2) * D2R), y = (c - a) * D2R; return Math.hypot(x, y) * 6371; }

export function createWorld({ frame, group, invalidate, esc, fmt, ago }) {
  const layers = {
    conflict: { label: $t('Conflict and protests'), src: $t('GDELT 2.0 · 24 h vs 7 days'), fresh: 'hour', def: true, tab: 2 },
    jam: { label: $t('GNSS interference'), src: 'ADS-B NACp/NIC · adsb.lol', fresh: 'live', def: true, tab: 2 },
    choke: { label: $t('Maritime chokepoints'), src: $t('IMF PortWatch (satellite AIS)'), fresh: 'week', def: true, tab: 4 },
    mil: { label: $t('Military ISR aviation'), src: $t('adsb.lol mil + traces'), fresh: 'live', def: true, tab: 3 },
    hazards: { label: $t('Natural hazards'), src: 'USGS · GDACS · NOAA SWPC', fresh: '10m', def: true, tab: 2 },
    fires: { label: $t('Active fires'), src: 'NASA FIRMS VIIRS', fresh: 'day24', def: false, tab: 2 },
    net: { label: $t('Internet outages'), src: 'IODA · Georgia Tech', fresh: '10m', def: true, tab: 4 },
    cables: { label: $t('Submarine cables'), src: 'TeleGeography (CC BY-SA)', fresh: 'static', def: false, tab: 4 },
  };
  const FRESH = { hour: $t('HOURLY'), week: $t('DAILY · PUBLISHED WEEKLY'), '10m': $t('EVERY 10 MIN'), day24: $t('LAST 24 H') };
  const W = { conflict: null, jam: null, choke: null, mil: null, hazards: null, fires: null, net: null, cables: null };
  let host = null;   // intel.js bindings: { setState, select, flyTo, cities, L }
  const _p = new THREE.Vector3();

  // ─── GL primitives ───
  const vtx = 'attribute vec4 aC; varying vec4 vC; void main() { vC = aC; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
  const frg = 'uniform float uA; varying vec4 vC; void main() { gl_FragColor = vec4(vC.rgb, vC.a * uA); }';
  const mat = () => new THREE.ShaderMaterial({ uniforms: { uA: { value: 1 } }, vertexShader: vtx, fragmentShader: frg, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  function obj(T, name, order) { const o = new T(new THREE.BufferGeometry(), mat()); o.name = name; o.frustumCulled = false; o.renderOrder = order; o.visible = false; group.add(o); return o; }
  const conflictFill = obj(THREE.Mesh, 'w-conflict', 3), conflictLine = obj(THREE.LineSegments, 'w-conflict-l', 4);
  const jamFill = obj(THREE.Mesh, 'w-jam', 3), jamLine = obj(THREE.LineSegments, 'w-jam-l', 4);
  const milLine = obj(THREE.LineSegments, 'w-mil', 5), jamCover = obj(THREE.LineSegments, 'w-jam-cover', 2), cableLine = obj(THREE.LineSegments, 'w-cables', 2);
  // cells: [{ lat, lon, s (deg, lat), sl (deg, lon), fill: rgba, line: rgba|null }] → quads hugging the sphere (3×3 per cell)
  function setCells(mesh, lines, cells, h) {
    const P = [], C = [], I = [], LP = [], LC = [];
    const at = (la, lo) => { frame.pos(la, lo, h, _p); return [_p.x, _p.y, _p.z]; };
    for (const c of cells) {
      const n = 3, la0 = c.lat - c.s / 2, lo0 = c.lon - c.sl / 2, b = P.length / 3;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { P.push(...at(la0 + (c.s * j) / n, lo0 + (c.sl * i) / n)); C.push(...c.fill); }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = b + j * (n + 1) + i; I.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
      if (c.line) {
        const ring = [];
        for (let i = 0; i <= n; i++) ring.push([la0, lo0 + (c.sl * i) / n]);
        for (let j = 1; j <= n; j++) ring.push([la0 + (c.s * j) / n, lo0 + c.sl]);
        for (let i = n - 1; i >= 0; i--) ring.push([la0 + c.s, lo0 + (c.sl * i) / n]);
        for (let j = n - 1; j >= 0; j--) ring.push([la0 + (c.s * j) / n, lo0]);
        for (let k = 1; k < ring.length; k++) { LP.push(...at(...ring[k - 1]), ...at(...ring[k])); LC.push(...c.line, ...c.line); }
      }
    }
    const g = mesh.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(C, 4)); g.setIndex(I);
    const gl = lines.geometry; gl.setAttribute('position', new THREE.Float32BufferAttribute(LP, 3)); gl.setAttribute('aC', new THREE.Float32BufferAttribute(LC, 4));
  }
  // polylines [{ pts: [[lat, lon]…], c: rgba }] → segments, subdivided so they follow the curve
  function setLines(ls, lines, h) {
    const P = [], C = [];
    for (const l of lines) for (let i = 1; i < l.pts.length; i++) {
      const [a, b] = [l.pts[i - 1], l.pts[i]]; let dlo = b[1] - a[1]; if (Math.abs(dlo) > 180) continue;   // (antimeridian: skip that one step)
      const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], dlo) / 1.5));
      for (let s = 0; s < k; s++) {
        frame.pos(a[0] + ((b[0] - a[0]) * s) / k, a[1] + (dlo * s) / k, h, _p); P.push(_p.x, _p.y, _p.z);
        frame.pos(a[0] + ((b[0] - a[0]) * (s + 1)) / k, a[1] + (dlo * (s + 1)) / k, h, _p); P.push(_p.x, _p.y, _p.z);
        C.push(...l.c, ...l.c);
      }
    }
    const g = ls.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(C, 4));
  }
  // fires: round points, size by radiative power
  const firePts = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uK: { value: 1 } }, transparent: true, depthWrite: false,
    vertexShader: 'attribute float aS, aA; uniform float uPx, uK; varying float vA; void main() { vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = aS * uPx * uK; }',
    fragmentShader: 'varying float vA; void main() { float d = length(gl_PointCoord - .5); if (d > .5) discard; gl_FragColor = vec4(1., .55, .2, vA * smoothstep(.5, .3, d)); }',
  }));
  firePts.name = 'w-fires'; firePts.frustumCulled = false; firePts.renderOrder = 6; firePts.visible = false; group.add(firePts);

  // ─── fetch + state ───
  const getJ = async (u) => { const r = await fetch(u); const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` })); if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`); return localNames(j); };
  const st = (k, s) => host?.setState(k, s);
  function poll(k, url, done, every) {
    return [async () => {
      try { const j = await getJ(url); W[k] = j; const s = done(j); st(k, { state: 'ok', t: j.t, ...s }); analyse(); }
      catch (e) { st(k, { state: W[k] ? 'ok' : 'err', n: 0, t: W[k]?.t || 0, note: e.message }); }
      invalidate();
    }, every];
  }
  const polls = [
    poll('jam', '/api/globe?k=jam', (j) => { buildJam(); return { n: j.degraded, note: $t`${fmt(j.degraded)} of ${fmt(j.aircraft)} aircraft with degraded GPS` }; }, 300000),
    poll('choke', '/api/globe?k=choke', (j) => ({ n: j.p.filter((p) => Math.abs(p.z ?? 0) >= 2).length, note: $t`data to ${j.last}`, t: Date.parse(j.last + 'T23:59:59Z') / 1000 }), 3600000),
    poll('mil', '/api/globe?k=milpat', (j) => { buildMil(); return { n: j.total, note: $t`${j.a.filter((a) => a.orbit?.orbit).length} in orbit` }; }, 240000),
    poll('hazards', '/api/globe?k=hazards', (j) => ({ n: j.eq.length + j.gd.length, note: j.kp ? `Kp ${j.kp.now}` : '' }), 600000),
    poll('conflict', '/api/globe?k=conflict', (j) => { buildConflict(); return { n: j.cells.length, note: $t`${j.files[0]}+${j.files[1]} files` }; }, 1800000),
    poll('fires', '/api/globe?k=fires', (j) => { buildFires(); return { n: j.detections, note: j.sats.join(' + ') }; }, 1800000),
    poll('net', '/api/globe?k=outages', (j) => ({ n: j.o.filter((o) => o.country > 0 && o.srcs.some((x) => x === 'bgp' || x === 'ping-slash24')).length, note: $t`${j.o.length} countries with affected networks` }), 600000),
    poll('cables', '/api/globe?k=cables', (j) => { buildCables(); return { n: j.n, t: 0 }; }, 86400000),
  ];

  // ─── builders ───
  function buildConflict() {
    const j = W.conflict; if (!j) return;
    const max = Math.max(1, ...j.cells.map((c) => c.c.now));
    const cells = j.cells.filter((c) => c.c.now > 0).map((c) => {
      const surge = c.c.z >= 3 && (c.c.ratio ?? 9) >= 1.8 && c.c.now >= 20;
      const a = 0.06 + 0.34 * Math.sqrt(c.c.now / max);
      return { lat: Math.floor(c.lat / 2) * 2 + 1, lon: Math.floor(c.lon / 2) * 2 + 1, s: 2, sl: 2, fill: [...(surge ? RED : CREAM), a], line: surge ? [...RED, 0.9] : null };
    });
    setCells(conflictFill, conflictLine, cells, 9000);
  }
  function buildJam() {
    const j = W.jam; if (!j) return;
    const cells = [];
    for (const [lat, lon, n, bad] of j.c) {
      if (n < 3) continue;
      const sh = bad / n;
      const col = sh >= 0.4 && bad >= 4 ? RED : sh >= 0.1 ? AMB : CREAM;
      const a = sh >= 0.1 ? 0.18 + 0.5 * Math.min(1, sh) : 0.05;
      cells.push({ lat, lon, s: 1, sl: 1, fill: [...col, a], line: sh >= 0.1 ? [...col, 0.85] : null });
    }
    setCells(jamFill, jamLine, cells, 11000);
    // where we listen: each 250 nm circle, a faint hairline (no aircraft there ≠ no interference)
    setLines(jamCover, (j.cover || []).map(([la, lo]) => {
      const pts = []; for (let a = 0; a <= 360; a += 12) { const r = j.r / 6371, t = a * D2R, p = la * D2R;
        const p2 = Math.asin(Math.sin(p) * Math.cos(r) + Math.cos(p) * Math.sin(r) * Math.cos(t));
        pts.push([p2 / D2R, lo + Math.atan2(Math.sin(t) * Math.sin(r) * Math.cos(p), Math.cos(r) - Math.sin(p) * Math.sin(p2)) / D2R]); }
      return { pts, c: [...CREAM, 0.035] };
    }), 10000);
  }
  function buildMil() {
    const j = W.mil; if (!j) return;
    setLines(milLine, j.a.filter((a) => a.path.length > 1).map((a) => ({ pts: a.path, c: a.orbit?.orbit ? [...AMB, 0.95] : [...CREAM, 0.45] })), 12000);
  }
  function buildCables() {
    const j = W.cables; if (!j) return;
    const ls = [];
    for (const [, , parts] of j.c) for (const flat of parts) { const pts = []; for (let i = 0; i < flat.length; i += 2) pts.push([flat[i + 1], flat[i]]); ls.push({ pts, c: [...CABLE, 0.55] }); }
    setLines(cableLine, ls, 1200);
  }
  function buildFires() {
    const j = W.fires; if (!j) return;
    const n = j.c.length, pos = new Float32Array(n * 3), sz = new Float32Array(n), al = new Float32Array(n);
    j.c.forEach(([lat, lon, cnt, frp], i) => {
      frame.pos(lat, lon, 3000, _p); pos.set([_p.x, _p.y, _p.z], i * 3);
      sz[i] = 2 + Math.min(9, Math.log2(1 + frp / 10)); al[i] = Math.min(0.9, 0.25 + Math.log10(1 + cnt) * 0.3);
    });
    const g = firePts.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aS', new THREE.BufferAttribute(sz, 1)); g.setAttribute('aA', new THREE.BufferAttribute(al, 1));
  }

  function apply(L) {
    conflictFill.visible = conflictLine.visible = !!L.conflict.on;
    jamFill.visible = jamLine.visible = jamCover.visible = !!L.jam.on;
    milLine.visible = !!L.mil.on; cableLine.visible = !!L.cables.on; firePts.visible = !!L.fires.on;
  }

  // ─── names: nearest Natural Earth place ───
  function placeName(lat, lon) {
    const cs = host?.cities() || []; let best = null, bd = 1e9;
    for (const c of cs) { if (c.pop < 2e5) continue; const d = km(lat, lon, c.lat, c.lon); if (d < bd) { bd = d; best = c; } }
    if (!best) return `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`;
    return bd < 120 ? `${best.name} (${best.country})` : $t`${Math.round(bd / 10) * 10} km from ${best.name} (${best.country})`;
  }
  const regionName = (lat, lon) => { const cs = host?.cities() || []; let best = null, bd = 1e9; for (const c of cs) { if (c.pop < 3e5) continue; const d = km(lat, lon, c.lat, c.lon); if (d < bd) { bd = d; best = c; } } return best ? (bd < 250 ? best.name : `${best.country} · ${best.name}`) : '—'; };

  // ─── analysis: GNSS clusters, fusion, SITREP ───
  const A = { jamClusters: [], hot: [], sitrep: [], choke: [] };
  // a national Internet signal counts only when BGP or active probing sees it (the network telescope alone is noisy)
  const national = (o) => o.country > 0 && o.srcs.some((s) => s === 'bgp' || s === 'ping-slash24');
  // a chokepoint far below its level a year ago (structural, e.g. a closure or diversion), with a meaningful base
  const collapsed = (p) => p.dYoy != null && p.dYoy <= -40 && p.yoy >= 5;
  const odd = (p) => p.base >= 5 && Math.abs(p.z ?? 0) >= 2;   // (Kerch, Bering: a few ships a day swing ±300 %)
  // a national Internet outage both measurements agree on (BGP and active probing), still going = red
  const severe = (o) => national(o) && o.ongoing && o.srcs.includes('bgp') && o.srcs.includes('ping-slash24');
  function jamClusters() {
    const j = W.jam; if (!j) return [];
    const g = new Map(); for (const c of j.c) if (c[2] >= 2 && c[3] / c[2] >= 0.2 && c[3] >= 2) g.set(`${Math.floor(c[0])}:${Math.floor(c[1])}`, c);
    const seen = new Set(), out = [];
    for (const [k] of g) {
      if (seen.has(k)) continue;
      const q = [k], cl = []; seen.add(k);
      while (q.length) {
        const cur = q.pop(); cl.push(g.get(cur)); const [a, b] = cur.split(':').map(Number);
        for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) { const nk = `${a + da}:${b + db}`; if (g.has(nk) && !seen.has(nk)) { seen.add(nk); q.push(nk); } }
      }
      let n = 0, bad = 0, lost = 0, la = 0, lo = 0;
      for (const c of cl) { n += c[2]; bad += c[3]; lost += c[4]; la += c[0] * c[3]; lo += c[1] * c[3]; }
      if (bad < 3) continue;
      out.push({ id: 'jc' + k, lat: la / bad, lon: lo / bad, cells: cl.length, n, bad, lost, share: bad / n, name: regionName(la / bad, lo / bad) });
    }
    return out.sort((a, b) => b.bad - a.bad);
  }
  function analyse() {
    A.jamClusters = jamClusters();
    // ── fusion: 5° cells, one vote per independent source ──
    const F = new Map();
    const cell = (lat, lon) => { const k = `${Math.floor(lat / 5)}:${Math.floor(lon / 5)}`; let c = F.get(k); if (!c) F.set(k, (c = { k, sig: {}, w: 0, la: 0, lo: 0 })); return c; };
    const vote = (lat, lon, src, txt, w) => { const c = cell(lat, lon); c.la += lat * w; c.lo += lon * w; c.w += w; if (!c.sig[src] || c.sig[src].w < w) c.sig[src] = { txt, w }; };
    for (const c of W.conflict?.cells || []) if (c.c.z >= 3 && (c.c.ratio ?? 9) >= 1.8 && c.c.now >= 20) vote(c.lat, c.lon, 'conflito', $t`conflict reports ×${c.c.ratio ?? '∞'} (${fmt(c.c.now)}/24 h)`, 1 + Math.min(3, c.c.z / 5));
    for (const c of W.conflict?.cells || []) if (c.p.z >= 3 && (c.p.ratio ?? 9) >= 2 && c.p.now >= 20) vote(c.lat, c.lon, 'protestos', $t`protests ×${c.p.ratio ?? '∞'}`, 0.8);
    for (const jc of A.jamClusters) vote(jc.lat, jc.lon, 'gnss', $t`${Math.round(jc.share * 100)}% of aircraft with degraded GPS`, 1 + Math.min(2, jc.bad / 10));
    for (const a of W.mil?.a || []) if (a.orbit?.orbit) vote(a.orbit.lat, a.orbit.lon, 'isr', $t`${ROLE_S[a.role]} in orbit (${a.desc || a.t || a.cs})`, 1.2);
    const milN = new Map(); for (const [la, lo] of W.mil?.all || []) { const k = `${Math.floor(la / 5)}:${Math.floor(lo / 5)}`; const m = milN.get(k) || { n: 0, la: 0, lo: 0 }; m.n++; m.la += la; m.lo += lo; milN.set(k, m); }
    for (const m of milN.values()) if (m.n >= 6) vote(m.la / m.n, m.lo / m.n, 'militar', $t`${m.n} military aircraft airborne`, 0.6 + Math.min(1.5, m.n / 15));
    for (const f of W.fires?.c || []) if (f[3] >= 1500) vote(f[0], f[1], 'fogo', $t`thermal hotspot ${fmt(f[3])} MW`, 0.5);
    for (const o of W.net?.o || []) if (national(o) && o.ongoing) vote(o.lat, o.lon, 'internet', $t`national Internet outage (${o.srcs.join(', ')})`, 1.2);
    for (const e of W.hazards?.eq || []) if (e.mag >= 6) vote(e.lat, e.lon, 'natural', $t`earthquake M${e.mag.toFixed(1)}`, 1);
    for (const e of W.hazards?.gd || []) if (e.level === 'Red' || e.level === 'Orange') vote(e.lat, e.lon, 'natural', $t`${GDACS[e.type] || e.type} (${e.level === 'Red' ? $t('red') : $t('orange')} alert)`, e.level === 'Red' ? 1.3 : 0.8);
    for (const p of W.choke?.p || []) if (p.lat != null && ((odd(p) && Math.abs(p.dBase ?? 0) >= 12) || collapsed(p))) vote(p.lat, p.lon, 'estreito', collapsed(p) ? $t`${p.name} ${sgn(p.dYoy)}% vs a year ago` : $t`${p.name} ${sgn(p.dBase)}% transits`, 1);
    A.hot = [...F.values()].map((c) => {
      const srcs = Object.keys(c.sig), lat = c.la / c.w, lon = c.lo / c.w;
      return { id: 'h' + c.k, lat, lon, srcs, n: srcs.length, score: Object.values(c.sig).reduce((a, s) => a + s.w, 0), sig: c.sig, name: placeName(lat, lon) };
    }).filter((h) => h.n >= 2).sort((a, b) => b.n - a.n || b.score - a.score).slice(0, 12);
    // ── chokepoints ──
    A.choke = (W.choke?.p || []).slice();
    // ── SITREP ──
    const S = [];
    if (A.hot.length) S.push({ k: 'hot', d: A.hot[0], lv: A.hot[0].n >= 3 ? 'red' : 'amb', txt: $t`Convergence of ${A.hot[0].n} sources near ${A.hot[0].name}: ${Object.values(A.hot[0].sig).map((s) => s.txt).join('; ')}.` });
    if (A.jamClusters.length) {
      const top = A.jamClusters.slice(0, 3);
      S.push({ k: 'jam', d: top[0], lv: top[0].share >= 0.4 ? 'red' : 'amb', txt: $t`GNSS degraded now in ${A.jamClusters.length} zone${A.jamClusters.length > 1 ? 's' : ''}: ${top.map((c) => `${c.name} ${Math.round(c.share * 100)}% (${c.bad}/${c.n})`).join(', ')}.` });
    }
    const ck = (W.choke?.p || []).filter(odd).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    if (ck.length) S.push({ k: 'choke', d: ck[0], lv: ck[0].z <= -3 ? 'red' : 'amb', txt: $t`Chokepoints out of normal (week to ${W.choke.last}): ${ck.slice(0, 3).map((p) => $t`${p.name} ${sgn(p.dBase)}% vs 12 wk (z ${p.z.toFixed(1)})`).join(', ')}.` });
    else if (W.choke) S.push({ k: 'choke', d: null, lv: '', txt: $t`Chokepoints: all 28 within the last 12 weeks' normal (week to ${W.choke.last}).` });
    const cy = (W.choke?.p || []).filter(collapsed).sort((a, b) => a.dYoy - b.dYoy);
    if (cy.length) S.push({ k: 'choke', d: cy[0], lv: 'red', txt: $t`Traffic far below a year ago: ${cy.slice(0, 4).map((p) => $t`${p.name} ${fmt(p.wk, 1)}/day (${sgn(p.dYoy)}%)`).join(', ')}.` });
    const cs = (W.conflict?.k || []).filter((c) => c.conflict.z >= 3 && (c.conflict.ratio ?? 9) >= 1.5 && c.conflict.now >= 30).sort((a, b) => b.conflict.z - a.conflict.z);
    if (cs.length) S.push({ k: 'conflict', d: cs[0], lv: 'amb', txt: $t`Conflict reports rising: ${cs.slice(0, 4).map((c) => `${c.name} ×${c.conflict.ratio ?? '∞'}`).join(', ')} (24 h vs 7-day mean).` });
    if (W.mil) {
      const o = W.mil.a.filter((a) => a.orbit?.orbit), c = W.mil.counts;
      S.push({ k: 'mil', d: o[0] || null, lv: '', txt: $t`${fmt(W.mil.total)} military aircraft heard (ISR ${c.isr || 0}, refuelling ${c.tanker || 0}, transport ${c.transport || 0}, fighters ${c.fighter || 0})${o.length ? $t`; ${o.length} in orbit: ${o.slice(0, 3).map((a) => $t`${a.desc?.split(' ').slice(-2).join(' ') || a.t} near ${regionName(a.orbit.lat, a.orbit.lon)}`).join(', ')}` : ''}.` });
    }
    const nets = (W.net?.o || []).filter(national);
    if (nets.length) S.push({ k: 'net', d: nets[0], lv: nets.some(severe) ? 'red' : nets.some((o) => o.ongoing) ? 'amb' : '', txt: $t`Internet: anomalous national signal in ${nets.slice(0, 4).map((o) => `${o.name}${o.ongoing ? $t(' (ongoing)') : ''}`).join(', ')}.` });
    const big = (W.hazards?.eq || []).filter((e) => e.mag >= 6).sort((a, b) => b.mag - a.mag), red = (W.hazards?.gd || []).filter((e) => e.level === 'Red');
    if (big.length || red.length) S.push({ k: 'hz', d: big[0] || red[0], lv: red.length ? 'red' : 'amb', txt: $t`Hazards: ${[...big.slice(0, 2).map((e) => `M${e.mag.toFixed(1)} ${e.place}`), ...red.slice(0, 2).map((e) => $t`${GDACS[e.type] || e.type} red, ${e.country || e.name}`)].join('; ')}.` });
    if (W.hazards?.kp && W.hazards.kp.max24 >= 5) S.push({ k: 'kp', d: null, lv: 'amb', txt: $t`Geomagnetic storm (24 h max Kp ${W.hazards.kp.max24}): GNSS and HF degraded at high latitudes.` });
    A.sitrep = S;
    // the world's state, one sentence (top bar while the globe is up): level from the fusion only, so a long-running
    // structural fact (a closed strait) does not keep the bar red
    const h3 = A.hot.filter((h) => h.n >= 3), lvl = h3.length ? 2 : A.hot.length ? 1 : 0;
    const bits = [];
    if (A.hot.length) bits.push(A.hot.length > 1 ? $t`${A.hot.length} convergences` : $t('1 convergence'));
    if (A.jamClusters.length) bits.push($t`GNSS degraded in ${A.jamClusters.length} ${A.jamClusters.length > 1 ? $t('zones') : $t('zone')}`);
    const nck = (W.choke?.p || []).filter((p) => odd(p) || collapsed(p)).length;
    if (nck) bits.push($t`${nck} ${nck > 1 ? $t('chokepoints') : $t('chokepoint')} off normal`);
    A.state = { level: lvl, say: lvl ? (h3[0] ? $t`${h3[0].n} sources converge near ${h3[0].name}` + (bits.length > 1 ? ' · ' + bits.slice(1).join(' · ') : '') : bits.join(' · ')) : bits.length ? bits.join(' · ') : $t('The world is within normal') };
    globalThis.__world = A.state; dispatchEvent(new CustomEvent('corvo:world', { detail: A.state }));
    paint();
  }

  // ─── panel ───
  let box = null, tab = 1;
  function mount(el) { box = el; box.addEventListener('click', onClick); paint(); }
  function setTab(t) { tab = t; paint(); }
  function paint() {
    if (!box) return;
    const lv = (l) => (l === 'red' ? ' red' : l === 'amb' ? ' amb' : '');
    const z1 = (v) => (v == null ? '—' : v.toFixed(1));
    let h = '';
    if (tab === 1) h = $t`
      <h3>Global analysis <small>${A.sitrep.length ? $t('open-source fusion') : $t('gathering sources…')}</small></h3>
      <ol class="gw-sitrep">${A.sitrep.map((s, i) => `<li class="${lv(s.lv)}"><button type="button" data-w="s${i}">${esc(s.txt)}</button></li>`).join('')}</ol>
      ${A.hot.length ? $t`<h4>Convergences <small>≥ 2 independent sources · 5° cells</small></h4>
      <div class="gw-hot">${A.hot.slice(0, 6).map((h) => `<button type="button" class="gw-h${h.n >= 3 ? ' red' : ''}" data-w="${h.id}"><b>${h.n}</b><span>${esc(h.name)}</span><small>${esc(h.srcs.join(' · '))}</small></button>`).join('')}</div>` : ''}
      ${''}`;
    else if (tab === 2) {
      const cs = (W.conflict?.k || []).filter((c) => c.conflict.now >= 15).sort((a, b) => (b.conflict.z ?? 0) - (a.conflict.z ?? 0)).slice(0, 12);
      h = (A.jamClusters.length ? `<h4>${$t('GNSS interference now')} <small>${$t('degraded / heard')}</small></h4>
        <div class="gw-tb">${A.jamClusters.slice(0, 8).map((c) => `<button type="button" data-w="jz${c.id}" class="${c.share >= 0.4 ? 'red' : 'amb'}"><span>${esc(c.name)}</span><b>${Math.round(c.share * 100)}%</b><i>${c.bad}/${c.n}</i></button>`).join('')}</div>`
        : `<h4>${$t('GNSS interference now')}</h4><p class="gw-empty">${W.jam ? $t('No zone with ≥ 20% of aircraft degraded right now.') : $t('Listening… (first pass takes ~45 s)')}</p>`)
        + (cs.length ? `<h4>${$t('Conflict reports by country')} <small>${$t('24 h · ×7-day mean · z')}</small></h4>
        <div class="gw-tb">${cs.map((c) => `<button type="button" data-w="cf${c.cc}" class="${c.conflict.z >= 3 && (c.conflict.ratio ?? 9) >= 1.5 ? 'amb' : ''}"><span>${esc(c.name)}</span><b>${fmt(c.conflict.now)}</b><i>×${c.conflict.ratio ?? '—'}</i><i>${z1(c.conflict.z)}</i></button>`).join('')}</div>` : '');
    } else if (tab === 3) {
      const c = W.mil?.counts || {}, orb = (W.mil?.a || []).filter((a) => a.orbit?.orbit);
      h = W.mil ? `<h4>${$t('Military aircraft heard')} <small>${fmt(W.mil.total)}</small></h4>
        <div class="gw-roles">${['isr', 'tanker', 'bomber', 'fighter', 'transport', 'heli', 'other'].map((r) => `<div><b>${c[r] || 0}</b><span>${esc(ROLE[r])}</span></div>`).join('')}</div>
        <h4>${$t('ISR / tankers / bombers')} <small>${$t('last 2 h track')}</small></h4>
        <div class="gw-tb">${W.mil.a.slice().sort((a, b) => (b.orbit?.orbit ? 1 : 0) - (a.orbit?.orbit ? 1 : 0)).slice(0, 14).map((a) => `<button type="button" data-w="ob${a.hex}" class="${a.orbit?.orbit ? 'amb' : ''}"><span>${esc(a.cs || a.hex.toUpperCase())} · ${esc(a.t || '')}</span><b>${esc(ROLE_S[a.role])}</b><i>${a.orbit?.orbit ? $t('ORBIT') : a.alt != null ? fmt(a.alt) + ' ft' : '—'}</i></button>`).join('')}</div>
        ${orb.length ? '' : `<p class="gw-empty">${$t('No orbit (loiter) detected in the last 90 min.')}</p>`}` : `<p class="gw-empty">${$t('Loading…')}</p>`;
    } else if (tab === 4) {
      const nets = (W.net?.o || []).filter(national).slice(0, 10);
      h = (A.choke.length ? $t`<h4>Chokepoints <small>ships/day · 7 d vs 12 wk · vs year</small></h4>
      <div class="gw-ck">${A.choke.slice(0, 28).map((p) => `<button type="button" data-w="ck${p.id}" class="${collapsed(p) || (odd(p) && p.z <= -3) ? 'red' : odd(p) ? 'amb' : ''}"><span>${esc(p.name.replace(/ (Strait|Canal|Passage|Channel)$/, ''))}</span><b>${fmt(p.wk, 0)}</b><i>${sgn(p.dBase)}%</i><i>${sgn(p.dYoy)}%</i></button>`).join('')}</div>` : '')
        + (nets.length ? `<h4>${$t('National Internet signals')} <small>${$t('IODA · 24 h')}</small></h4>
        <div class="gw-tb">${nets.map((o) => `<button type="button" data-w="nt${o.iso}" class="${severe(o) ? 'red' : o.ongoing ? 'amb' : ''}"><span>${esc(o.name)}</span><b>${o.ongoing ? $t('NOW') : '24 h'}</b><i>${esc(o.srcs.join(' + '))}</i></button>`).join('')}</div>` : '');
    }
    box.innerHTML = h; box.hidden = !h;
  }
  const byId = (id) => {
    if (id[0] === 's') return A.sitrep[+id.slice(1)];
    if (id.startsWith('ck')) return { k: 'choke', d: A.choke.find((p) => 'ck' + p.id === id) };
    if (id[0] === 'h') return { k: 'hot', d: A.hot.find((h) => h.id === id) };
    if (id.startsWith('jz')) return { k: 'jam', d: A.jamClusters.find((c) => 'jz' + c.id === id) };
    if (id.startsWith('cf')) return { k: 'conflict', d: (W.conflict?.k || []).find((c) => 'cf' + c.cc === id) };
    if (id.startsWith('ob')) return { k: 'mil', d: (W.mil?.a || []).find((a) => 'ob' + a.hex === id) };
    if (id.startsWith('nt')) return { k: 'net', d: (W.net?.o || []).find((o) => 'nt' + o.iso === id) };
    return null;
  };
  const LAYER_OF = { hot: 'hot', jam: 'jamc', choke: 'choke', conflict: 'conflictk', mil: 'mil', net: 'net', hz: null, kp: null };
  function onClick(e) {
    const b = e.target.closest('[data-w]'); if (!b) return;
    const it = byId(b.dataset.w); const d = it?.d; if (!d || d.lat == null) return;
    let layer = LAYER_OF[it.k];
    if (it.k === 'hz') layer = d.mag != null ? 'eq' : 'gd';
    host.flyTo(d.lat ?? d.orbit?.lat, d.lon ?? d.orbit?.lon, it.k === 'choke' ? 1.6e6 : 2.6e6);
    if (layer) host.select({ layer, d });
  }

  // ─── labels on the globe ───
  function labels(add, range, L) {
    if (L.choke.on) for (const p of W.choke?.p || []) if (p.lat != null) {
      const an = odd(p) || collapsed(p), cls = collapsed(p) || (odd(p) && p.z <= -3) ? ' red' : an ? ' amb' : '';
      add('ck' + p.id, 6e6 + (p.cap || 0) / 100 + (an ? 1e7 : 0), p.lat, p.lon, 0, `gx-mk gw-ck-m${cls}`,
        `<i></i><b>${esc(p.short)}</b>${range < 1.2e7 || an ? `<span>${fmt(p.wk, 0)}/d ${p.dBase != null ? `${p.dBase >= 0 ? '▲' : '▼'}${Math.abs(p.dBase).toFixed(0)}%` : ''}</span>` : ''}`, 'choke', p);
    }
    if (L.hazards.on && W.hazards) {
      for (const e of W.hazards.eq) {
        const lv = e.alert === 'red' || e.alert === 'orange' || e.tsunami ? ' red' : e.mag >= 6 ? ' amb' : '';
        if (e.mag < 5.5 && range > 8e6) continue;
        add(e.id, 2e6 + e.mag * 1e5, e.lat, e.lon, 0, `gx-mk gw-eq${lv}`, `<i style="--s:${Math.round(6 + (e.mag - 4) * 6)}px"></i>${e.mag >= 6 || range < 4e6 ? `<span>M${e.mag.toFixed(1)}</span>` : ''}`, 'eq', e);
      }
      for (const e of W.hazards.gd) {
        const lv = e.level === 'Red' ? ' red' : e.level === 'Orange' ? ' amb' : '';
        if (!lv && range > 6e6) continue;
        add(e.id, 2.5e6 + (lv ? 1e6 : 0), e.lat, e.lon, 0, `gx-mk gw-gd${lv}`, `<b>${esc(e.type)}</b>${lv || range < 4e6 ? `<span>${esc(GDACS[e.type] || e.type)}</span>` : ''}`, 'gd', e);
      }
    }
    if (L.net.on) for (const o of W.net?.o || []) {
      const nat = national(o);
      if (!nat && (o.nAsn < 3 || range > 6e6)) continue;
      if (nat && !o.ongoing && range > 6e6) continue;
      const lv = severe(o) ? ' red' : nat && o.ongoing ? ' amb' : '';
      add('net' + o.iso, 3e6 + (nat ? 2e6 : 0) + o.nAsn, o.lat, o.lon, 0, `gx-mk gw-net${lv}`, `<b>${nat ? 'INTERNET' : $t('NETWORKS')}</b><span>${esc(o.iso)}${nat ? '' : ' · ' + o.nAsn}</span>`, 'net', o, 0, 16);
    }
    if (L.jam.on) for (const c of A.jamClusters.slice(0, 12)) add(c.id, 7e6 + c.bad * 1e3, c.lat, c.lon, 0, `gx-mk gw-jam${c.share >= 0.4 ? ' red' : ' amb'}`,
      `<b>GNSS ${Math.round(c.share * 100)}%</b>${range < 9e6 ? $t`<span>${c.bad}/${c.n} aircraft</span>` : ''}`, 'jamc', c, 0, -16);
    if (L.mil.on) for (const a of W.mil?.a || []) if (a.orbit?.orbit) add('orb' + a.hex, 6.5e6, a.orbit.lat, a.orbit.lon, 12000, 'gx-mk gw-orb', $t`<b>ORBIT</b><span>${esc(a.cs || a.t)} · ${a.orbit.mins} min</span>`, 'mil', a);
    if (L.conflict.on && range < 1.4e7) for (const c of (W.conflict?.k || []).filter((k) => k.lat != null && k.conflict.z >= 3 && (k.conflict.ratio ?? 9) >= 1.5 && k.conflict.now >= 30).slice(0, 10))
      add('ck_' + c.cc, 4e6 + c.conflict.z * 1e4, c.lat, c.lon, 0, 'gx-mk gw-cf', $t`<b>${esc(c.name)}</b><span>conflict ×${c.conflict.ratio ?? '∞'}</span>`, 'conflictk', c, 0, 18);
    for (const h of A.hot) add(h.id, 8e6 + h.n * 1e5, h.lat, h.lon, 0, `gx-mk gw-hotm${h.n >= 3 ? ' red' : ''}`, `<i></i><b>${h.n}</b>`, 'hot', h, -10, 0);
  }

  // ─── picking the GL layers (cells, fires, tracks) ───
  function pick(x, y, screen, ground, L) {
    const g = ground(x, y); if (!g) return null;
    if (L.jam.on && W.jam) { const c = W.jam.c.find((c) => c[2] >= 3 && Math.floor(c[0]) === Math.floor(g.lat) && Math.floor(c[1]) === Math.floor(g.lon)); if (c) return { layer: 'jamcell', d: { lat: c[0], lon: c[1], n: c[2], bad: c[3], lost: c[4] } }; }
    if (L.mil.on && W.mil) { let best = null, bd = 12 * 12; const s = { x: 0, y: 0 };
      for (const a of W.mil.a) for (let i = 0; i < a.path.length; i += 2) { const p = screen(a.path[i][0], a.path[i][1], 12000, s); if (!p) continue; const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; best = a; } }
      if (best) return { layer: 'mil', d: best }; }
    if (L.fires.on && W.fires) { let best = null, bd = 30; for (const f of W.fires.c) { const d = km(g.lat, g.lon, f[0], f[1]); if (d < bd) { bd = d; best = f; } } if (best) return { layer: 'fire', d: { lat: best[0], lon: best[1], n: best[2], frp: best[3], max: best[4], t: best[5], night: best[6] } }; }
    if (L.conflict.on && W.conflict) { const c = W.conflict.cells.find((c) => Math.floor(c.lat / 2) === Math.floor(g.lat / 2) && Math.floor(c.lon / 2) === Math.floor(g.lon / 2)); if (c) return { layer: 'conflictc', d: c }; }
    if (L.cables.on && W.cables) { let best = null, bd = 60; for (const [, name, parts] of W.cables.c) for (const f of parts) for (let i = 0; i < f.length; i += 2) { const d = km(g.lat, g.lon, f[i + 1], f[i]); if (d < bd) { bd = d; best = name; } } if (best) return { layer: 'cable', d: { name: best, lat: g.lat, lon: g.lon } }; }
    return null;
  }

  // ─── cards ───
  function card(s, row, badge) {
    const d = s.d, z = (v) => (v == null ? '—' : v.toFixed(1));
    const stat = (t, o) => row(t, `${fmt(o.now)}/24 h · base ${o.base == null ? '—' : fmt(o.base)} · ×${o.ratio ?? '—'} · z ${z(o.z)}`);
    if (s.layer === 'hot') return $t`<header><span class="gx-cap">CONVERGENCE · ${d.n} SOURCES</span><h3>${esc(d.name)}</h3></header>
      ${d.n >= 3 ? $t('<p class="gx-alert">THREE OR MORE INDEPENDENT SOURCES</p>') : ''}
      <ol class="gw-list">${Object.entries(d.sig).map(([k, v]) => `<li><b>${esc(k.toUpperCase())}</b>${esc(v.txt)}</li>`).join('')}</ol>
      <p class="gx-note">A 5° cell where independent sources flag something out of the ordinary at the same time. Correlation, not cause: open each layer to see the evidence.</p>`;
    if (s.layer === 'jamc' || s.layer === 'jamcell') {
      const share = d.bad / d.n;
      return $t`<header><span class="gx-cap">GNSS INTERFERENCE · LIVE</span><h3>${esc(d.name || placeName(d.lat, d.lon))}</h3>${badge('jam')}</header>
        <div class="gx-big ${share >= 0.1 ? 'dn' : 'up'}"><b>${Math.round(share * 100)}%</b><span>${d.bad} of ${d.n} aircraft</span></div>
        ${d.cells ? row($t('1° cells'), d.cells) : ''}${row($t('GPS lost → MLAT'), d.lost ?? 0)}${row($t('Centre'), `${d.lat.toFixed(2)}, ${d.lon.toFixed(2)}`)}
        <p class="gx-note">ADS-B v1/v2 aircraft with NACp &lt; 8 (the GPSJam rule; NIC &lt; 7 when there is no NACp), or positioned by multilateration after their own GPS failed. Deliberate interference (jamming or spoofing) is the most common cause where the share is high and persistent; a single aircraft may just be faulty equipment.</p>`;
    }
    if (s.layer === 'choke') {
      const sp = d.spark.filter((v) => v != null), lo = Math.min(...sp), hi = Math.max(...sp);
      const path = sp.length > 1 ? d.spark.map((v, i) => (v == null ? null : `${((i / (d.spark.length - 1)) * 300).toFixed(1)},${(46 - ((v - lo) / Math.max(1e-9, hi - lo)) * 42).toFixed(1)}`)).filter(Boolean).join(' ') : '';
      return $t`<header><span class="gx-cap">CHOKEPOINT · PORTWATCH</span><h3>${esc(d.name)}</h3>${badge('choke')}</header>
        <div class="gx-big ${(d.dBase ?? 0) >= 0 ? 'up' : 'dn'}"><b>${fmt(d.wk, 1)}</b><span>ships/day · ${sgn(d.dBase, 1)}%</span></div>
        ${path ? $t`<svg class="gx-spark" viewBox="0 0 300 48" preserveAspectRatio="none"><polyline points="${path}"/></svg><p class="gw-ax"><span>−90 d</span><span>7-day moving average</span><span>${esc(W.choke.last)}</span></p>` : ''}
        ${row($t('12-week baseline'), `${fmt(d.base, 1)} ± ${fmt(d.sd, 1)}`)}${row($t('Deviation (z)'), d.z == null ? '—' : d.z.toFixed(2))}${row($t('A year ago'), $t`${fmt(d.yoy, 1)}/day · ${sgn(d.dYoy, 1)}%`)}
        ${row($t('Tankers'), $t`${fmt(d.tanker, 1)}/day`)}${row($t('Tonnage/day'), d.cap != null ? $t`${fmt(d.cap / 1000)} kt · ${sgn(d.dCapYoy, 1)}% year` : '—')}
        <p class="gx-note">IMF PortWatch: daily transits from satellite AIS, published weekly (about a week behind). z = current week against the previous 12.</p>`;
    }
    if (s.layer === 'mil') {
      const o = d.orbit;
      return $t`<header><span class="gx-cap">MILITARY · ${esc(ROLE[d.role] || '')}</span><h3>${esc(d.cs || d.hex.toUpperCase())}</h3>${badge('mil')}</header>
        ${o?.orbit ? $t`<p class="gx-alert amb">IN ORBIT FOR ${o.mins} MIN</p>` : ''}
        ${row($t('Type'), esc(d.desc || d.t))}${row($t('Registration'), esc(d.reg))}${row('ICAO 24', esc(d.hex.toUpperCase()))}${row('Altitude', d.alt != null ? `${fmt(d.alt)} ft` : '—')}${row($t('Speed'), d.gs != null ? `${fmt(d.gs)} kt` : '—')}
        ${o ? row($t('Pattern (90 min)'), $t`${fmt(o.turn)}° of turning within ${o.rad} km radius`) : ''}${o?.orbit ? row($t('Orbit centre'), placeName(o.lat, o.lon)) : ''}
        <p class="gx-note">Track of the last 2 h (adsb.lol). Orbit = ≥ 540° of turning within ≤ 160 km for ≥ 40 min: the typical pattern of surveillance, refuelling or air alert. Many military flights don't transmit.</p>`;
    }
    if (s.layer === 'conflictc') return $t`<header><span class="gx-cap">CONFLICT · 2° CELL</span><h3>${esc(d.place.split(',')[0])}</h3>${badge('conflict')}</header>
      ${row($t('Most-cited place'), esc(d.place))}${stat($t('Material conflict'), d.c)}${stat($t('Protests'), d.p)}
      <p class="gx-note">GDELT: machine-coded news (CAMEO 18–20 assault, fighting, mass violence; 14 protest), one article = one report. Sample of 1 file in 4 (24 h) and 1 in 8 (7 days). Measures media attention, not casualties.</p>`;
    if (s.layer === 'conflictk') return $t`<header><span class="gx-cap">CONFLICT · COUNTRY</span><h3>${esc(d.name)}</h3>${badge('conflict')}</header>
      ${stat($t('Material conflict'), d.conflict)}${stat($t('Protests'), d.protest)}${row($t('Mean tone'), d.tone)}
      ${d.urls.length ? `<ol class="gx-heads">${d.urls.map((u) => `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a></li>`).join('')}</ol>` : ''}
      <p class="gx-note">GDELT 2.0, 24 h against the daily mean of the previous 7 days. Leads to investigate, not confirmed facts.</p>`;
    if (s.layer === 'eq') return $t`<header><span class="gx-cap">EARTHQUAKE · USGS</span><h3>M${d.mag.toFixed(1)} · ${esc(d.place)}</h3>${badge('hazards')}</header>
      ${d.tsunami ? $t('<p class="gx-alert">TSUNAMI BULLETIN</p>') : ''}${row($t('Time (UTC)'), new Date(d.t * 1000).toISOString().slice(0, 16).replace('T', ' '))}${row($t('Depth'), `${fmt(d.depth, 1)} km`)}
      ${row('PAGER', esc(d.alert || '—'))}${row($t('Felt by'), d.felt ? $t`${fmt(d.felt)} reports` : '—')}${row($t('Significance'), d.sig)}
      <ol class="gx-heads"><li><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">USGS page</a></li></ol>`;
    if (s.layer === 'gd') return `<header><span class="gx-cap">${esc((GDACS[d.type] || d.type).toUpperCase())} · GDACS</span><h3>${esc(d.name)}</h3>${badge('hazards')}</header>
      ${d.level !== 'Green' ? $t`<p class="gx-alert${d.level === 'Orange' ? ' amb' : ''}">${d.level === 'Red' ? $t('RED') : $t('ORANGE')} ALERT</p>` : ''}
      ${row($t('Severity'), esc(d.sev))}${row($t('Country'), esc(d.country))}${row($t('Since'), esc(d.from?.slice(0, 16).replace('T', ' ')))}${row($t('Until'), esc(d.to?.slice(0, 16).replace('T', ' ')))}
      ${d.url ? $t`<ol class="gx-heads"><li><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">GDACS report</a></li></ol>` : ''}
      ${W.hazards.kp ? $t`<p class="gx-note">Kp index now ${W.hazards.kp.now} (24 h max ${W.hazards.kp.max24}).</p>` : ''}`;
    if (s.layer === 'net') return $t`<header><span class="gx-cap">INTERNET · IODA</span><h3>${esc(d.name)}</h3>${badge('net')}</header>
      ${national(d) ? $t`<p class="gx-alert${d.ongoing ? '' : ' amb'}">ANOMALOUS NATIONAL SIGNAL${d.ongoing ? $t(' · ONGOING') : ''}</p>` : d.country > 0 ? $t('<p class="gx-note">National signal only on the network telescope (noisy): not confirmed by BGP or active probing.</p>') : ''}
      ${row($t('Signal sources'), esc(d.srcs.join(', ') || '—'))}${row($t('Affected networks (ASN)'), d.nAsn)}${row($t('Start'), new Date(d.start * 1000).toISOString().slice(0, 16).replace('T', ' '))}
      ${d.asns.length ? `<ol class="gw-list">${d.asns.map((a) => `<li><b>${esc(a.src)}</b>${esc(a.n)}</li>`).join('')}</ol>` : ''}
      <p class="gx-note">IODA measures reachability (BGP, active probes, network telescope). It may be a power cut, censorship, a cable fault or maintenance.</p>`;
    if (s.layer === 'fire') return $t`<header><span class="gx-cap">ACTIVE FIRE · VIIRS</span><h3>${esc(placeName(d.lat, d.lon))}</h3>${badge('fires')}</header>
      ${row($t('Detections (0.25°, 24 h)'), d.n)}${row($t('Radiative power'), $t`${fmt(d.frp)} MW (max ${fmt(d.max)})`)}${row($t('Night-time'), d.night)}${row($t('Latest'), d.t ? $t`${ago(d.t)} ago` : '—')}
      <p class="gx-note">NASA FIRMS. Includes gas flares and industry (fixed sources); in conflict zones, new hotspots may indicate strikes or fires.</p>`;
    if (s.layer === 'cable') return $t`<header><span class="gx-cap">SUBMARINE CABLE</span><h3>${esc(d.name)}</h3>${badge('cables')}</header>
      <p class="gx-note">TeleGeography Submarine Cable Map (CC BY-SA 4.0). Approximate routes.</p>`;
    return null;
  }

  function beforeRender(range) {
    const px = Math.min(2, devicePixelRatio || 1);
    firePts.material.uniforms.uPx.value = px; firePts.material.uniforms.uK.value = range > 8e6 ? 0.7 : range < 1.5e6 ? 1.6 : 1;
    cableLine.material.uniforms.uA.value = range > 1e7 ? 0.6 : 1;
  }

  const owner = { hot: null, jamc: 'jam', jamcell: 'jam', eq: 'hazards', gd: 'hazards', conflictc: 'conflict', conflictk: 'conflict', fire: 'fires', cable: 'cables', choke: 'choke', mil: 'mil', net: 'net' };
  return { layers, FRESH, owner, polls, apply, mount, setTab, labels, pick, card, beforeRender, bind(h) { host = h; }, data: W, analysis: A };
}
