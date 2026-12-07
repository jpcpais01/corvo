// ÓRBITAS — who can image Lisbon from space, now and over the next 24 h.
// Orbital elements: CelesTrak (public NORAD catalogue, OMM) via /api/corvo?k=tle, CDN-cached 4 h. Propagation: SGP4
// (satellite.js) in a worker, ~1 s edges. Sensor geometry: sensors.js (swath / field of regard / radar look angles).
// A pass is "usable" when the physics allows a picture: radar always; optical only with the sun ≥ 5° over the city;
// the VIIRS night band only in darkness. Honest limits: classified reconnaissance satellites (e.g. US KH-11) are not in
// the public catalogue, and an agile satellite that CAN point at Lisbon is not proof that it DID.
// In the 3D city: every satellite with access now (or the one selected) hangs in the sky at its true azimuth and
// elevation, with its arc across the sky. The theatre panel shows ground tracks, swaths, the day/night line and a
// 24 h timeline; the ops bar gets an amber watch while a sub-metre or military sensor has the city in view.
import * as THREE from 'three';
import { json2satrec, propagate, gstime, eciToGeodetic, degreesLat, degreesLong } from './sgp4.js';
import { registerLayer, geo } from '../../layers/registry.js';
import { createLabels } from '../../layers/labels.js';
import { theatre } from './panel.js';
import { report, esc, hm, LIS, D2R } from './bus.js';
import { KIND_PT } from './sensors.js';
import { $t } from '../../i18n/index.js';

const COL = { opt: '#7FE7FF', sar: '#c9a2ff', wide: '#6fa8b8', dnb: '#ffd27a', mil: '#ff7a59' };
const CACHE = 'corvo.tle.v1';
const vhr = (p) => /0,[2-8]|< 0,|n\/d/.test(p.s.res) || p.s.kind === 'mil';   // sub-metre or military: the ones worth a watch

export function sunElevation(t, lat = LIS.lat, lon = LIS.lon) {   // NOAA approximation, degrees
  const d = t / 86400000 - 10957.5, g = (357.529 + 0.98560028 * d) * D2R, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R, e = (23.439 - 0.00000036 * d) * D2R;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24) * 15 * D2R, H = gmst + lon * D2R - ra;
  return Math.asin(Math.sin(lat * D2R) * Math.sin(dec) + Math.cos(lat * D2R) * Math.cos(dec) * Math.cos(H)) / D2R;
}
const usable = (p) => { const sun = sunElevation(p.tc); return p.s.kind === 'sar' || p.s.sar ? true : p.s.kind === 'dnb' ? sun < -6 || sun > 5 : p.s.kind === 'mil' && !p.s.wx ? true : sun > 5; };

export function initOrbits({ scene, camera, controls, canvas, invalidate = () => {} }) {
  let on = false, sats = [], passes = [], persistent = [], tleT = 0, err = '', busy = false, panel = null, sel = null, filt = 'all', lastRun = 0;
  const recs = new Map();
  const labels = createLabels(camera, canvas, 'orb');
  const sky = new THREE.Group(); sky.visible = false; scene.add(sky);
  const lineMat = (c, o) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, fog: false });

  async function loadTle() {
    try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (c && Date.now() / 1000 - c.t < 4 * 3600 && c.sats?.length) { sats = c.sats; tleT = c.t; return; } } catch { /* none */ }
    try {
      const r = await fetch('/api/corvo?k=tle'); const j = await r.json(); if (!r.ok || !j.sats) throw new Error(j.error || r.status);
      sats = j.sats.map(({ _src, ...o }) => o); tleT = j.t;
    } catch (e) {   // fall back to CelesTrak directly (CORS-enabled) for the two largest imaging groups
      const g = await Promise.allSettled(['resource', 'planet'].map((q) => fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${q}&FORMAT=json`).then((r) => r.json())));
      sats = g.flatMap((x) => (x.status === 'fulfilled' ? x.value : [])); tleT = Date.now() / 1000;
      if (!sats.length) { err = $t('orbital catalogue unavailable'); return; }
    }
    try { localStorage.setItem(CACHE, JSON.stringify({ t: tleT, sats })); } catch { /* quota */ }
  }
  function run() {
    if (busy || !sats.length) return Promise.resolve();
    busy = true; lastRun = Date.now();
    return new Promise((res) => {
      const w = new Worker(new URL('./orbits.worker.js', import.meta.url), { type: 'module' });
      w.onmessage = ({ data }) => {
        passes = data.passes.map((p) => ({ ...p, ok: usable(p), sun: sunElevation(p.tc) })); persistent = data.persistent;
        for (const p of passes) if (!recs.has(p.id)) { const o = sats.find((s) => s.NORAD_CAT_ID === p.id); if (o) try { recs.set(p.id, json2satrec(o)); } catch { /* bad element set */ } }
        busy = false; w.terminate(); publish(); paintSide(); handle.refresh(); res();
      };
      w.onerror = (e) => { err = $t('orbit calculation failed: ') + e.message; busy = false; w.terminate(); res(); };
      const now = Date.now();
      w.postMessage({ sats, lat: LIS.lat, lon: LIS.lon, t0: now - 12 * 3600e3, t1: now + 24 * 3600e3 });
    });
  }
  const active = (t = Date.now()) => passes.filter((p) => p.a <= t && p.b >= t);
  const shown = () => passes.filter((p) => filt === 'all' || (filt === 'vhr' && vhr(p)) || (filt === 'sar' && (p.s.kind === 'sar' || p.s.sar)) || (filt === 'mil' && p.s.kind === 'mil'));

  // ── ops bar: a watch while a sub-metre / military sensor has the city ──
  function publish() {
    const now = Date.now();
    const A = active(now).filter((p) => p.ok && (vhr(p) || p.s.kind === 'sar')).map((p) => ({
      id: `o:${p.id}:${Math.round(p.a / 1000)}`, sev: vhr(p) ? 1 : 0, kind: 'ÓRBITA', layer: 'orbitas', lat: LIS.lat, lon: LIS.lon, t: p.a / 1000,
      title: $t`${p.name} with access to {city} · ${KIND_PT[p.s.kind]} ${p.s.res}`, where: $t`${p.s.own} · until ${hm(p.b / 1000)} · ${p.off}° off nadir`,
    }));
    report('orbits', A);
  }

  // ── where a satellite is now (main thread, 1 Hz is plenty) ──
  function posNow(id, t = Date.now()) {
    const r = recs.get(id); if (!r) return null;
    const d = new Date(t), p = propagate(r, d); if (!p?.position) return null;
    const g = eciToGeodetic(p.position, gstime(d));
    return [degreesLat(g.latitude), degreesLong(g.longitude), g.height];
  }
  function skyAt(p, t) {   // interpolated az/el from the pass's sky samples
    const S = p.sky; if (!S.length || t < S[0][0] || t > S[S.length - 1][0]) return null;
    let i = 0; while (i < S.length - 2 && S[i + 1][0] < t) i++;
    const a = S[i], b = S[i + 1] || a, f = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
    let daz = b[1] - a[1]; if (daz > 180) daz -= 360; if (daz < -180) daz += 360;
    return [a[1] + daz * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }
  const dir = (az, el, out = new THREE.Vector3()) => out.set(Math.sin(az * D2R) * Math.cos(el * D2R), Math.sin(el * D2R), -Math.cos(az * D2R) * Math.cos(el * D2R));

  // ── 3D sky ──
  let skyKey = '';
  const tmp = new THREE.Vector3();
  function buildSky() {
    const now = Date.now(), list = [...new Set([...active(now).filter((p) => p.ok), ...(sel ? [sel] : [])])];
    const key = list.map((p) => p.id + ':' + p.a).join(',');
    if (key === skyKey) return list;
    skyKey = key;
    for (const c of [...sky.children]) { sky.remove(c); c.geometry?.dispose(); }
    for (const p of list) {
      const pts = p.sky.filter((s) => s[2] > 1).map((s) => dir(s[1], s[2]));
      if (pts.length < 2) continue;
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      const ln = new THREE.Line(g, lineMat(COL[p.s.kind], p === sel ? 0.9 : 0.45)); ln.userData.pass = p; ln.frustumCulled = false; ln.renderOrder = 5;
      sky.add(ln);
      const los = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), lineMat(COL[p.s.kind], 0.35));
      los.userData.los = p; los.frustumCulled = false; sky.add(los);
    }
    return list;
  }
  function update() {
    if (!on) return;
    const now = Date.now(), list = buildSky();
    const camD = camera.position.distanceTo(controls.target), R = Math.min(120000, Math.max(20000, camD * 3));
    sky.position.copy(controls.target); sky.scale.setScalar(R); sky.visible = true;
    const L = [];
    for (const c of sky.children) {
      const p = c.userData.los; if (!p) continue;
      const s = skyAt(p, now) || skyAt(p, p.tc); if (!s) { c.visible = false; continue; }
      c.visible = true; dir(s[0], s[1], tmp);
      const a = c.geometry.attributes.position; a.setXYZ(1, tmp.x, tmp.y, tmp.z); a.needsUpdate = true;
      const live = p.a <= now && p.b >= now;
      L.push({ x: controls.target.x + tmp.x * R, y: -(controls.target.z + tmp.z * R), z: controls.target.y + tmp.y * R, maxD: 1e9,
        cls: `orb-pin k-${p.s.kind}${live ? ' live' : ''}${p === sel ? ' sel' : ''}`,
        html: `<i></i><b>${esc(p.name)}</b><span>${live ? `${Math.round(s[2])} km · el ${Math.round(s[1])}°` : `${hm(p.a / 1000)}`}</span>`, onClick: () => select(p) });
    }
    const k = L.map((l) => l.html).join('|');
    if (k !== update.k) { labels.set(L); update.k = k; } else labels.set(L);
    labels.show(true); labels.update();
    if (now - lastRun > 30 * 60e3) run();
    if (now - (update.pt || 0) > 15000) { update.pt = now; publish(); paintSide(); }
  }

  // ── theatre panel ──
  function drawMap(ctx, proj, dpr, now) {
    const t = Date.now();
    // night side (sun below the horizon), 1° cells over the view
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    for (let la = 20; la < 60; la += 1) for (let lo = -40; lo < 25; lo += 1) if (sunElevation(t, la + 0.5, lo + 0.5) < 0) { const [x0, y0] = proj(la + 1, lo), [x1, y1] = proj(la, lo + 1); ctx.fillRect(x0, y0, x1 - x0 + 0.5, y1 - y0 + 0.5); }
    const pulse = 0.5 + 0.5 * Math.sin((now / 1250) * Math.PI * 2);
    const list = shown().filter((p) => (p.b > t - 15 * 60e3 && p.a < t + 3 * 3600e3) || p === sel);
    for (const p of list) {
      const live = p.a <= t && p.b >= t, isSel = p === sel, c = COL[p.s.kind];
      ctx.globalAlpha = isSel ? 1 : live ? 0.85 : 0.35;
      // swath (nadir sensors) or field of regard (agile), drawn as a band either side of the track
      if (isSel || live) {
        const T = p.track, wkm = Math.min(2500, (p.alt || 600) * Math.tan(p.s.max * D2R)), wmin = (p.alt || 600) * Math.tan((p.s.min || 0) * D2R);
        const side = (sgn, w) => T.map((q, i) => { const n = T[Math.min(T.length - 1, i + 1)], m = T[Math.max(0, i - 1)]; const dy = n[0] - m[0], dx = (n[1] - m[1]) * Math.cos(q[0] * D2R), L = Math.hypot(dx, dy) || 1; return [q[0] + (sgn * dx / L) * w / 111, q[1] - (sgn * dy / L) * w / 111 / Math.cos(q[0] * D2R)]; });
        for (const sgn of [1, -1]) {
          const A = side(sgn, wkm), B = side(sgn, wmin);
          ctx.beginPath(); A.forEach(([a, o], i) => { const [x, y] = proj(a, o); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); [...B].reverse().forEach(([a, o]) => { const [x, y] = proj(a, o); ctx.lineTo(x, y); }); ctx.closePath();
          ctx.fillStyle = c + (p.s.agile ? '14' : '22'); ctx.fill();
        }
      }
      ctx.strokeStyle = c; ctx.lineWidth = (isSel ? 1.8 : 1) * dpr; ctx.setLineDash(live || isSel ? [] : [3 * dpr, 4 * dpr]);
      ctx.beginPath(); p.track.forEach(([a, o], i) => { const [x, y] = proj(a, o); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]);
      const q = live || isSel ? posNow(p.id, live ? t : p.tc) : null;
      if (q) {
        const [x, y] = proj(q[0], q[1]);
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 3.2 * dpr, 0, 7); ctx.fill();
        if (live) { ctx.strokeStyle = c; ctx.globalAlpha = 0.3 + 0.5 * pulse; ctx.beginPath(); ctx.arc(x, y, (6 + 5 * pulse) * dpr, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
        ctx.fillStyle = '#eaf6fa'; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(`${p.name}${live ? '' : ' · ' + hm(p.tc / 1000)}`, x + 7 * dpr, y - 6 * dpr);
      }
    }
    ctx.globalAlpha = 1;
    const [lx, ly] = proj(LIS.lat, LIS.lon);
    ctx.strokeStyle = '#eaf6fa'; ctx.lineWidth = dpr; ctx.beginPath(); ctx.arc(lx, ly, 5 * dpr, 0, 7); ctx.moveTo(lx - 9 * dpr, ly); ctx.lineTo(lx + 9 * dpr, ly); ctx.moveTo(lx, ly - 9 * dpr); ctx.lineTo(lx, ly + 9 * dpr); ctx.stroke();
  }
  function gantt() {
    const t = Date.now(), t0 = t - 2 * 3600e3, t1 = t + 22 * 3600e3, W = 236, X = (v) => ((v - t0) / (t1 - t0)) * W;
    const L = shown().filter((p) => p.b > t0 && p.a < t1 && (filt !== 'all' || vhr(p) || p.s.kind === 'sar' || p.s.kind === 'dnb'));
    const rows = new Map(); for (const p of L) { const k = p.s.own; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(p); }
    const R = [...rows].slice(0, 14), H = 12;
    let svg = `<svg class="orb-gantt" viewBox="0 0 ${W} ${R.length * H + 14}">`;
    for (let h = Math.ceil(t0 / 3600e3) * 3600e3; h < t1; h += 3 * 3600e3) svg += `<line x1="${X(h)}" x2="${X(h)}" y1="0" y2="${R.length * H}" class="g"/><text x="${X(h)}" y="${R.length * H + 10}">${hm(h / 1000)}</text>`;
    // night shading
    for (let s = t0; s < t1; s += 600e3) if (sunElevation(s) < 0) svg += `<rect x="${X(s)}" y="0" width="${X(s + 600e3) - X(s) + 0.3}" height="${R.length * H}" class="n"/>`;
    R.forEach(([, ps], i) => ps.forEach((p) => { svg += `<rect data-k="${p.id}:${p.a}" x="${X(p.a)}" y="${i * H + 2}" width="${Math.max(1.6, X(p.b) - X(p.a))}" height="${H - 4}" fill="${COL[p.s.kind]}" opacity="${p.ok ? (p === sel ? 1 : 0.8) : 0.25}"><title>${esc(p.name)} ${hm(p.a / 1000)}–${hm(p.b / 1000)}</title></rect>`; }));
    svg += `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${R.length * H}" class="now"/></svg>`;
    return svg + `<div class="orb-rows">${R.map(([k]) => `<span>${esc(k)}</span>`).join('')}</div>`;
  }
  function paintSide() {
    if (!panel) return;
    const t = Date.now(), act = active(t).filter((p) => p.ok), next = shown().filter((p) => p.a > t && p.ok).slice(0, 12);
    const nextV = passes.find((p) => p.a > t && p.ok && vhr(p)), cur = act.filter(vhr);
    // longest stretch in the next 24 h with no usable sub-metre/radar access: the city's quiet window
    const iv = passes.filter((p) => p.ok && (vhr(p) || p.s.kind === 'sar') && p.b > t).map((p) => [Math.max(p.a, t), p.b]).sort((a, b) => a[0] - b[0]);
    let gap = [0, 0], c = t; for (const [a, b] of iv) { if (a - c > gap[1] - gap[0]) gap = [c, a]; c = Math.max(c, b); }
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b class="${cur.length ? 'amb' : ''}">${act.length}</b><span>sensors with access now</span></div><div><b>${passes.filter((p) => p.a > t && p.a < t + 3600e3 && p.ok).length}</b><span>next hour</span></div><div><b>${passes.filter((p) => p.a > t && p.a < t + 86400e3 && p.ok && vhr(p)).length}</b><span>sub-metre in 24 h</span></div></div>`
      + (act.length ? $t`<h4>Now</h4><div class="orb-list">${act.map((p) => row(p, true)).join('')}</div>` : $t('<h4>Now</h4><p class="muted">No modelled sensor has the city in view.</p>'))
      + (nextV ? $t`<p class="orb-next">Next sub-metre: <b>${esc(nextV.name)}</b> at ${hm(nextV.a / 1000)} (in ${Math.round((nextV.a - t) / 60e3)} min)</p>` : '')
      + (gap[1] > gap[0] ? $t`<p class="orb-next">Longest window with no sub-metre/radar in the next 24 h: ${hm(gap[0] / 1000)}–${hm(gap[1] / 1000)} (${((gap[1] - gap[0]) / 3600e3).toFixed(1)} h)</p>` : '')
      + $t`<h4>24 h · by operator</h4>${gantt()}<h4>Next passes</h4><div class="orb-list">${next.map((p) => row(p)).join('')}</div>`
      + (persistent.length ? $t`<h4>Permanent watch (geostationary)</h4><p class="muted">${persistent.map((p) => esc(p.name)).slice(0, 8).join(' · ')}</p>` : '');
    panel.foot.textContent = err || $t`CelesTrak orbital elements (NORAD, public) from ${hm(tleT)} · SGP4 · ${passes.length} passes computed · classified reconnaissance satellites are not in the public catalogue · possible access ≠ image taken`;
    panel.aside.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { const [id, a] = b.dataset.k.split(':').map(Number); const p = passes.find((x) => x.id === id && x.a === a); if (p) select(p); }));
  }
  const row = (p, live) => `<button data-k="${p.id}:${p.a}" class="orb-row${p === sel ? ' sel' : ''}"><i style="background:${COL[p.s.kind]}"></i><span><b>${esc(p.name)}</b><small>${KIND_PT[p.s.kind]} ${esc(p.s.res)} · ${esc(p.s.own)}</small></span><em>${live ? $t`until ${hm(p.b / 1000)}` : hm(p.a / 1000)}<small>${p.off}° · el ${Math.round(p.el)}°</small></em></button>`;
  function select(p) {
    sel = sel === p ? null : p; skyKey = ''; paintSide(); invalidate();
    if (panel && sel) { const q = posNow(p.id, Math.max(Date.now(), Math.min(p.b, p.tc))); if (q) Object.assign(panel.view, { cx: q[1] * 0.5 + LIS.lon * 0.5, cy: q[0] * 0.5 + LIS.lat * 0.5 }); }
  }

  const ICON = '<path d="M5 19 19 5"/><rect x="9" y="9" width="6" height="6" transform="rotate(45 12 12)"/><path d="M3 9l4-4 3 3-4 4zM14 19l4-4 3 3-4 4z"/>';
  const handle = registerLayer({
    id: 'orbitas', label: $t('Orbits'), group: 'analysis', icon: ICON,
    status: () => (passes.length ? $t`${active().filter((p) => p.ok).length} with access now · ${passes.filter((p) => p.a > Date.now() && p.a < Date.now() + 3600e3 && p.ok).length} in the next hour` : busy ? $t('computing orbits…') : err),
    about: 'Satellite overpasses: which imaging satellites (optical, radar/SAR, military, night-lights) can image the city now and in the next 24 h, from public NORAD orbital elements (CelesTrak) propagated with SGP4 and each sensor\'s swath / field of regard; optical counts only in daylight. Shows them in the 3D sky at true azimuth/elevation and on a theatre map with ground tracks and swaths.',
    ask: [{
      name: 'orbit_passes', label: [$t('Satellite passes'), 'Satellite passes'],
      description: 'Imaging satellites with access to the city now and upcoming (name, operator, sensor kind, best resolution, window start/end, off-nadir angle, whether light allows an image), plus the longest window with no sub-metre or radar coverage.',
      input_schema: { type: 'object', properties: { hours: { type: 'number', description: 'look-ahead, default 6' }, kind: { type: 'string', enum: ['all', 'optical', 'sar', 'military', 'submetre'] } } },
      run: async ({ hours = 6, kind = 'all' } = {}) => {
        if (!passes.length) { await loadTle(); await run(); }
        const t = Date.now(), f = (p) => kind === 'all' || (kind === 'optical' && p.s.kind === 'opt') || (kind === 'sar' && (p.s.kind === 'sar' || p.s.sar)) || (kind === 'military' && p.s.kind === 'mil') || (kind === 'submetre' && vhr(p));
        const L = passes.filter((p) => p.b > t && p.a < t + hours * 3600e3 && f(p)).slice(0, 25).map((p) => ({ name: p.name, operator: p.s.own, sensor: p.s.kind, best_res: p.s.res, start: new Date(p.a).toISOString(), end: new Date(p.b).toISOString(), now: p.a <= t, off_nadir_deg: p.off, max_elev_deg: p.el, imaging_possible: p.ok, sun_elev_deg: Math.round(p.sun) }));
        return { now: new Date(t).toISOString(), passes: L, note: 'access = geometry allows imaging; not proof an image was taken. Classified reconnaissance satellites are absent from public catalogues.', source: 'CelesTrak GP (NORAD), SGP4' };
      },
    }],
    async set(v) {
      on = v;
      if (v) {
        panel = theatre({ tag: $t('CORVO · ORBITS'), title: $t('Who sees {city} from space'), cls: 'orb', view: { cx: -8, cy: 39.5, span: 34 },
          segs: [['all', $t('ALL')], ['vhr', $t('SUB-METRE')], ['sar', 'RADAR'], ['mil', $t('MILITARY')]], seg: filt, onSeg: (w) => { filt = w; paintSide(); },
          onClose: () => handle.setOn(false), draw: drawMap,
          onPick: (la, lo, proj, dpr) => { const t = Date.now(); let best = null, bd = 14 * dpr; for (const p of shown()) { const q = posNow(p.id, p.a <= t && p.b >= t ? t : p.tc); if (!q) continue; const [x, y] = proj(q[0], q[1]), [cx, cy] = proj(la, lo), d = Math.hypot(x - cx, y - cy); if (d < bd) { bd = d; best = p; } } if (best) select(best); } });
        panel.aside.innerHTML = $t('<p class="muted">loading the orbital catalogue…</p>');
        if (!sats.length) await loadTle();
        if (!passes.length || Date.now() - lastRun > 30 * 60e3) await run(); else paintSide();
      } else { panel?.close(); panel = null; sky.visible = false; labels.show(false); sel = null; }
      invalidate();
    },
  });
  // keep the watch alive in the ops bar even while the layer is off (cheap: recompute every 30 min, publish every minute)
  setTimeout(async () => { if (!sats.length) await loadTle(); if (!passes.length) await run(); setInterval(() => { if (!on) { publish(); if (Date.now() - lastRun > 30 * 60e3) run(); } }, 60000); }, 8000);
  window.__orbits = { get passes() { return passes; }, active, run, select };
  return { update, handle };
}
