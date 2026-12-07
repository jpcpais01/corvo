// INTENÇÃO — what each aircraft and ship is about to do, from its own track (geometry, not guesses about people):
//  aircraft: on final for which runway and touchdown time · descending toward which airfield · departure and filed route
//    (callsign route database, adsb.lol) · holding · orbiting a place (rotorcraft: police / medical / press likely) ·
//    lawnmower survey legs (aerial mapping / LiDAR) · military callsigns · a 10-minute projected path (constant turn
//    and speed, or the runway when on final).
//  ships: entering or leaving the Tagus · the declared destination · the likely berth from type + heading (container,
//    cruise, tanker, bulk, naval) with an ETA · anchoring / moored / fishing · loitering or survey patterns.
// Every line says how it was inferred. Projected paths are drawn in the 3D city as dashed lines with +1/+5/+10 min ticks.
import * as THREE from 'three';
import { registerLayer, geo } from '../../layers/registry.js';
import { createLabels } from '../../layers/labels.js';
import { theatre } from './panel.js';
import { report, esc, hm, kmBetween } from './bus.js';
import { planes, ships, startTracks, onTracks, want, dist, bearing, angDiff, turned, move, feedStats } from './tracks.js';
import { $t } from '../../i18n/index.js';

const FT = 0.3048, KT = 0.514444;
// runway landing ends: [airfield, runway, threshold lat, lon, landing heading °true] (others: approximate, ±200 m)
const RWY = [
  ['LPPT', '02', 38.76643, -9.14390, 22.7], ['LPPT', '20', 38.79233, -9.13005, 202.7],   // LPPT from the eAIP AD 2.12
  ['LPMT', '01', 38.6912, -9.0398, 12], ['LPMT', '19', 38.7184, -9.0329, 192], ['LPMT', '08', 38.7063, -9.0517, 82], ['LPMT', '26', 38.7069, -9.0182, 262],
  ['LPCS', '17', 38.7329, -9.3576, 168], ['LPCS', '35', 38.7180, -9.3540, 348],
  ['LPAR', '04', 38.8770, -9.0350, 42], ['LPST', '17', 38.8410, -9.3410, 172], ['LPST', '35', 38.8215, -9.3370, 352],
];
const AF = { LPPT: [$t('Humberto Delgado (Lisbon)'), 38.7742, -9.1342], LPMT: [$t('Air Base 6 Montijo'), 38.7039, -9.0359], LPCS: ['Cascais-Tires', 38.7256, -9.3553], LPAR: ['Alverca (OGMA)', 38.8833, -9.0300], LPST: [$t('Air Base 1 Sintra'), 38.8311, -9.3394] };
const MIL = /^(NATO|RCH|RRR|CTM|FAF|GAF|IAM|BAF|NAF|HUAF|PLF|CFC|ASY|AME|SHF|HKY|CNV|PAT|VVV|LAGR|DUKE|FORTE|AIO|MMF|BRK|SPAR|SAM)\d*/;
// Tagus terminals by cargo: [name, lat, lon, kinds]
const TERM = [
  [$t('Alcântara Container Terminal'), 38.7017, -9.1700, ['container', 'cargo']], [$t('Santa Apolónia Container Terminal'), 38.7155, -9.1145, ['container', 'cargo']],
  [$t('Lisbon Cruise Terminal'), 38.7105, -9.1235, ['cruise', 'passenger']], [$t('Beato / Poço do Bispo Multipurpose Terminal'), 38.7365, -9.0985, ['bulk', 'cargo']],
  [$t('Trafaria Silos'), 38.6720, -9.2365, ['bulk']], [$t('Barreiro (Atlanport / liquid bulk)'), 38.6575, -9.0760, ['tanker', 'bulk']],
  [$t('Steelworks / Seixal'), 38.6395, -9.0995, ['bulk', 'cargo']], [$t('Lisbon Naval Base (Alfeite)'), 38.6730, -9.1500, ['military']],
  [$t('Pedrouços Dock'), 38.6935, -9.2245, ['fishing']], [$t('Tagus Anchorage (Paço de Arcos)'), 38.6850, -9.2900, ['anchor']],
  // river ferries (Transtejo / Soflusa piers): AIS type 60–69 under 140 m and the 40s high-speed catamarans are ferries,
  // not cruise ships (until Dec 7 every Soflusa catamaran was "→ Terminal de Cruzeiros")
  ['Cais do Sodré', 38.7056, -9.1453, ['ferry']], ['Terreiro do Paço', 38.7068, -9.1335, ['ferry']], ['Cacilhas', 38.6873, -9.1477, ['ferry']],
  ['Barreiro', 38.6585, -9.0738, ['ferry']], ['Seixal', 38.6436, -9.1017, ['ferry']], ['Montijo (Cais do Seixalinho)', 38.7041, -8.9909, ['ferry']],
  ['Belém', 38.6955, -9.2010, ['ferry']], ['Trafaria', 38.6726, -9.2338, ['ferry']], ['Porto Brandão', 38.6754, -9.2153, ['ferry']],
];
const shipKind = (t, L) => (t >= 70 && t < 80 ? (L > 150 ? 'container' : 'cargo') : t >= 80 && t < 90 ? 'tanker' : t >= 60 && t < 70 ? (L > 140 ? 'cruise' : 'ferry') : t >= 40 && t < 50 ? 'ferry' : t === 30 ? 'fishing' : t === 35 ? 'military' : t === 52 ? 'tug' : t === 36 || t === 37 ? 'pleasure' : 'other');
const NAV = { 1: 'fundeado', 5: 'atracado', 7: 'a pescar', 2: 'sem governo', 3: 'manobra restrita', 6: 'encalhado' };
const DEST = [[/PT\s?LIS|LISBO|LISBON|^LIS$/, 'Lisboa'], [/SETUB|PT\s?SET/, 'Setúbal'], [/SINES|PT\s?SIE/, 'Sines'], [/LEIXO|PORTO|PT\s?LEI/, 'Leixões'], [/BARREIRO/, 'Barreiro'], [/SEIXAL/, 'Seixal'], [/FUNCHAL|MADEIRA/, 'Funchal'], [/AZOR|PONTA DELGADA/, $t('Azores')]];
const destName = (d) => { const u = (d || '').toUpperCase(); for (const [re, n] of DEST) if (re.test(u)) return n; return d || ''; };

export function initIntent({ scene, camera, canvas, invalidate = () => {}, marks }) {
  let on = false, panel = null, sel = null;
  const intents = new Map();   // id → { id, dom, subj, lat, lon, alt, what, how[], eta?, pred[[lat, lon, altFt, s]], sev, cls }
  const routes = new Map(); let routeQ = new Set(), routeAt = 0;
  const labels = createLabels(camera, canvas, 'int');
  const paths = new THREE.Group(); paths.visible = false; scene.add(paths);
  const mat = new THREE.LineDashedMaterial({ color: 0x7fe7ff, dashSize: 90, gapSize: 60, transparent: true, opacity: 0.8, depthWrite: false, fog: false });
  const matA = new THREE.LineDashedMaterial({ color: 0xffb020, dashSize: 90, gapSize: 60, transparent: true, opacity: 0.85, depthWrite: false, fog: false });

  // constant-turn, constant-speed projection (turn rate from the last minute, capped at a standard-rate turn)
  function project(h, mins, { gs, vr, alt, floor = 0 } = {}) {
    const f = h[h.length - 1], W = h.filter((x) => x.t > f.t - 60);
    const rate = W.length >= 3 && W[W.length - 1].t - W[0].t > 20 ? Math.max(-3, Math.min(3, turned(W, 60, f.t) / (W[W.length - 1].t - W[0].t))) : 0;
    let [lat, lon] = [f.lat, f.lon], c = f.trk ?? f.cog ?? 0, z = alt ?? 0; const out = [], v = gs;
    for (let s = 0; s <= mins * 60; s += 10) { if (s) { c += rate * 10; [lat, lon] = move(lat, lon, c, v * 10); z = Math.max(floor, z + ((vr || 0) / 60) * 10); } out.push([lat, lon, z, s]); }
    return out;
  }
  // legs of near-constant course (≥ 1.2 km) in the last 30 min
  function legs(h) {
    const L = []; let a = null, c0 = null, last = null;
    for (const f of h) {
      if (last && dist(last, f) < 120) continue;
      if (last) { const b = bearing(last, f); if (c0 == null) { c0 = b; a = last; } else if (Math.abs(angDiff(c0, b)) > 12) { if (dist(a, last) > 1200) L.push({ a, b: last, c: bearing(a, last) }); a = last; c0 = b; } }
      last = f;
    }
    if (a && last && dist(a, last) > 1200) L.push({ a, b: last, c: bearing(a, last) });
    return L;
  }
  const survey = (L) => { let n = 1; for (let i = 1; i < L.length; i++) n = Math.abs(Math.abs(angDiff(L[i - 1].c, L[i].c)) - 180) < 20 ? n + 1 : 1; return n >= 3 ? n : 0; };
  function placeName(lat, lon) {
    const P = window.__deepPlaces; if (!P) return `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`;
    let best = null, bd = 1e9; for (const p of P) { const d = kmBetween(lat, lon, p[1], p[2]); if (d < bd) { bd = d; best = p; } }
    return bd < 2.5 ? best[0] : `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`;
  }

  function air(now) {
    for (const p of planes.values()) {
      const h = p.h, f = h[h.length - 1]; if (!f || now - f.t > 60) { intents.delete('a:' + p.hex); continue; }
      const who = p.cs || p.reg || p.hex, gs = (f.gs ?? 0) * KT, vr = f.vr ?? 0, alt = f.alt;
      const base = { id: 'a:' + p.hex, dom: 'air', subj: who, lat: f.lat, lon: f.lon, alt: Math.max(0, alt), sev: 0, how: [], type: p.type };
      if (alt < 0) { intents.delete(base.id); continue; }
      const r = routes.get(p.cs);
      if (/^[A-Z]{3}\d/.test(p.cs || '') && !routes.has(p.cs)) routeQ.add(p.cs);
      const routeTxt = r?.ap?.length >= 2 ? `${r.ap[0][0] || r.ap[0][1]} → ${r.ap[r.ap.length - 1][0] || r.ap[r.ap.length - 1][1]}` : '';
      let it = null;
      // 1. on final
      for (const [af, rw, la, lo, hd] of RWY) {
        const d = kmBetween(f.lat, f.lon, la, lo); if (d > 25) continue;
        const brgTo = bearing({ lat: f.lat, lon: f.lon }, { lat: la, lon: lo }), along = d * Math.cos(angDiff(hd, brgTo) * Math.PI / 180), xt = Math.abs(d * Math.sin(angDiff(hd, brgTo) * Math.PI / 180));
        if (along > 0 && xt < 1.5 + along * 0.06 && Math.abs(angDiff(hd, f.trk ?? 0)) < 25 && alt < 400 + along * 330 * 1.4 && vr < 300 && gs > 25) {
          const eta = (along * 1000) / gs;
          const pred = [[f.lat, f.lon, alt, 0], [la, lo, 0, eta]];
          it = { ...base, cls: 'final', what: $t`Final approach runway ${rw} · ${AF[af][0]}`, eta: now + eta, how: [$t`aligned with runway ${rw} (Δ ${Math.round(Math.abs(angDiff(hd, f.trk ?? 0)))}°), ${along.toFixed(1)} km from the threshold, ${Math.round(alt)} ft (3° glide path ≈ ${Math.round(along * 318)} ft)`, $t`touchdown at ${hm(now + eta)} (in ${Math.max(1, Math.round(eta / 60))} min) at ${Math.round(f.gs)} kt`], pred };
          break;
        }
      }
      // 2. holding / orbit / survey
      if (!it && h.length > 10) {
        const T12 = turned(h, 720, f.t), T20 = turned(h, 1200, f.t), H20 = h.filter((x) => x.t > f.t - 1200);
        const cLat = H20.reduce((s, x) => s + x.lat, 0) / H20.length, cLon = H20.reduce((s, x) => s + x.lon, 0) / H20.length;
        const rad = Math.max(...H20.map((x) => kmBetween(x.lat, x.lon, cLat, cLon)));
        const nearAF = Object.entries(AF).some(([, [, la, lo]]) => kmBetween(cLat, cLon, la, lo) < 4);
        const nLegs = survey(legs(H20));
        const heli = /A7/.test(p.cat || '');
        if (nLegs) it = { ...base, cls: 'survey', sev: 0, what: $t`Aerial survey in strips over ${placeName(cLat, cLon)}`, how: [$t`${nLegs} parallel passes in alternating directions ("lawnmower" pattern)`, $t('typical of photogrammetry, LiDAR or mapping')], pred: null, center: [cLat, cLon] };
        else if (Math.abs(T20) > 700 && rad < 4 && alt < 6000 && !nearAF) it = { ...base, cls: 'orbit', sev: (now - p.first[0]) > 1500 ? 1 : 0, what: $t`${heli ? $t('Helicopter') : $t('Aircraft')} orbiting over ${placeName(cLat, cLon)}`, how: [$t`${Math.round(Math.abs(T20) / 360)} turns in 20 min, radius ${rad.toFixed(1)} km, ${Math.round(alt)} ft`, heli ? $t('a helicopter orbiting a point: police, medical emergency or press is most likely') : $t('persistent fixed-wing orbit: surveillance, aerial photography or calibration'), $t('nothing can be concluded about who is on the ground')], pred: null, center: [cLat, cLon], r: rad };
        else if (Math.abs(T12) > 540 && alt > 3000) it = { ...base, cls: 'hold', sev: 0, what: $t`Holding at ${Math.round(alt / 100) * 100} ft`, how: [$t`${Math.round(Math.abs(T12))}° of turning in 12 min without progress`, $t('waiting its turn to land: congestion or weather')], pred: null, center: [cLat, cLon] };
      }
      // 3. descending toward an airfield / departing
      if (!it) {
        let best = null;
        // which fields this aircraft can use: airliners land at Humberto Delgado (Montijo/Sintra are air bases, Cascais and
        // Alverca too short); a filed route ending elsewhere means it is not landing here at all
        const destCode = r?.ap?.length >= 2 ? r.ap[r.ap.length - 1][1] : '';
        const big = /A[345]/.test(p.cat || '') && !MIL.test(p.cs || '');
        const ok = (code) => (destCode ? destCode === code : big ? code === 'LPPT' : true);
        if (vr < -300 && alt < 14000 && gs > 30) for (const [code, [nm, la, lo]] of Object.entries(AF).filter(([c]) => ok(c))) {
          const d = kmBetween(f.lat, f.lon, la, lo) * 1000, toward = Math.abs(angDiff(f.trk ?? 0, bearing({ lat: f.lat, lon: f.lon }, { lat: la, lon: lo }))) < 70;
          const tDown = (alt / -vr) * 60, tGo = d / gs, k = tDown / Math.max(1, tGo);
          if (toward && k > 0.35 && k < 3 && (!best || Math.abs(Math.log(k)) < best.s)) best = { code, nm, s: Math.abs(Math.log(k)), tGo, d };
        }
        if (best) it = { ...base, cls: 'descent', what: $t`Descending to ${best.nm}`, eta: now + best.tGo * 1.25, how: [$t`descending at ${Math.round(-vr)} ft/min from ${Math.round(alt)} ft, ${(best.d / 1000).toFixed(0)} km out and pointing at the airfield${destCode ? $t(' · confirmed by the filed route') : big ? $t(' · airliner: only Humberto Delgado can take it') : ''}`, $t`estimated arrival ~${hm(now + best.tGo * 1.25)}${routeTxt ? $t` · filed route ${routeTxt}` : ''}`] };
        else {
          const [ft0, la0, lo0, al0] = p.first, fromAF = Object.entries(AF).find(([, [, la, lo]]) => kmBetween(la0, lo0, la, lo) < 8);
          if (vr > 500 && fromAF && al0 < 3000) it = { ...base, cls: 'depart', what: $t`Departure from ${fromAF[1][0]}${routeTxt ? ` · ${routeTxt}` : ''}`, how: [`a subir a ${Math.round(vr)} ft/min, ${Math.round(alt)} ft, rumo ${Math.round(f.trk ?? 0)}°`, routeTxt ? $t('route: callsign database (adsb.lol)') : $t('destination unknown (callsign with no public route)')] };
          else if (gs > 40) it = { ...base, cls: 'transit', what: `${vr > 300 ? $t('Climbing') : vr < -300 ? $t('Descending') : alt > 20000 ? $t('Cruising') : $t('Level flight')} a ${Math.round(alt / 100) * 100} ft${routeTxt ? ` · ${routeTxt}` : ''}`, how: [`${Math.round(f.gs)} kt, rumo ${Math.round(f.trk ?? 0)}°, ${vr > 300 ? 'a subir' : vr < -300 ? 'a descer' : 'nivelado'}`] };
        }
      }
      if (!it) { intents.delete(base.id); continue; }
      if (MIL.test(p.cs || '')) { it.how.push($t`military callsign (${p.cs})`); it.mil = 1; }
      if (!it.pred) it.pred = project(h, 10, { gs, vr: it.cls === 'transit' ? 0 : vr, alt, floor: 0 });
      intents.set(base.id, it);
    }
    for (const k of [...intents.keys()]) if (k.startsWith('a:') && !planes.has(k.slice(2))) intents.delete(k);
  }

  function sea(now) {
    for (const v of ships.values()) {
      const h = v.h, f = h[h.length - 1], id = 's:' + v.mmsi;
      if (!f || now - f.t > 900) { intents.delete(id); continue; }
      const kind = shipKind(v.type, v.L), who = v.name || `MMSI ${v.mmsi}`, sog = f.sog ?? 0;
      const base = { id, dom: 'sea', subj: who, lat: f.lat, lon: f.lon, alt: 0, sev: 0, how: [], kind };
      const dn = destName(v.dest);
      let it;
      if (NAV[f.nav] && sog < 0.8) it = { ...base, cls: 'still', what: `${NAV[f.nav][0].toUpperCase() + NAV[f.nav].slice(1)}${dn ? $t` · declared destination ${dn}` : ''}`, how: [$t`AIS status: ${NAV[f.nav]}`] };
      else if (sog < 0.5) it = { ...base, cls: 'still', what: $t('Stopped'), how: [$t`${(sog * 1.944).toFixed(1)} knots`] };
      else {
        const H = h.filter((x) => x.t > f.t - 1800), nLegs = survey(legs(H)), T = turned(H, 1800, f.t);
        if (nLegs) it = { ...base, cls: 'survey', what: $t`Survey in strips (${nLegs} passes)`, how: [$t('parallel passes in alternating directions: hydrography, sonar or dredging')] };
        else if (Math.abs(T) > 600 && kind !== 'tug' && kind !== 'pleasure') it = { ...base, cls: 'loiter', sev: kind === 'other' ? 1 : 0, what: $t('Loitering in circles'), how: [$t`${Math.round(Math.abs(T))}° of turning in 30 min with no apparent destination`] };
        else {
          // entering / leaving the Tagus only means something at the river mouth (west of Belém–Trafaria); in the inner
          // estuary a north–south course is a crossing, anything else is just sailing
          const crs = f.cog ?? f.hdg ?? 0, mouth = f.lon < -9.22 && f.lon > -9.45 && kind !== 'ferry';
          const cross = Math.abs(angDiff(crs, 0)) < 50 || Math.abs(angDiff(crs, 180)) < 50;
          const dir = mouth ? (Math.abs(angDiff(crs, 75)) < 60 ? $t('entering the Tagus') : Math.abs(angDiff(crs, 255)) < 60 ? $t('heading out to the Atlantic') : 'a navegar') : f.lon > -9.25 && cross ? 'a atravessar o Tejo' : 'a navegar';
          // likely berth: a terminal that takes this kind of ship, ahead of the bow
          let best = null;
          for (const [nm, la, lo, ks] of TERM) {
            if (!ks.includes(kind) && !(kind === 'cargo' && ks.includes('container'))) continue;
            const d = kmBetween(f.lat, f.lon, la, lo), off = Math.abs(angDiff(crs, bearing({ lat: f.lat, lon: f.lon }, { lat: la, lon: lo })));
            if (off < 55 && d > 0.3 && (!best || d < best.d)) best = { nm, la, lo, d };
          }
          const eta = best ? (best.d * 1000 * 1.25) / Math.max(1, sog) : null;
          it = { ...base, cls: 'move', what: `${dir[0].toUpperCase() + dir.slice(1)}${best ? ` → ${best.nm}` : ''}`, eta: eta ? now + eta : null,
            how: [$t`${(sog * 1.944).toFixed(1)} knots, heading ${Math.round(crs)}°${now - f.t > 180 ? $t` (last position ${Math.round((now - f.t) / 60)} min ago)` : ''}${dn ? $t` · destination declared in AIS: ${dn}` : ''}`, best ? $t`likely terminal by type (${kind}) and heading, arrival ~${hm(now + eta)}` : $t('no compatible terminal ahead')],
            pred: best ? [[f.lat, f.lon, 0, 0], [best.la, best.lo, 0, eta]] : project(h, 20, { gs: sog, vr: 0, alt: 0 }) };
        }
      }
      if (!it.pred) it.pred = null;
      intents.set(id, it);
    }
    for (const k of [...intents.keys()]) if (k.startsWith('s:') && !ships.has(k.slice(2)) && !ships.has(+k.slice(2))) intents.delete(k);
  }

  async function fetchRoutes() {
    if (!routeQ.size || Date.now() - routeAt < 20000) return;
    routeAt = Date.now(); const cs = [...routeQ].slice(0, 50); routeQ = new Set([...routeQ].slice(50));
    try { const j = await (await fetch('/api/corvo?k=routes&cs=' + cs.join(','))).json(); for (const c of cs) routes.set(c, j.routes?.[c] || null); } catch { for (const c of cs) routes.set(c, null); }
  }

  function think() {
    const now = Date.now() / 1000;
    air(now); sea(now); fetchRoutes();
    report('intent', [...intents.values()].filter((i) => ['orbit', 'survey', 'loiter'].includes(i.cls) || (i.mil && i.dom === 'air')).map((i) => ({ id: 'i:' + i.id + ':' + i.cls, sev: i.sev, kind: 'INTENÇÃO', title: `${i.subj}: ${i.what}`, where: i.how[0], lat: i.lat, lon: i.lon, t: now, layer: 'intencao' })));
    paint();
  }

  function paint() {
    if (!on) return;
    for (const c of [...paths.children]) { paths.remove(c); c.geometry.dispose(); }
    const L = [];
    for (const i of intents.values()) {
      if (i.cls === 'transit' && i.alt > 15000 && sel !== i.id) continue;   // airliners crossing high above: list only
      const [x, y] = geo.toLocal(i.lat, i.lon), z = i.alt * FT;
      const hot = ['orbit', 'survey', 'loiter', 'final', 'descent'].includes(i.cls) || sel === i.id || i.mil;
      if (hot || i.dom === 'sea') L.push({ x, y, z: Math.max(25, z), maxD: 90000, cls: `int-pin s${i.sev}${sel === i.id ? ' sel' : ''}`, html: `<i></i><b>${esc(i.subj)}</b><span>${esc(short(i))}</span>`, onClick: () => select(i.id) });
      if (i.pred && (hot || i.dom === 'sea')) {
        const pts = i.pred.map(([la, lo, al]) => { const [px, py] = geo.toLocal(la, lo); return new THREE.Vector3(px, Math.max(8, al * FT), -py); });
        const g = new THREE.BufferGeometry().setFromPoints(pts), ln = new THREE.Line(g, i.sev ? matA : mat); ln.computeLineDistances(); ln.frustumCulled = false; paths.add(ln);
      }
    }
    labels.set(L); labels.show(true); paths.visible = true; invalidate();
    paintSide();
  }
  const short = (i) => ({ final: `final ${i.eta ? hm(i.eta) : ''}`, descent: 'a descer', depart: 'partida', hold: 'espera', orbit: $t('orbit'), survey: 'levantamento', loiter: 'a pairar', move: i.eta ? `ETA ${hm(i.eta)}` : 'a navegar', still: 'parado', transit: $t('transit') }[i.cls] || i.cls);
  function paintSide() {
    if (!panel) return;
    const I = [...intents.values()], fs = feedStats();
    const grp = [[$t('Attention'), I.filter((i) => ['orbit', 'survey', 'loiter'].includes(i.cls) || i.mil)], ['A aterrar', I.filter((i) => i.cls === 'final' || i.cls === 'descent').sort((a, b) => (a.eta || 0) - (b.eta || 0))], [$t('Departures'), I.filter((i) => i.cls === 'depart')], [$t('Holding'), I.filter((i) => i.cls === 'hold')], [$t('Ships'), I.filter((i) => i.dom === 'sea' && !['loiter', 'survey'].includes(i.cls)).sort((a, b) => (b.cls === 'move') - (a.cls === 'move'))], [$t('Air traffic'), I.filter((i) => i.cls === 'transit')]];
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b>${I.filter((i) => i.dom === 'air').length}</b><span>aircraft read</span></div><div><b>${I.filter((i) => i.cls === 'final' || i.cls === 'descent').length}</b><span>landing</span></div><div><b>${I.filter((i) => i.dom === 'sea' && i.cls === 'move').length}</b><span>ships under way</span></div></div>`
      + grp.filter(([, L]) => L.length).map(([t, L]) => `<h4>${t} · ${L.length}</h4><div class="dp-list">${L.slice(0, 14).map((i) => `<button data-id="${esc(i.id)}" class="${sel === i.id ? 'sel' : ''}"><i style="background:${i.sev ? '#ffb020' : i.dom === 'sea' ? '#6fa8b8' : '#7FE7FF'}"></i><span><b>${esc(i.subj)}${i.type ? ` <small>${esc(i.type)}</small>` : ''}</b><small>${esc(i.what)}</small></span><em>${i.eta ? hm(i.eta) : ''}</em></button>${sel === i.id ? `<ul class="dp-why">${i.how.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}`).join('')}</div>`).join('');
    panel.foot.textContent = $t`inferred from their own tracks (ADS-B ${fs.pErr ? '⚠' : 'ok'}, AIS ${fs.sErr ? '⚠' : 'ok'}) · routes: adsb.lol callsign database · terminals and runways: public geometry · predictions 10 min (air) / 20 min (sea)`;
    panel.aside.querySelectorAll('.dp-list button').forEach((b) => (b.onclick = () => select(b.dataset.id)));
  }
  function select(id) {
    sel = sel === id ? null : id; const i = intents.get(id);
    if (i && sel) { if (panel) Object.assign(panel.view, { cx: i.lon, cy: i.lat, k: Math.max(panel.view.k, 5) }); const [x, y] = geo.toLocal(i.lat, i.lon); if (Math.abs(x) < 60000 && Math.abs(y) < 60000) marks?.flyTo?.(x, y, i.alt > 3000 ? 9000 : 2000, { orbit: true }); }
    paint();
  }
  function drawMap(ctx, proj, dpr) {
    for (const [nm, la, lo] of TERM) { const [x, y] = proj(la, lo); ctx.strokeStyle = 'rgba(111,168,184,.5)'; ctx.strokeRect(x - 2.5 * dpr, y - 2.5 * dpr, 5 * dpr, 5 * dpr); }
    for (const [, la, lo, hd] of RWY) { const [x, y] = proj(la, lo), [x2, y2] = proj(...move(la, lo, hd + 180, 12000)); ctx.strokeStyle = 'rgba(127,231,255,.12)'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke(); }
    for (const i of intents.values()) {
      const [x, y] = proj(i.lat, i.lon), c = i.sev ? '#ffb020' : i.dom === 'sea' ? '#6fa8b8' : '#7FE7FF';
      if (i.pred) { ctx.strokeStyle = c; ctx.globalAlpha = sel === i.id ? 1 : 0.5; ctx.setLineDash([3 * dpr, 3 * dpr]); ctx.beginPath(); i.pred.forEach(([la, lo], k) => { const [a, b] = proj(la, lo); k ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
      if (i.center && i.r) { const [a, b] = proj(i.center[0], i.center[1]), [, b2] = proj(i.center[0] + i.r / 111, i.center[1]); ctx.strokeStyle = c; ctx.beginPath(); ctx.arc(a, b, Math.abs(b - b2), 0, 7); ctx.stroke(); }
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, (sel === i.id ? 3.5 : 2) * dpr, 0, 7); ctx.fill();
      if (sel === i.id || ['orbit', 'survey', 'loiter', 'final'].includes(i.cls)) { ctx.fillStyle = '#eaf6fa'; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(`${i.subj} · ${short(i)}`, x + 6 * dpr, y - 5 * dpr); }
    }
  }

  // place names for "orbit over …": the landmarks list (name, lat, lon)
  fetch('/landmarks.json').then((r) => r.json()).then((j) => { window.__deepPlaces = j.items.map((it) => { const [lat, lon] = geo.toLatLon(it[6], it[7]); return [it[1], lat, lon]; }); }).catch(() => {});
  startTracks();
  onTracks(() => think());

  const handle = registerLayer({
    id: 'intencao', label: $t('Intent'), group: 'intel',
    icon: '<path d="M4 18c4-1 6-5 8-8s4-5 8-6"/><path d="M16 4h4v4"/><circle cx="4" cy="18" r="1.5"/>',
    status: () => { const I = [...intents.values()]; return $t`${I.filter((i) => i.cls === 'final' || i.cls === 'descent').length} landing · ${I.filter((i) => ['orbit', 'survey', 'loiter'].includes(i.cls)).length} orbiting/surveying · ${I.filter((i) => i.dom === 'sea' && i.cls === 'move').length} ships`; },
    about: 'Intent prediction for aircraft and ships from their own tracks: final approach runway and touchdown time, descent toward which airfield, departures with filed route, holding, orbits over a place (police/medical/press helicopters likely), lawnmower survey legs, military callsigns; ships entering/leaving the Tagus, declared destination, likely terminal by type and heading with ETA, loitering. 10–20 min projected paths drawn in 3D.',
    ask: [{
      name: 'intent_tracks', label: [$t('Aircraft and ship intent'), 'Aircraft and ship intent'],
      description: 'What aircraft and ships around the city are about to do: landings with runway and ETA, departures with route, holdings, orbits/surveys over places, ships heading to which terminal with ETA. Each with how it was inferred.',
      input_schema: { type: 'object', properties: { domain: { type: 'string', enum: ['all', 'air', 'sea'] }, only: { type: 'string', enum: ['all', 'attention', 'landing', 'ships'] } } },
      run: ({ domain = 'all', only = 'all' } = {}) => ({ intents: [...intents.values()].filter((i) => (domain === 'all' || i.dom === domain) && (only === 'all' || (only === 'attention' && (['orbit', 'survey', 'loiter'].includes(i.cls) || i.mil)) || (only === 'landing' && (i.cls === 'final' || i.cls === 'descent')) || (only === 'ships' && i.dom === 'sea'))).slice(0, 30).map((i) => ({ who: i.subj, type: i.type || i.kind, what: i.what, eta: i.eta ? new Date(i.eta * 1000).toISOString() : null, how: i.how, lat: +i.lat.toFixed(4), lon: +i.lon.toFixed(4), alt_ft: Math.round(i.alt) })), note: 'inferred from track geometry; not knowledge of anyone\'s plans' }),
    }],
    set(v) {
      on = v; want(v);
      if (v) { panel = theatre({ tag: $t('CORVO · INTENT'), title: $t('What each aircraft and ship is about to do'), cls: 'int', view: { cx: -9.15, cy: 38.72, span: 1.6 }, onClose: () => handle.setOn(false), draw: drawMap,
        onPick: (la, lo) => { let best = null, bd = 1e9; for (const i of intents.values()) { const d = kmBetween(la, lo, i.lat, i.lon); if (d < bd) { bd = d; best = i; } } if (best && bd < 3) select(best.id); } }); think(); }
      else { panel?.close(); panel = null; labels.show(false); paths.visible = false; sel = null; invalidate(); }
    },
  });
  return { update() { if (on) labels.update(); }, intents };
}
