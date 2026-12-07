// ENGANO — deception detector: tracks and pictures that lie.
// Every rule is physics or protocol, not a hunch, and each finding carries its evidence and a confidence:
//  aircraft (ADS-B, adsb.lol): position jumps no aircraft could fly · reported speed or course that the fixes contradict ·
//    GNSS altitude that disagrees with barometric beyond the fleet's own offset (a GNSS-spoofing fingerprint) · a fixed-wing
//    aircraft standing still in the air · one callsign in two places · a track born mid-air deep inside receiver coverage ·
//    emergency codes (7500 unlawful interference / 7600 radio / 7700) as real alerts.
//  ships (AIS): malformed MMSI · AIS-SART / MOB / EPIRB beacons (real alerts) · a moving ship placed on land · jumps ·
//    a ship that goes dark mid-river (stops transmitting while under way, away from the box edge).
//  cameras (public road cams): picture bytes frozen long past the refresh period · a picture that comes back (looped feed)
//    · several cameras serving one identical "no signal" image.
//  sensors: road probe speeds (TomTom) and bus GPS contradicting each other in the same 1 km cell (pattern engine).
// What it is not: proof of intent. Receivers glitch and databases are wrong; the card says how sure, and why.
import * as THREE from 'three';
import { registerLayer, geo } from '../../layers/registry.js';
import { createLabels } from '../../layers/labels.js';
import { riverAt } from '../../water.js';
import { theatre } from './panel.js';
import { report, esc, hm, LIS, kmBetween } from './bus.js';
import { planes, ships, startTracks, onTracks, want, dist, bearing, angDiff, turned, feedStats } from './tracks.js';
import { $t, DP } from '../../i18n/index.js';

const SEVC = ['#7FE7FF', '#ffb020', '#ff3b3b'];
const CONF = (c) => (c >= 0.75 ? 'alta' : c >= 0.45 ? $t('medium') : 'baixa');
const KT = 0.514444, FT = 0.3048;

export function initDeception({ scene, camera, canvas, invalidate = () => {}, marks }) {
  let on = false, panel = null, sel = null, pat = null, patAt = 0, camHist = new Map(), camAt = 0, camErr = '';
  const found = new Map();   // id → finding { id, dom, kind, subj, sev, conf, title, ev[], lat, lon, alt?, t0, t1, rule, link? }
  const t0 = Date.now() / 1000;
  const labels = createLabels(camera, canvas, 'dec');
  const lines = new THREE.Group(); scene.add(lines); lines.visible = false;

  function put(f, now) {
    const o = found.get(f.id);
    found.set(f.id, { ...f, t0: o?.t0 ?? now, t1: now });
  }
  function expire(now) { for (const [k, f] of found) if (now - f.t1 > (f.keep ?? 600)) found.delete(k); }

  // ── aircraft ──
  function air(now) {
    // GNSS − barometric offset of every aircraft now, by altitude: the offset grows with height (a cold day makes it
    // ~−1,000 ft at FL370 but ~−200 ft at 8,000 ft), so each aircraft is judged against peers within ±4,000 ft of it,
    // never against a fleet-wide median (that flagged every cruiser or every low arrival on cold/warm days)
    const offs = [];
    for (const p of planes.values()) { const f = p.h[p.h.length - 1]; if (f && f.alt > 5000 && f.geo != null && now - f.t < 60 && !f.mlat) offs.push([f.alt, f.geo - f.alt, p.hex]); }
    const peerMed = (alt, hex) => { const o = offs.filter((q) => Math.abs(q[0] - alt) <= 4000 && q[2] !== hex).map((q) => q[1]).sort((a, b) => a - b); return o.length >= 4 ? [o[o.length >> 1], o.length] : [null, o.length]; };
    const byCs = new Map();
    for (const p of planes.values()) {
      const h = p.h, f = h[h.length - 1]; if (!f || now - f.t > 90) continue;
      const who = p.cs || p.reg || p.hex, base = { dom: 'air', subj: who, hex: p.hex, lat: f.lat, lon: f.lon, alt: f.alt, link: p.hex };
      // emergency codes: not deception, but nothing is more urgent
      const sq = p.sq;
      // ADS-B emergency/priority status (DO-260B): general / nordo / unlawful / downed are emergencies; minfuel is a
      // fuel priority; lifeguard is a medical flight asking priority, not an emergency (was a red alert until Dec 7)
      const EM = { general: [$t('general emergency'), 2], unlawful: [$t('unlawful interference (hijack)'), 2], downed: [$t('aircraft in distress (downed)'), 2], nordo: [$t('radio failure'), 1], minfuel: [$t('minimum fuel'), 1], lifeguard: [$t('priority medical flight'), 0] };
      const em = sq === '7500' ? EM.unlawful : sq === '7700' ? EM.general : sq === '7600' ? EM.nordo : EM[p.emer];
      // one stray frame of 7700 is a known decoder/entry glitch: it must hold over two reports (or be confirmed by status)
      p._em = em ? (p._em || 0) + 1 : 0;
      if (em && (p._em >= 2 || (p.emer && p.emer !== 'none'))) {
        put({ ...base, id: `em:${p.hex}`, kind: em[1] ? 'EMERGÊNCIA' : $t('INTENT'), rule: 'squawk', sev: em[1], conf: 0.9, title: `${who}: ${em[0]}`, ev: [$t`transponder code ${sq || '—'} · ADS-B status ${p.emer || '—'}`, $t`${f.alt < 0 ? $t('on the ground') : Math.round(f.alt) + ' ft'} · ${Math.round(f.gs ?? 0)} kt · heading ${Math.round(f.trk ?? 0)}°`], keep: 300 }, now);
      }
      if (p.cs) { if (!byCs.has(p.cs)) byCs.set(p.cs, []); byCs.get(p.cs).push(p); }
      if (h.length < 2 || f.alt < 0) continue;
      // 1. jumps between consecutive fixes
      for (let i = Math.max(1, h.length - 8); i < h.length; i++) {
        const a = h[i - 1], b = h[i], dt = b.t - a.t; if (dt < 1 || a.mlat || b.mlat) continue;
        const d = dist(a, b), v = d / dt, rep = Math.max(a.gs ?? 0, b.gs ?? 0) * KT;
        if (d > 3000 && v > Math.max(2 * rep, rep + 150)) {
          put({ ...base, id: `jp:${p.hex}:${Math.round(b.t)}`, kind: $t('DECEPTION'), rule: 'salto', sev: 1, conf: v > 1000 ? 0.85 : 0.6, title: $t`${who}: impossible position jump`,
            ev: [$t`${(d / 1000).toFixed(1)} km in ${Math.round(dt)} s = ${Math.round(v * 3.6)} km/h implied`, $t`reported speed ${Math.round(rep * 3.6)} km/h`, $t('broadcast position is not physical: spoofing, multipath echo or receiver error')],
            from: [a.lat, a.lon, a.alt], to: [b.lat, b.lon, b.alt] }, now);
        }
      }
      // 2-3. reported speed / course vs the fixes themselves (straight segments only, last 90 s)
      const W = h.filter((x) => x.t > f.t - 90 && !x.mlat);
      if (W.length >= 4 && W[W.length - 1].t - W[0].t >= 40 && Math.abs(turned(W, 90, f.t)) < 20) {
        const a = W[0], b = W[W.length - 1], dd = dist(a, b), dv = dd / (b.t - a.t), rep = (f.gs ?? 0) * KT;
        const bad = Math.abs(dv - rep) > Math.max(0.35 * rep, 25) && dd > 1000;
        p._spd = bad ? (p._spd || 0) + 1 : 0;
        if (p._spd >= 2) put({ ...base, id: `sp:${p.hex}`, kind: $t('DECEPTION'), rule: 'velocidade', sev: 1, conf: 0.6, title: $t`${who}: reported speed doesn't match the movement`, ev: [$t`reported ${Math.round(rep * 3.6)} km/h · measured from positions ${Math.round(dv * 3.6)} km/h (${Math.round(b.t - a.t)} s in a straight line)`] }, now);
        const crs = bearing(a, b), dc = Math.abs(angDiff(crs, f.trk ?? crs));
        p._crs = rep > 80 * KT && dd > 2000 && dc > 40 ? (p._crs || 0) + 1 : 0;
        if (p._crs >= 2) put({ ...base, id: `cr:${p.hex}`, kind: $t('DECEPTION'), rule: 'rumo', sev: 1, conf: 0.6, title: $t`${who}: reported heading contradicts the track`, ev: [$t`reported heading ${Math.round(f.trk)}° · actual track ${Math.round(crs)}° (Δ ${Math.round(dc)}°; wind explains up to ~20°)`] }, now);
      }
      // 4. GNSS vs barometric altitude, against the fleet's own offset right now (weather moves everyone alike)
      const [med, nPeer] = f.alt > 5000 && f.geo != null && !f.mlat ? peerMed(f.alt, p.hex) : [null, 0];
      if (med != null) {
        const dz = f.geo - f.alt - med;
        p._alt = Math.abs(dz) > 800 ? (p._alt || 0) + 1 : 0;
        if (p._alt >= 3) put({ ...base, id: `al:${p.hex}`, kind: $t('DECEPTION'), rule: 'altitude', sev: Math.abs(dz) > 2000 ? 1 : 0, conf: Math.abs(dz) > 2000 ? 0.6 : 0.4, title: $t`${who}: GNSS altitude inconsistent with barometric`, ev: [$t`GNSS − barometric = ${Math.round(f.geo - f.alt)} ft; ${nPeer} aircraft within ±4000 ft of it: ${Math.round(med)} ft (deviation ${Math.round(dz)} ft, in 3 readings in a row)`, f.nacp != null && f.nacp < 8 ? $t`degraded navigation accuracy (NACp ${f.nacp}) — see GPS interference` : $t('normal NACp: the GNSS receiver trusts the position')] }, now);
      }
      // 5. a fixed-wing aircraft standing still in the air
      const fixed = !/A7|B6/.test(p.cat || '') && p.cat;
      if (fixed && f.alt > 1500) {
        const S = h.filter((x) => x.t > f.t - 75);
        if (S.length >= 4 && S[S.length - 1].t - S[0].t > 50 && dist(S[0], S[S.length - 1]) < 400 && (f.gs ?? 99) < 40)
          put({ ...base, id: `hv:${p.hex}`, kind: $t('DECEPTION'), rule: 'pairar', sev: 1, conf: 0.75, title: $t`${who}: fixed-wing aircraft standing still in the air`, ev: [$t`${Math.round(f.alt)} ft, ${Math.round(f.gs ?? 0)} kt, moved ${Math.round(dist(S[0], S[S.length - 1]))} m in ${Math.round(S[S.length - 1].t - S[0].t)} s`, $t`category ${p.cat} (not a helicopter or balloon)`] }, now);
      }
      // 6. born mid-air well inside coverage (receivers see aircraft above 8,000 ft out to 200+ km)
      const [ft0, la0, lo0, al0] = p.first;
      if (ft0 > t0 + 120 && al0 > 8000 && kmBetween(la0, lo0, LIS.lat, LIS.lon) < 70)
        put({ ...base, id: `gh:${p.hex}`, kind: $t('DECEPTION'), rule: $t('appearance'), sev: 0, conf: 0.3, title: $t`${who}: appeared mid-flight`, ev: [$t`first signal at ${Math.round(al0)} ft, ${Math.round(kmBetween(la0, lo0, LIS.lat, LIS.lon))} km from {city} — inside coverage`, $t('consistent with an injected ghost target, or a transponder switched on late')], keep: 1200 }, now);
    }
    // 7. one callsign, two aircraft far apart
    for (const [cs, L] of byCs) if (L.length > 1) {
      const [a, b] = L, fa = a.h[a.h.length - 1], fb = b.h[b.h.length - 1];
      const d = kmBetween(fa.lat, fa.lon, fb.lat, fb.lon);
      if (d > 30) put({ id: `cs:${cs}`, dom: 'air', subj: cs, link: a.hex, kind: $t('DECEPTION'), rule: 'duplicado', sev: 1, conf: 0.7, lat: fa.lat, lon: fa.lon, alt: fa.alt, title: $t`Callsign ${cs} in two places at once`, ev: [$t`transponders ${a.hex} and ${b.hex} ${Math.round(d)} km apart`] }, now);
    }
  }

  // ── ships ──
  function sea(now) {
    for (const v of ships.values()) {
      const h = v.h, f = h[h.length - 1]; if (!f) continue;
      const who = v.name || `MMSI ${v.mmsi}`, base = { dom: 'sea', subj: who, lat: f.lat, lon: f.lon, link: v.mmsi };
      const m = v.mmsi;
      if (/^97[024]/.test(m)) put({ ...base, id: `sart:${m}`, kind: 'EMERGÊNCIA', rule: 'baliza', sev: 2, conf: 0.9, title: $t`AIS distress beacon active (${m.startsWith('970') ? 'AIS-SART' : m.startsWith('972') ? 'homem ao mar' : 'EPIRB'})`, ev: [`MMSI ${m}`, `${f.lat.toFixed(4)}°, ${f.lon.toFixed(4)}°`] }, now);
      else if (!/^\d{9}$/.test(m) || /^(\d)\1{8}$/.test(m) || m === '123456789' || (/^[2-7]/.test(m) && (+m.slice(0, 3) < 201 || +m.slice(0, 3) > 775)))
        put({ ...base, id: `mm:${m}`, kind: $t('DECEPTION'), rule: 'mmsi', sev: 1, conf: 0.7, title: $t`${who}: invalid MMSI`, ev: [$t`"${m}" is not a valid ship MMSI (format or non-existent country)`, 'transponder mal configurado ou identidade falsa'] }, now);
      if (now - f.t < 600 && (f.sog ?? 0) > 2) {
        const r = riverAt(f.x, f.y);
        if (r.w < 0.05 && r.s > 250 && Math.abs(f.x) < 25000 && Math.abs(f.y) < 20000)
          put({ ...base, id: `ld:${m}`, kind: $t('DECEPTION'), rule: 'terra', sev: 1, conf: 0.65, title: $t`${who}: ship sailing on land`, ev: [$t`${Math.round(f.sog * 1.944)} knots ${Math.round(r.s)} m from the nearest water`, $t('AIS position spoofed or the ship\'s GPS deceived')] }, now);
      }
      for (let i = Math.max(1, h.length - 4); i < h.length; i++) {
        const a = h[i - 1], b = h[i], dt = b.t - a.t; if (dt < 5) continue;
        const d = dist(a, b), vv = d / dt;
        if (d > 2000 && vv > 25) put({ ...base, id: `sj:${m}:${Math.round(b.t)}`, kind: $t('DECEPTION'), rule: 'salto', sev: 1, conf: 0.6, title: $t`${who}: position jump`, ev: [$t`${(d / 1000).toFixed(1)} km in ${Math.round(dt)} s = ${Math.round(vv * 1.944)} knots`], from: [a.lat, a.lon, 0], to: [b.lat, b.lon, 0] }, now);
      }
      // dark: judged by the AIS collector, which hears every message. The public feed (volunteer receivers) relays a
      // moving ferry only every 1–30 min, so "10 min without a position" was this feed's normal rhythm, not a ship going
      // dark (7 of 7 such alerts on Dec 7 were ferries and cargo ships in plain view). The collector flags a silence only
      // when it is rarer than 1 in 200 of the feed's own gaps, ≥ 30 min, counted while it was listening, and where the
      // ship was heading stays inside the coverage.
      const gap = /gap:(\d+)/.exec(v.flags || ''), pv = +(/(?:^|\s)p:([\d.e-]+)/.exec(v.flags || '')?.[1] || 0);
      if (gap) {
        const quiet = +gap[1], cov = feedStats().cover;
        put({ ...base, id: `dk:${m}`, kind: $t('DECEPTION'), rule: 'apagado', sev: pv && pv < 0.001 ? 1 : 0, conf: pv && pv < 0.001 ? 0.55 : 0.35, title: $t`${who}: AIS silent for ${Math.round(quiet / 60)} min`,
          ev: [$t`was doing ${Math.round((f.sog ?? 0) * 1.944)} knots; silence longer than ${pv ? (100 - pv * 100).toFixed(1).replace('.', DP) : '99,5'}% of this feed's normal gaps${cov?.p99 ? $t` (99% last up to ${Math.round(cov.p99 / 60)} min)` : ''}`,
            $t('on its heading it would still be inside the receivers\' coverage'), $t('transponder off, a fault, or the receiver down — the public feed can\'t tell')], keep: 300 }, now);
      }
    }
  }

  // ── cameras ──
  async function cams(now) {
    if (Date.now() - camAt < (on ? 55000 : 170000)) return;
    camAt = Date.now();
    try {
      const j = await (await fetch('/api/corvo?k=camhash')).json(); if (!j.cams) throw new Error(j.error || $t('no answer'));
      camErr = '';
      const byH = new Map();
      for (const [id, c] of Object.entries(j.cams)) if (c.h) byH.set(c.h, (byH.get(c.h) || 0) + 1);
      for (const [id, c] of Object.entries(j.cams)) {
        if (!c.h) continue;
        const H = camHist.get(id) || []; H.push([j.t, c.h]); while (H.length > 40) H.shift(); camHist.set(id, H);
        const base = { dom: 'cam', subj: c.name, lat: c.lat, lon: c.lon, link: id };
        let k = H.length - 1; while (k > 0 && H[k - 1][1] === c.h) k--;
        const still = j.t - H[k][0], need = Math.max(600, 6 * (c.every || 60));
        if (byH.get(c.h) >= 3) put({ ...base, id: `cs:${id}`, kind: $t('DECEPTION'), rule: 'sem-sinal', sev: 0, conf: 0.8, title: $t`${c.name}: placeholder picture`, ev: [$t`${byH.get(c.h)} cameras serve exactly the same picture (no signal / maintenance)`], keep: 200 }, j.t);
        else if (k > 0 || H.length >= 3) {
          if (still >= need) put({ ...base, id: `fz:${id}`, kind: $t('DECEPTION'), rule: 'congelada', sev: 1, conf: still > 3 * need ? 0.85 : 0.6, title: $t`${c.name}: frozen picture`, ev: [$t`the same bytes for ${Math.round(still / 60)} min (refreshes every ${c.every || 60} s)`, c.lm ? $t`server says modified: ${c.lm}` : $t('server gives no date')], keep: 200 }, j.t);
          const prevIdx = H.slice(0, Math.max(0, k - 1)).findIndex((x) => x[1] === c.h);
          if (k > 0 && prevIdx >= 0 && H[k - 1][1] !== c.h) put({ ...base, id: `lp:${id}`, kind: $t('DECEPTION'), rule: 'loop', sev: 1, conf: 0.7, title: $t`${c.name}: repeated picture (loop)`, ev: [$t`the picture from ${hm(H[prevIdx][0])} came back at ${hm(j.t)} after others — a looped recording?`], keep: 900 }, j.t);
        }
      }
    } catch (e) { camErr = String(e.message || e); }
  }

  // ── sensors disagreeing (pattern engine field: [kind, cx, cy, z, learning]) ──
  async function sensors(now) {
    if (Date.now() - patAt > 180000) { patAt = Date.now(); try { pat = await (await fetch('/api/events?pattern=now')).json(); } catch { /* keep */ } }
    const F = new Map();
    for (const [k, cx, cy, z, learning] of pat?.field || []) { if (learning) continue; const key = cx + ',' + cy; const o = F.get(key) || {}; o[k] = z; F.set(key, o); }
    for (const [key, o] of F) {
      if (o.tr == null || o.bs == null) continue;
      const [cx, cy] = key.split(',').map(Number), [lat, lon] = geo.toLatLon((cx + 0.5) * 1000, (cy + 0.5) * 1000);
      if ((o.tr < -2.5 && o.bs > 1.5) || (o.tr > 2 && o.bs < -2.5))
        put({ id: `sx:${key}`, dom: 'sensor', subj: $t`cell ${key}`, lat, lon, kind: $t('DECEPTION'), rule: $t('contradiction'), sev: 0, conf: 0.4, title: $t`Sensors in contradiction (${lat.toFixed(3)}, ${lon.toFixed(3)})`, ev: [$t`traffic (TomTom) ${o.tr > 0 ? '+' : ''}${o.tr.toFixed(1)} σ vs buses (GPS) ${o.bs > 0 ? '+' : ''}${o.bs.toFixed(1)} σ in the same km²`, o.tr < 0 ? $t('the road says "stopped", the buses move faster than normal: a clear bus lane, or one of the sensors is wrong') : $t('the road says "free", the buses crawl: a problem in the bus lane, or delayed probes')], keep: 400 }, now);
    }
  }

  function judge() {
    const now = Date.now() / 1000;
    air(now); sea(now); sensors(now); cams(now); expire(now);
    publish(); paint();
  }
  function publish() {
    report('deception', [...found.values()].filter((f) => f.sev >= 1 || f.kind === 'EMERGÊNCIA').map((f) => ({ id: 'd:' + f.id, sev: f.sev, kind: f.kind, title: f.title, where: $t`${f.ev[0] || ''} · confidence ${CONF(f.conf)}`, lat: f.lat, lon: f.lon, t: f.t0, layer: 'engano' })));
  }

  // ── drawing ──
  const lineMat = new THREE.LineDashedMaterial({ color: 0xff3b3b, dashSize: 120, gapSize: 80, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
  function paint() {
    if (!on) return;
    const L = [];
    for (const c of [...lines.children]) { lines.remove(c); c.geometry.dispose(); }
    for (const f of found.values()) {
      if (!Number.isFinite(f.lat)) continue;
      const [x, y] = geo.toLocal(f.lat, f.lon), z = f.alt > 0 ? f.alt * FT : 40;
      L.push({ x, y, z, maxD: 120000, cls: `dec-pin s${f.sev}${sel === f.id ? ' sel' : ''}`, html: `<i></i><b>${esc(f.subj)}</b><span>${esc(f.rule)}</span>`, onClick: () => select(f.id) });
      if (f.from && f.to) {
        const [x0, y0] = geo.toLocal(f.from[0], f.from[1]), [x1, y1] = geo.toLocal(f.to[0], f.to[1]);
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, Math.max(30, f.from[2] * FT), -y0), new THREE.Vector3(x1, Math.max(30, f.to[2] * FT), -y1)]);
        const ln = new THREE.Line(g, lineMat); ln.computeLineDistances(); ln.frustumCulled = false; lines.add(ln);
      }
    }
    labels.set(L); labels.show(true); lines.visible = true; invalidate();
    paintSide();
  }
  function paintSide() {
    if (!panel) return;
    const F = [...found.values()].sort((a, b) => b.sev - a.sev || b.conf - a.conf || b.t1 - a.t1), fs = feedStats();
    const n = (d) => F.filter((f) => f.dom === d).length;
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b class="${F.some((f) => f.sev >= 2) ? 'red' : F.some((f) => f.sev >= 1) ? 'amb' : ''}">${F.length}</b><span>active suspicions</span></div><div><b>${fs.planes}</b><span>aircraft watched</span></div><div><b>${fs.ships}</b><span>ships watched</span></div></div>`
      + $t`<div class="dp-tabs"><button class="on">AIR ${n('air')}</button><button>SEA ${n('sea')}</button><button>CAMERAS ${n('cam')}</button><button>SENSORS ${n('sensor')}</button></div>`
      + (F.length ? `<div class="dp-list">${F.map((f) => `<button data-id="${esc(f.id)}" class="${sel === f.id ? 'sel' : ''}"><i style="background:${SEVC[f.sev]}"></i><span><b>${esc(f.title)}</b><small>${esc(f.ev[0] || '')}</small></span><em>${CONF(f.conf)}<small>${hm(f.t0)}</small></em></button>${sel === f.id ? `<ul class="dp-why">${f.ev.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}`).join('')}</div>`
        : $t('<p class="muted">No inconsistent track or picture now. The rules run on every update: impossible jumps, speed/heading/altitude the positions contradict, invalid MMSI, a ship on land or gone dark, a frozen or looped camera, sensors in contradiction.</p>'));
    panel.foot.textContent = $t`ADS-B adsb.lol ${fs.pErr ? '⚠ ' + fs.pErr : 'ok'} · AIS ${fs.sErr ? '⚠ ' + fs.sErr : fs.shipSrc || 'ok'} · cameras ${camErr ? '⚠ ' + camErr : 'ok'} · physics and protocol rules, no one identified`;
    panel.aside.querySelectorAll('.dp-list button').forEach((b) => (b.onclick = () => select(b.dataset.id)));
    const tabs = panel.aside.querySelectorAll('.dp-tabs button');
    tabs.forEach((b, i) => (b.onclick = () => { const d = ['air', 'sea', 'cam', 'sensor'][i], first = F.find((f) => f.dom === d); if (first) select(first.id); }));
  }
  function select(id) {
    sel = sel === id ? null : id; const f = found.get(id);
    if (f && sel) {
      if (panel) Object.assign(panel.view, { cx: f.lon, cy: f.lat, k: Math.max(panel.view.k, 6) });
      const [x, y] = geo.toLocal(f.lat, f.lon); if (Math.abs(x) < 60000 && Math.abs(y) < 60000) marks?.flyTo?.(x, y, f.alt > 3000 ? 9000 : 1800, { orbit: true });
    }
    paint();
  }
  function drawMap(ctx, proj, dpr, now) {
    const pulse = 0.5 + 0.5 * Math.sin((now / 1250) * Math.PI * 2);
    ctx.fillStyle = 'rgba(127,231,255,.55)';
    for (const p of planes.values()) { const f = p.h[p.h.length - 1]; if (!f) continue; const [x, y] = proj(f.lat, f.lon); ctx.fillRect(x - 1.2 * dpr, y - 1.2 * dpr, 2.4 * dpr, 2.4 * dpr); }
    ctx.fillStyle = 'rgba(111,168,184,.7)';
    for (const v of ships.values()) { const f = v.h[v.h.length - 1]; if (!f) continue; const [x, y] = proj(f.lat, f.lon); ctx.beginPath(); ctx.arc(x, y, 1.6 * dpr, 0, 7); ctx.fill(); }
    for (const f of found.values()) {
      if (!Number.isFinite(f.lat)) continue;
      const [x, y] = proj(f.lat, f.lon), c = SEVC[f.sev];
      if (f.from) { const [a, b] = proj(f.from[0], f.from[1]), [c2, d] = proj(f.to[0], f.to[1]); ctx.strokeStyle = c; ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c2, d); ctx.stroke(); ctx.setLineDash([]); }
      ctx.strokeStyle = c; ctx.lineWidth = (sel === f.id ? 2 : 1.2) * dpr; ctx.globalAlpha = f.sev ? 0.5 + 0.5 * pulse : 0.7;
      ctx.beginPath(); ctx.arc(x, y, (5 + (f.sev ? 3 * pulse : 0)) * dpr, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#eaf6fa'; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(`${f.subj} · ${f.rule}`, x + 8 * dpr, y - 6 * dpr);
    }
  }

  startTracks();
  onTracks(() => judge());
  setInterval(() => { cams(Date.now() / 1000); sensors(Date.now() / 1000); }, 60000);

  const handle = registerLayer({
    id: 'engano', label: $t('Deception'), group: 'intel',
    icon: '<path d="M12 3 3 20h18z"/><path d="M12 10v4M12 17h.01"/>',
    status: () => { const F = [...found.values()]; return F.length ? $t`${F.filter((f) => f.sev >= 1).length} suspicions · ${F.length - F.filter((f) => f.sev >= 1).length} weak signs` : $t('nothing inconsistent now'); },
    about: 'Deception detector: flags tracks and pictures that contradict physics or protocol — ADS-B position jumps, reported speed/course/GNSS-altitude the fixes contradict, a fixed-wing aircraft hovering, duplicate callsigns, mid-air ghost tracks, emergency squawks; AIS invalid MMSI, distress beacons, ships on land, ships going dark mid-river; frozen or looped public road cameras; TomTom vs bus-GPS contradictions. Each finding has evidence and a confidence.',
    ask: [{
      name: 'deception_findings', label: ['Engano: suspeitas', 'Deception findings'],
      description: 'Current deception/integrity findings (spoofed or impossible aircraft and ship tracks, frozen or looped cameras, contradicting sensors, emergency codes) with evidence, confidence, lat/lon and since when.',
      input_schema: { type: 'object', properties: { domain: { type: 'string', enum: ['all', 'air', 'sea', 'cam', 'sensor'] } } },
      run: ({ domain = 'all' } = {}) => ({ findings: [...found.values()].filter((f) => domain === 'all' || f.dom === domain).slice(0, 20).map((f) => ({ what: f.title, rule: f.rule, domain: f.dom, severity: f.sev, confidence: CONF(f.conf), evidence: f.ev, lat: f.lat, lon: f.lon, since: new Date(f.t0 * 1000).toISOString() })), watched: feedStats(), note: 'physics/protocol rules; receivers and databases also glitch — confidence says how sure' }),
    }],
    set(v) {
      on = v; want(v);
      if (v) {
        panel = theatre({ tag: $t('CORVO · DECEPTION'), title: $t('Tracks and pictures that lie'), cls: 'dec', view: { cx: -9.14, cy: 38.72, span: 2.4 }, onClose: () => handle.setOn(false), draw: drawMap,
          onPick: (la, lo) => { let best = null, bd = 1e9; for (const f of found.values()) { const d = kmBetween(la, lo, f.lat, f.lon); if (d < bd) { bd = d; best = f; } } if (best && bd < 6) select(best.id); } });
        judge();
      } else { panel?.close(); panel = null; labels.show(false); lines.visible = false; sel = null; invalidate(); }
    },
  });
  return { update() { if (on) labels.update(); }, found };
}
