// SOLO — the ground moving under the city, from space. Copernicus European Ground Motion Service (EGMS) Level-3 Ortho:
// Sentinel-1 InSAR, 100 m grid, vertical (Up) and East-West velocity, GNSS-calibrated, with displacement time series
// (built by iLisboa's fetch-egms Action → release egms/egms.bin.gz; layout in pipeline/egms/build.mjs). Here:
//   · the velocity field draped on the 3D city (red sinking, blue rising), mm/yr;
//   · hotspots: connected areas sinking ≥ 3 mm/yr, with acceleration (is it speeding up?);
//   · exposure: bridges/viaducts/tunnels (differential motion along the structure matters more than the mean),
//     substations and critical assets on moving ground;
//   · tap anywhere: the nearest point's displacement history.
// Honest limits: EGMS is yearly (latest epoch = end of its release window, not live); 100 m cells average several
// buildings; InSAR sees reflective surfaces only (gaps on vegetation and water).
import { registerLayer, geo } from '../../layers/registry.js';
import { createOverlay } from '../../layers/overlay.js';
import { theatre } from './panel.js';
import { report, esc, kmBetween } from './bus.js';
import { $t } from '../../i18n/index.js';

const SRC = '/api/corvo?k=rel&repo=iLisboa&tag=egms&a=egms.bin.gz';
const BB = { s: 38.55, n: 38.95, w: -9.5, e: -9.0 }, DLAT = 0.0009, DLON = 0.00115;   // ~100 m cells
const GW = Math.ceil((BB.e - BB.w) / DLON), GH = Math.ceil((BB.n - BB.s) / DLAT);
const col = (v) => { const a = Math.max(-1, Math.min(1, v / 8)); return a < 0 ? [255, Math.round(200 * (1 + a)), Math.round(120 * (1 + a))] : [Math.round(200 * (1 - a)), Math.round(220 - 60 * a), 255]; };

async function load() {
  const r = await fetch(SRC);
  if (!r.ok) { const l = await fetch(SRC.replace('&a=egms.bin.gz', '')).then((x) => (x.ok ? x.json() : null)).catch(() => null); throw new Error(!l?.assets?.some((a) => a[0] === 'egms.bin.gz') ? 'sem dados' : `egms ${r.status}`); }
  const buf = await r.arrayBuffer(), u8 = new Uint8Array(buf);
  const raw = u8[0] === 0x1f && u8[1] === 0x8b ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
  const dv = new DataView(raw), hl = dv.getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, hl)));
  const n = head.n, D = head.dates.length, lat = new Float64Array(n), lon = new Float64Array(n), v = new Float32Array(n), sd = new Float32Array(n), acc = new Float32Array(n), ve = new Float32Array(n);
  let o = 4 + hl;
  for (let i = 0; i < n; i++, o += 18) { lat[i] = dv.getInt32(o, true) / 1e6; lon[i] = dv.getInt32(o + 4, true) / 1e6; v[i] = dv.getInt16(o + 8, true) / 100; sd[i] = dv.getInt16(o + 10, true) / 100; acc[i] = dv.getInt16(o + 12, true) / 100; const e = dv.getInt16(o + 14, true); ve[i] = e === -32768 ? NaN : e / 100; }
  const ts = new Map();
  for (let s = 0; s < (head.ns || 0); s++) { const i = dv.getUint32(o, true), a = new Float32Array(D); for (let j = 0; j < D; j++) a[j] = dv.getInt16(o + 4 + 2 * j, true) / 10; ts.set(i, a); o += 4 + 2 * D; }
  // grid index for neighbour queries
  const grid = new Int32Array(GW * GH).fill(-1), cellOf = (la, lo) => { const i = Math.floor((lo - BB.w) / DLON), j = Math.floor((BB.n - la) / DLAT); return i < 0 || j < 0 || i >= GW || j >= GH ? -1 : j * GW + i; };
  for (let i = 0; i < n; i++) { const c = cellOf(lat[i], lon[i]); if (c >= 0) grid[c] = i; }
  return { head, n, lat, lon, v, sd, acc, ve, ts, grid, cellOf };
}
// points within r metres of (la, lo)
function near(G, la, lo, r) {
  const out = [], di = Math.ceil(r / 100) + 1, c = G.cellOf(la, lo); if (c < 0) return out;
  const ci = c % GW, cj = (c / GW) | 0;
  for (let j = cj - di; j <= cj + di; j++) for (let i = ci - di; i <= ci + di; i++) { if (i < 0 || j < 0 || i >= GW || j >= GH) continue; const p = G.grid[j * GW + i]; if (p >= 0 && kmBetween(la, lo, G.lat[p], G.lon[p]) * 1000 <= r) out.push(p); }
  return out;
}

export function initGround({ infra, invalidate = () => {}, marks }) {
  let on = false, panel = null, G = null, err = '', busy = false, hot = [], exp = [], sel = null, pick = null, seg = 'hot';
  const ov = createOverlay([...geo.toLocal(BB.s, BB.w), ...geo.toLocal(BB.n, BB.e)], GW, GH), me = {};

  async function run() {
    if (busy || G) return; busy = true; paintSide();
    try {
      G = await load();
      // hotspots: 8-connected cells sinking ≥ 3 mm/yr (and beyond 2σ of their own estimate)
      const seen = new Uint8Array(G.n), sink = (p) => G.v[p] <= -3 && G.v[p] < -2 * Math.max(0.3, G.sd[p]);
      hot = [];
      for (let p = 0; p < G.n; p++) {
        if (seen[p] || !sink(p)) continue;
        const q = [p], L = []; seen[p] = 1;
        while (q.length) { const a = q.pop(); L.push(a); const c = G.cellOf(G.lat[a], G.lon[a]), ci = c % GW, cj = (c / GW) | 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= GW || j >= GH) continue; const b = G.grid[j * GW + i]; if (b >= 0 && !seen[b] && sink(b)) { seen[b] = 1; q.push(b); } } }
        if (L.length < 3) continue;
        let la = 0, lo = 0, vm = 0, mn = 0, ac = 0; for (const a of L) { la += G.lat[a]; lo += G.lon[a]; vm += G.v[a]; ac += G.acc[a]; mn = Math.min(mn, G.v[a]); }
        hot.push({ pts: L, lat: la / L.length, lon: lo / L.length, v: vm / L.length, min: mn, acc: ac / L.length, km2: L.length * 0.01 });
      }
      hot.sort((a, b) => b.km2 * -b.v - a.km2 * -a.v);
      const P = window.__deepParishes || {};
      for (const h of hot) { let b = null, bd = 1e9; for (const [k, [a, c]] of Object.entries(P)) { const d = kmBetween(h.lat, h.lon, a, c); if (d < bd) { bd = d; b = k; } } h.parish = b; }
      // exposure: road structures (differential motion along them) + substations + critical assets
      exp = [];
      try {
        await infra?.load(); infra?.sim.loadStructures();
        for (let k = 0; k < 40 && !infra?.sim.structures; k++) await new Promise((r) => setTimeout(r, 250));
        const d = infra?.data;
        for (const s of infra?.sim.structures || []) {
          if (s.L < 150) continue;
          const [la, lo] = geo.toLatLon(s.x, s.y), pts = near(G, la, lo, Math.min(1500, s.L / 2 + 100)); if (pts.length < 2) continue;
          const vs = pts.map((p) => G.v[p]), mean = vs.reduce((a, b) => a + b, 0) / vs.length, diff = Math.max(...vs) - Math.min(...vs);
          if (mean <= -2 || diff >= 4) exp.push({ kind: s.kind === 'bridge' ? $t('Bridge / viaduct') : $t('Tunnel'), name: s.name, lat: la, lon: lo, v: mean, diff, acc: pts.reduce((a, p) => a + G.acc[p], 0) / pts.length, n: pts.length, crit: /Ponte /.test(s.name) || s.cls === 0 });
        }
        if (d) {
          d.subs.forEach((s) => { if (!'TD'.includes(s.k)) return; const [la, lo] = geo.toLatLon(s.x, s.y), pts = near(G, la, lo, 150); if (!pts.length) return; const v = pts.reduce((a, p) => a + G.v[p], 0) / pts.length; if (v <= -2) exp.push({ kind: $t('Substation'), name: s.n, lat: la, lon: lo, v, diff: 0, acc: pts.reduce((a, p) => a + G.acc[p], 0) / pts.length, n: pts.length, crit: s.k === 'T' }); });
          d.assets.forEach((a) => { if (!['urg', 'hosp', 'eta', 'res', 'dc', 'ix', 'depot', 'tanks', 'gas', 'airport'].includes(a.s)) return; const [la, lo] = geo.toLatLon(a.x, a.y), pts = near(G, la, lo, 150); if (!pts.length) return; const v = pts.reduce((s, p) => s + G.v[p], 0) / pts.length; if (v <= -2) exp.push({ kind: a.s === 'urg' || a.s === 'hosp' ? 'Hospital' : a.s === 'eta' || a.s === 'res' ? $t('Water') : a.s === 'dc' || a.s === 'ix' ? $t('Data') : a.s === 'airport' ? $t('Airport') : $t('Fuel'), name: a.name, lat: la, lon: lo, v, diff: 0, acc: pts.reduce((s, p) => s + G.acc[p], 0) / pts.length, n: pts.length, crit: true }); });
        }
      } catch (e) { console.warn('solo exposure', e); }
      exp.sort((a, b) => (b.crit - a.crit) || (Math.min(a.v, -a.diff) - Math.min(b.v, -b.diff)));
      // ground overlay
      ov.data.fill(0);
      for (let p = 0; p < G.n; p++) { const c = G.cellOf(G.lat[p], G.lon[p]); if (c < 0) continue; const i = c % GW, j = GH - 1 - ((c / GW) | 0), o = (j * GW + i) * 4, [r, g, b] = col(G.v[p]); ov.data[o] = r; ov.data[o + 1] = g; ov.data[o + 2] = b; ov.data[o + 3] = Math.round(Math.min(1, 0.25 + Math.abs(G.v[p]) / 6) * 200); }
      ov.upload();
      report('ground', [
        ...exp.filter((e) => e.crit && (e.v <= -3 || e.diff >= 5)).slice(0, 6).map((e) => ({ id: `solo:${e.name}`, sev: e.acc < -1 ? 1 : 0, kind: $t('GROUND'), title: $t`${e.kind} on moving ground · ${e.name}`, where: `${e.v.toFixed(1)} mm/ano${e.diff ? $t` · differential ${e.diff.toFixed(1)} mm/yr along the structure` : ''}${e.acc < -1 ? ' · a acelerar' : ''} · EGMS ${G.head.release}`, lat: e.lat, lon: e.lon, t: Date.now() / 1000, layer: 'solo' })),
      ]);
    } catch (e) { err = String(e.message || e); }
    busy = false; paintSide(); if (on && G) ov.show(me, { k: 0.8, mode: 1 }); invalidate();
  }

  const spark = (a, dates) => { if (!a) return ''; const W = 260, H = 60, mn = Math.min(0, ...a), mx = Math.max(0, ...a), y = (v) => H - 4 - ((v - mn) / Math.max(1, mx - mn)) * (H - 8); return `<svg class="solo-ts" viewBox="0 0 ${W} ${H}"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(127,231,255,.25)"/><polyline fill="none" stroke="#7FE7FF" stroke-width="1.5" points="${[...a].map((v, i) => `${((i / (a.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/></svg><small>${dates[0]} → ${dates.at(-1)} · ${a.at(-1) > 0 ? '+' : ''}${a.at(-1).toFixed(1)} mm</small>`; };

  function paintSide() {
    if (!panel) return;
    if (!G) { panel.aside.innerHTML = `<p class="muted">${busy ? 'a ler o EGMS…' : err === 'sem dados' ? $t('The EGMS data hasn\'t been downloaded yet: Copernicus requires a free token (EU Login account). Once the token is in the repository, the fetch-egms Action builds it and this layer lights up by itself.') : esc(err)}</p>`; panel.foot.textContent = 'Copernicus EGMS (Sentinel-1 InSAR) · L3 Ortho 100 m'; return; }
    const head = $t`<div class="gn-stats"><div><b class="${hot.length ? 'amb' : ''}">${hot.length}</b><span>areas sinking ≥ 3 mm/yr</span></div><div><b>${exp.filter((e) => e.crit).length}</b><span>critical structures exposed</span></div><div><b>${(G.n / 1000).toFixed(0)} k</b><span>100 m points</span></div></div>`;
    let body = '';
    if (pick != null) body += $t`<div class="dp-card"><b>Point ${G.lat[pick].toFixed(4)}, ${G.lon[pick].toFixed(4)}</b><p>Vertical <b>${G.v[pick].toFixed(1)}</b> ± ${G.sd[pick].toFixed(1)} mm/yr · East-West ${isNaN(G.ve[pick]) ? '—' : G.ve[pick].toFixed(1) + ' mm/ano'} · acceleration ${G.acc[pick].toFixed(2)} mm/yr²</p>${spark(G.ts.get(pick), G.head.dates) || $t('<small>history kept only for points moving ≥ 1.5 mm/yr</small>')}</div>`;
    if (seg === 'hot') body += hot.length ? `<div class="dp-list">${hot.slice(0, 30).map((h, i) => $t`<button data-h="${i}" class="${sel === i ? 'sel' : ''}"><i style="background:#ff6a4d"></i><span><b>${esc(h.parish || '')}</b><small>${h.km2.toFixed(2)} km² · mean ${h.v.toFixed(1)}, worst ${h.min.toFixed(1)} mm/yr${h.acc < -0.5 ? ' · a acelerar' : ''}</small></span><em>${h.v.toFixed(1)}</em></button>`).join('')}</div>` : $t('<p class="muted">No contiguous area sinking ≥ 3 mm/yr above the noise.</p>');
    else body += exp.length ? $t`<div class="dp-list">${exp.slice(0, 40).map((e, i) => `<button data-e="${i}"><i style="background:${e.crit ? '#ffb020' : '#7FE7FF'}"></i><span><b>${esc(e.name || e.kind)}</b><small>${esc(e.kind)} · ${e.v.toFixed(1)} mm/ano${e.diff ? ` · diferencial ${e.diff.toFixed(1)}` : ''}${e.acc < -1 ? ' · a acelerar' : ''} · ${e.n} pts</small></span><em>${(e.diff >= 4 ? e.diff : e.v).toFixed(1)}</em></button>`).join('')}</div><p class="dp-why">Bridges and viaducts: what matters is the differential between points along the structure (uneven settlement), not the mean.</p>` : $t('<p class="muted">No critical structure on moving ground above the thresholds.</p>');
    panel.aside.innerHTML = head + body + $t`<div class="gn-legend"><i style="background:#ff2828"></i>sinking <i style="background:#c8dcff"></i>stable <i style="background:#3c8cff"></i>rising · tap the map: the point's history</div>`;
    panel.foot.textContent = $t`Copernicus EGMS ${G.head.release} · ${G.head.product} · ${G.head.dates.length} quarterly epochs · yearly, not real time · 100 m cells merge several buildings · © EU, Copernicus Land Monitoring Service`;
    panel.aside.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => { sel = +b.dataset.h; const h = hot[sel]; Object.assign(panel.view, { cx: h.lon, cy: h.lat, k: 8 }); const [x, y] = geo.toLocal(h.lat, h.lon); marks?.flyTo?.(x, y, 2500, { orbit: true }); paintSide(); }));
    panel.aside.querySelectorAll('[data-e]').forEach((b) => (b.onclick = () => { const e = exp[+b.dataset.e]; Object.assign(panel.view, { cx: e.lon, cy: e.lat, k: 10 }); const [x, y] = geo.toLocal(e.lat, e.lon); marks?.flyTo?.(x, y, 2000, { orbit: true }); }));
  }
  function drawMap(ctx, proj, dpr) {
    if (!G) return;
    const [a, b] = proj(BB.n, BB.w), [c, d] = proj(BB.n - DLAT, BB.w + DLON), sx = c - a + 0.5, sy = d - b + 0.5;
    for (let p = 0; p < G.n; p++) { const [x, y] = proj(G.lat[p], G.lon[p]); const [r, g, bb] = col(G.v[p]); ctx.fillStyle = `rgba(${r},${g},${bb},${Math.min(0.9, 0.2 + Math.abs(G.v[p]) / 6)})`; ctx.fillRect(x - sx / 2, y - sy / 2, sx, sy); }
    if (sel != null && hot[sel]) { const [x, y] = proj(hot[sel].lat, hot[sel].lon); ctx.strokeStyle = '#eaf6fa'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.arc(x, y, 16 * dpr, 0, 7); ctx.stroke(); }
    if (pick != null) { const [x, y] = proj(G.lat[pick], G.lon[pick]); ctx.strokeStyle = '#7FE7FF'; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(x - 6 * dpr, y - 6 * dpr, 12 * dpr, 12 * dpr); }
  }

  const handle = registerLayer({
    id: 'solo', label: $t('Ground (InSAR)'), group: 'intel',
    icon: '<path d="M3 17c3-2 5 2 9 0s6-2 9 0"/><path d="M12 3v9M9 9l3 3 3-3"/>',
    status: () => (G ? `${hot.length} zonas a afundar · EGMS ${G.head.release}` : busy ? 'a ler o EGMS…' : err === 'sem dados' ? $t('waiting for data') : err),
    about: 'Ground motion from space: Copernicus EGMS Level-3 Ortho (Sentinel-1 InSAR, 100 m grid, vertical and east-west velocity in mm/yr, GNSS-calibrated, quarterly displacement history) over the Lisbon region; subsidence hotspots with acceleration, and bridges/viaducts/tunnels (differential motion), substations, hospitals, water and fuel sites on moving ground. Yearly product, not live.',
    ask: [{ name: 'ground_motion', label: ['Movimento do solo', 'Ground motion'], description: 'Where the ground is sinking or rising around Lisbon (EGMS InSAR, mm/yr), the subsidence hotspots, and critical infrastructure (bridges with differential motion, substations, hospitals, water, fuel) on moving ground. Optionally the velocity at a given lat/lon.', input_schema: { type: 'object', properties: { lat: { type: 'number' }, lon: { type: 'number' } } },
      run: async ({ lat, lon } = {}) => { await run(); if (!G) return { error: err === 'sem dados' ? 'EGMS data not downloaded yet (needs the free Copernicus download token)' : err }; const at = lat != null ? near(G, lat, lon, 200) : []; return { release: G.head.release, points: G.n, at_location: at.length ? { vertical_mm_yr: +(at.reduce((a, p) => a + G.v[p], 0) / at.length).toFixed(1), points: at.length } : undefined, hotspots: hot.slice(0, 12).map((h) => ({ parish: h.parish, km2: +h.km2.toFixed(2), mean_mm_yr: +h.v.toFixed(1), worst_mm_yr: +h.min.toFixed(1), accelerating: h.acc < -0.5, lat: +h.lat.toFixed(4), lon: +h.lon.toFixed(4) })), exposed: exp.slice(0, 15).map((e) => ({ kind: e.kind, name: e.name, mean_mm_yr: +e.v.toFixed(1), differential_mm_yr: +e.diff.toFixed(1), accelerating: e.acc < -1 })), source: 'Copernicus EGMS L3 Ortho (Sentinel-1 InSAR), yearly; 100 m cells' }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: $t('CORVO · GROUND'), title: $t('The ground that moves, seen from space'), cls: 'solo', segs: [['hot', $t('Areas')], ['exp', $t('Infrastructure')]], seg, onSeg: (s) => { seg = s; paintSide(); }, view: { cx: -9.17, cy: 38.74, span: 0.35 }, onClose: () => handle.setOn(false), draw: drawMap, onPick: (la, lo) => { if (!G) return; const L = near(G, la, lo, 300); if (!L.length) return; pick = L.sort((a, b) => kmBetween(la, lo, G.lat[a], G.lon[a]) - kmBetween(la, lo, G.lat[b], G.lon[b]))[0]; paintSide(); } }); paintSide(); if (G) ov.show(me, { k: 0.8, mode: 1 }); else run(); }
      else { panel?.close(); panel = null; ov.hide(me); }
      invalidate();
    },
  });
  setTimeout(run, 60000);
  return { get state() { return G && { head: G.head, hot, exp }; } };
}
