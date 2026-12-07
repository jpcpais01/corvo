// APAGÕES — blackouts seen from space, every night.
// Source: NASA GIBS VIIRS Day/Night Band at-sensor radiance (NOAA-20 and NOAA-21, ~01:30 and ~02:20 passes, 500 m,
// available ~3 h after the pass), decoded back to nW/cm²/sr from its published grey colour map (≈ 38.2·(g/255)^2.1,
// saturating at 38 nW in the brightest core), and the VIIRS night clear-sky confidence (1 km) so clouds don't read as
// darkness. For every pixel: a baseline = median of past clear nights with similar moonlight; last night vs baseline. A lit area
// (baseline ≥ 3 nW) that drops below 35 % under a clear sky, in a connected patch ≥ 0.75 km², is a blackout candidate;
// a planned E-Redes cut in that parish that night explains it ("programado"). Patches that brighten ×3 are flagged too
// (fires, floodlights, events). Moonlight changes the whole scene 3–10×, so each pass is compared only with nights of
// similar moonlight, normalised by the region-wide ratio, must fall below its own worst 10 %, and the other satellite's
// pass that night must agree. Thin cloud can still darken: the clear-sky mask and the card say so. Runs in the browser; nights are cached locally (≈ 15 KB each).
import { registerLayer, geo } from '../../layers/registry.js';
import { createOverlay } from '../../layers/overlay.js';
import { theatre } from './panel.js';
import { report, esc, kmBetween } from './bus.js';
import { $t } from '../../i18n/index.js';

const BB = { s: 38.55, n: 38.95, w: -9.5, e: -9.0 };
const DNB = { z: 7, r: 22, c: 75, deg: 2.25, lat0: 40.5, lon0: -11.25 }, CSK = { z: 6, r: 11, c: 37, deg: 4.5, lat0: 40.5, lon0: -13.5 };
const SATS = [['NOAA20', 'NOAA-20'], ['NOAA21', 'NOAA-21']];
const res = DNB.deg / 512, X0 = Math.round((BB.w - DNB.lon0) / res), X1 = Math.round((BB.e - DNB.lon0) / res), Y0 = Math.round((DNB.lat0 - BB.n) / res), Y1 = Math.round((DNB.lat0 - BB.s) / res);
const W = X1 - X0, H = Y1 - Y0, PXKM2 = (res * 111) * (res * 111 * Math.cos(38.75 * Math.PI / 180));
const rad = (g) => 38.2 * Math.pow(g / 255, 2.1);
const CS_G = [247, 241, 235, 228, 220, 211, 202, 192, 177, 159, 140, 125, 111, 94, 68, 46, 28, 9, 0];
function clearConf(r, g, b) {
  if (!r && !g && !b) return -1;
  if (g === 0) return 0.88 + Math.max(0, Math.min(1, (175 - r) / 48)) * 0.12;
  for (let i = 1; i < CS_G.length; i++) if (g >= CS_G[i]) return (i - 1) * 0.05 + ((CS_G[i - 1] - g) / Math.max(1, CS_G[i - 1] - CS_G[i])) * 0.05;
  return 0.88;
}
export const BO_GRID = { get W() { return W; }, get H() { return H; }, res, BB };
const pxLL = (i, j) => [BB.n - (j + 0.5) * res, BB.w + (i + 0.5) * res];
const day = (k) => new Date(Date.now() - k * 86400e3).toISOString().slice(0, 10);
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// moonlight on the ground at time t (ms): illuminated fraction × sin(altitude) over Lisbon (low-precision lunar
// position, ~1°; enough to group nights by how much the moon lights the scene)
function moonLight(t) {
  const r = Math.PI / 180, d = t / 86400e3 - 10957.5, L = 218.316 + 13.176396 * d, Mm = 134.963 + 13.064993 * d, F = 93.272 + 13.22935 * d;
  const lon = (L + 6.289 * Math.sin(Mm * r)) * r, lat = 5.128 * Math.sin(F * r) * r, e = 23.4397 * r;
  const ra = Math.atan2(Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e), Math.cos(lon)), dec = Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon));
  const H = (280.16 + 360.9856235 * d - 9.14) * r - ra, phi = 38.72 * r;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const Ms = (357.5291 + 0.98560028 * d) * r, Ls = Ms + (1.9148 * Math.sin(Ms) + 0.02 * Math.sin(2 * Ms)) * r + (102.9372 + 180) * r;
  const k = (1 - Math.cos(lat) * Math.cos(lon - Ls)) / 2;
  return k * Math.max(0, Math.sin(alt));
}

async function tile(layer, set, T, date) {
  const r = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/${layer}/default/${date}/${set}/${T.z}/${T.r}/${T.c}.png`);
  if (!r.ok) throw new Error(`${layer} ${date} ${r.status}`);
  const bm = await createImageBitmap(await r.blob()), cv = new OffscreenCanvas(bm.width, bm.height), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bm, 0, 0); return g;
}
async function night(sat, date) {   // → { g: Uint8 grey W×H (255 = no data marker 1), c: Uint8 clear 0–100 (255 none) }
  const key = `corvo.dnb.${sat}.${date}`;
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); if (v) return v.none ? null : { g: unb64(v.g), c: unb64(v.c) }; } catch { /* none */ }
  try {
    const ctx = await tile(`VIIRS_${sat}_DayNightBand_At_Sensor_Radiance`, '500m', DNB, date), D = ctx.getImageData(X0, Y0, W, H).data;
    const g = new Uint8Array(W * H); let valid = 0;
    for (let k = 0; k < W * H; k++) { const R = D[k * 4], G = D[k * 4 + 1], B = D[k * 4 + 2]; const nodata = (B > R + 40) || D[k * 4 + 3] === 0; g[k] = nodata ? 1 : Math.max(2, R); if (!nodata) valid++; }   // 1 = no data
    const c = new Uint8Array(W * H).fill(255);
    try {
      const cx = await tile('VIIRS_NOAA20_Clear_Sky_Confidence_Night', '1km', CSK, date), cres = CSK.deg / 512;
      const cx0 = Math.floor((BB.w - CSK.lon0) / cres), cy0 = Math.floor((CSK.lat0 - BB.n) / cres), cw = Math.ceil((BB.e - BB.w) / cres) + 1, ch = Math.ceil((BB.n - BB.s) / cres) + 1;
      const C = cx.getImageData(cx0, cy0, Math.min(cw, 512 - cx0), ch).data, cww = Math.min(cw, 512 - cx0);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const [la, lo] = pxLL(i, j); const ci = Math.min(cww - 1, Math.floor((lo - CSK.lon0) / cres) - cx0), cj = Math.min(ch - 1, Math.floor((CSK.lat0 - la) / cres) - cy0); const o = (cj * cww + ci) * 4; const v = clearConf(C[o], C[o + 1], C[o + 2]); c[j * W + i] = v < 0 ? 255 : Math.round(v * 100); }
    } catch { /* no mask that night: treated as unknown */ }
    const out = valid > W * H * 0.3 ? { g, c } : null;
    try { localStorage.setItem(key, JSON.stringify(out ? { g: b64(g), c: b64(c) } : { none: 1 })); } catch { /* quota: fine, refetch next time */ }
    return out;
  } catch { return null; }
}

export function initBlackout({ invalidate = () => {}, marks }) {
  let on = false, panel = null, busy = false, st = null, err = '', sel = null, pw = null;
  const [ax, ay] = geo.toLocal(BB.s, BB.w), [bx, by] = geo.toLocal(BB.n, BB.e);
  const ov = createOverlay([ax, ay, bx, by], W, H), me = {};

  async function run() {
    if (busy) return; busy = true; err = ''; paintSide();
    try {
      const nights = [];
      for (let k = 0; k <= 30; k++) for (const [sat] of SATS) nights.push([sat, day(k)]);
      const got = [];
      for (let i = 0; i < nights.length; i += 6) { const part = await Promise.all(nights.slice(i, i + 6).map(([s, d]) => night(s, d).then((n) => (n ? { sat: s, date: d, ...n } : null)))); got.push(...part.filter(Boolean)); if (panel) paintSide($t`reading VIIRS nights… ${Math.min(nights.length, i + 6)}/${nights.length}`); }
      if (!got.length) throw new Error($t('GIBS has no VIIRS images for the region'));
      const clearFrac = (n) => { let c = 0, v = 0; for (let k = 0; k < W * H; k++) { if (n.g[k] === 1) continue; v++; if (n.c[k] !== 255 && n.c[k] >= 85) c++; } return v ? c / v : 0; };
      // last night = most recent date with data; both passes of that night (NOAA-20 and NOAA-21, ~50 min apart) are
      // judged separately and a dark patch must show in every clear pass of the night to count as confirmed
      const latestDate = got.map((n) => n.date).sort().pop();
      const tonight = got.filter((n) => n.date === latestDate).sort((a, b) => clearFrac(b) - clearFrac(a));
      const last = tonight[0], pool = got.filter((n) => n.date !== latestDate);
      for (const n of got) n.moon ??= moonLight(Date.parse(n.date + 'T02:00:00Z'));
      // baseline per pass: clear nights with similar moonlight (at-sensor radiance includes moonlit ground and haze: a
      // full-moon night is 3–10× brighter than a dark one, so a mixed median makes every new-moon night look "dark")
      const judge = (cur) => {
        const sim = pool.filter((n) => n.sat === cur.sat).sort((a, b) => Math.abs(a.moon - cur.moon) - Math.abs(b.moon - cur.moon));
        const base = sim.filter((n) => Math.abs(n.moon - cur.moon) < 0.12).length >= 8 ? sim.filter((n) => Math.abs(n.moon - cur.moon) < 0.12) : sim.slice(0, 10);
        const B = new Float32Array(W * H), N = new Uint8Array(W * H), R = new Float32Array(W * H), P10 = new Float32Array(W * H), vals = [];
        for (let k = 0; k < W * H; k++) {
          vals.length = 0;
          for (const n of base) if (n.g[k] !== 1 && (n.c[k] === 255 || n.c[k] >= 85)) vals.push(rad(n.g[k]));
          N[k] = vals.length; vals.sort((a, b) => a - b); B[k] = vals.length ? vals[vals.length >> 1] : 0; P10[k] = vals.length ? vals[Math.floor(vals.length * 0.1)] : 0;
          R[k] = cur.g[k] === 1 ? -1 : rad(cur.g[k]);
        }
        // scene normalisation: the median ratio over all lit pixels removes what is common to the whole region tonight
        // (residual moon, haze, view angle); a blackout is local, so it survives
        const rs = []; for (let k = 0; k < W * H; k++) if (B[k] >= 3 && R[k] > 0 && N[k] >= 3) rs.push(R[k] / B[k]);
        rs.sort((a, b) => a - b); const f = rs.length > 50 ? Math.max(0.3, Math.min(3, rs[rs.length >> 1])) : 1;
        const flag = new Int8Array(W * H);
        for (let k = 0; k < W * H; k++) {
          if (R[k] < 0 || N[k] < 3 || (cur.c[k] !== 255 && cur.c[k] < 85)) continue;
          const r = R[k] / f;
          if (B[k] >= 3 && r < 0.35 * B[k] && R[k] < P10[k]) flag[k] = -1;          // dark: well below normal AND below its own worst 10 %
          else if (B[k] >= 0.5 && r > 3 * B[k] && R[k] > 3) flag[k] = 1;
        }
        return { B, R, N, flag, f, baseN: base.length };
      };
      const J = tonight.map((n) => ({ n, ...judge(n) })), j0 = J[0];
      const B = j0.B, R = j0.R, N = j0.N, flag = j0.flag, base = { length: j0.baseN };
      // the other pass of the night confirms or vetoes: a pixel counts if every clear pass of the night flags it
      for (const o of J.slice(1)) for (let k = 0; k < W * H; k++) { if (!flag[k]) continue; const valid = o.R[k] >= 0 && (o.n.c[k] === 255 || o.n.c[k] >= 85); if (valid && o.flag[k] !== flag[k]) flag[k] = 0; }
      const confirmed = J.length > 1;
      const seen = new Uint8Array(W * H), patches = [];
      for (let k = 0; k < W * H; k++) {
        if (!flag[k] || seen[k]) continue;
        const f = flag[k], q = [k], px = []; seen[k] = 1;
        while (q.length) { const p = q.pop(); px.push(p); const i = p % W, j = (p / W) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const o = b * W + a; if (!seen[o] && flag[o] === f) { seen[o] = 1; q.push(o); } } }
        const area = px.length * PXKM2; if (area < 0.75) continue;
        let la = 0, lo = 0, rb = 0, rn = 0; for (const p of px) { const [a, b] = pxLL(p % W, (p / W) | 0); la += a; lo += b; rb += B[p]; rn += R[p]; }
        la /= px.length; lo /= px.length;
        patches.push({ f, area, lat: la, lon: lo, base: rb / px.length, now: rn / px.length, n: px.length, px });
      }
      // parish + planned cuts
      const parishes = window.__deepParishes || {};
      const near = (la, lo) => { let best = null, bd = 1e9; for (const [k, [a, b]] of Object.entries(parishes)) { const d = kmBetween(la, lo, a, b); if (d < bd) { bd = d; best = k; } } return best; };
      try { const w = encodeURIComponent(`data >= "${day(1)}" and data <= "${day(0)}"`); pw = await (await fetch(`https://e-redes.opendatasoft.com/api/explore/v2.1/catalog/datasets/network-scheduling-work/records?limit=100&where=${w}`)).json(); } catch { /* none */ }
      const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
      for (const p of patches) { p.parish = near(p.lat, p.lon); p.planned = (pw?.results || []).find((r) => norm(r.parish) === p.parish); }
      patches.sort((a, b) => a.f - b.f || b.area - a.area);
      for (const p of patches) p.confirmed = confirmed;
      st = { last, B, R, N, patches, nights: got.length, baseN: base.length, clear: clearFrac(last), moon: last.moon, passes: J.map((j) => j.n.sat), scene: j0.f, at: Date.now() };
      // the ground: last night's lights (warm), drops (red), brightenings (cyan)
      ov.data.fill(0);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = j * W + i, o = ((H - 1 - j) * W + i) * 4, r = R[k];
        if (flag[k] === -1) { ov.data[o] = 255; ov.data[o + 1] = 40; ov.data[o + 2] = 40; ov.data[o + 3] = 230; }
        else if (flag[k] === 1) { ov.data[o] = 127; ov.data[o + 1] = 231; ov.data[o + 2] = 255; ov.data[o + 3] = 220; }
        else if (r > 0) { const a = Math.min(1, Math.sqrt(r / 38)); ov.data[o] = 255; ov.data[o + 1] = 190; ov.data[o + 2] = 90; ov.data[o + 3] = Math.round(a * 150); }
      }
      ov.upload();
      report('blackout', patches.filter((p) => p.f < 0).map((p) => ({ id: `bo:${st.last.date}:${p.parish}:${Math.round(p.lat * 100)}`, sev: p.planned || !p.confirmed ? 0 : 1, kind: $t('BLACKOUT'), title: `${p.planned ? $t('Planned cut visible from space') : $t('Dark area seen from space')} · ${p.area.toFixed(1)} km²`, where: $t`${p.parish || ''} · ${Math.round((p.now / Math.max(0.1, p.base)) * 100)} % of normal brightness · ${st.last.sat.replace('NOAA', 'NOAA-')} ${st.last.date}${p.planned ? $t(' · E-Redes: planned works') : ''}${p.confirmed ? $t(' · confirmed by both passes') : $t(' · 1 pass only')}`, lat: p.lat, lon: p.lon, t: Date.parse(st.last.date + 'T02:00:00Z') / 1000, layer: 'apagoes' })));
    } catch (e) { err = String(e.message || e); }
    busy = false; paintSide(); if (on) { ov.show(me, { k: 0.85, mode: 1 }); invalidate(); }
  }
  function paintSide(msg) {
    if (!panel) return;
    if (!st) { panel.aside.innerHTML = `<p class="muted">${esc(msg || err || $t('reading the VIIRS nights…'))}</p>`; return; }
    const dark = st.patches.filter((p) => p.f < 0), bright = st.patches.filter((p) => p.f > 0);
    const nextDnb = (window.__orbits?.passes || []).find((p) => p.s.kind === 'dnb' && p.a > Date.now() && p.ok);
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b class="${dark.some((p) => !p.planned) ? 'amb' : ''}">${dark.length}</b><span>dark areas</span></div><div><b>${bright.length}</b><span>flares</span></div><div><b>${Math.round(st.clear * 100)}%</b><span>clear sky on the pass</span></div></div>`
      + $t`<p class="orb-next">Last night: <b>${st.last.sat.replace('NOAA', 'NOAA-')} · ${st.last.date}</b> against the median of ${st.baseN} clear passes with similar moonlight (moon ${Math.round(st.moon * 100)} %)${st.passes.length > 1 ? $t`, confirmed with ${st.passes.map((x) => x.replace('NOAA', 'NOAA-')).join(' + ')}` : ''}.${nextDnb ? $t` Next night pass: ${nextDnb.name} at ${new Date(nextDnb.a).toLocaleTimeString('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' })}.` : ''}</p>`
      + (st.patches.length ? `<div class="dp-list">${st.patches.map((p, i) => `<button data-i="${i}" class="${sel === i ? 'sel' : ''}"><i style="background:${p.f < 0 ? '#ff3b3b' : '#7FE7FF'}"></i><span><b>${p.f < 0 ? (p.planned ? $t('Planned cut') : $t('Dark')) : $t('Flare')} · ${esc(p.parish || '')}</b><small>${p.area.toFixed(1)} km² · ${p.base.toFixed(1)} → ${p.now.toFixed(1)} nW/cm²/sr</small></span><em>${Math.round((p.now / Math.max(0.1, p.base)) * 100)}%</em></button>`).join('')}</div>`
        : $t('<p class="muted">No lit area went dark (and no flares) on the last clear-sky pass. The city has its usual brightness.</p>'))
      + $t`<div class="gn-legend"><i style="background:#ffbe5a"></i>lights last night <i style="background:#ff2828"></i>&lt; 35 % of normal <i style="background:#7FE7FF"></i>&gt; ×3</div>`;
    panel.foot.textContent = $t`NASA GIBS · VIIRS DNB (NOAA-20/21, 500 m) + clear-sky mask · ${st.nights} nights cached · E-Redes planned works · thin cloud can darken: confirm with the next pass`;
    panel.aside.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { sel = +b.dataset.i; const p = st.patches[sel]; Object.assign(panel.view, { cx: p.lon, cy: p.lat, k: 4 }); const [x, y] = geo.toLocal(p.lat, p.lon); marks?.flyTo?.(x, y, 4000, { orbit: true }); paintSide(); }));
  }
  function drawMap(ctx, proj, dpr) {
    if (!st) return;
    const [x0, y0] = proj(BB.n, BB.w), [x1, y1] = proj(BB.n - res, BB.w + res), sx = x1 - x0, sy = y1 - y0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, r = st.R[k]; if (r <= 0.3) continue;
      ctx.fillStyle = `rgba(255,190,90,${Math.min(0.9, Math.sqrt(r / 38))})`; ctx.fillRect(x0 + i * sx, y0 + j * sy, sx + 0.5, sy + 0.5);
    }
    st.patches.forEach((p, n) => { ctx.fillStyle = p.f < 0 ? 'rgba(255,40,40,.85)' : 'rgba(127,231,255,.85)'; for (const q of p.px) ctx.fillRect(x0 + (q % W) * sx, y0 + ((q / W) | 0) * sy, sx + 0.5, sy + 0.5); if (sel === n) { const [a, b] = proj(p.lat, p.lon); ctx.strokeStyle = '#eaf6fa'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.arc(a, b, 14 * dpr, 0, 7); ctx.stroke(); } });
  }
  // nightly: check at load and every 3 h (cheap after the first time: cached nights)
  setTimeout(() => { run(); setInterval(run, 3 * 3600e3); }, 20000);

  const handle = registerLayer({
    id: 'apagoes', label: $t('Blackouts (from space)'), group: 'intel',
    icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><path d="M4 20 20 4"/>',
    status: () => (st ? $t`${st.patches.filter((p) => p.f < 0).length} dark areas · ${st.last.date}` : busy ? 'a ler o VIIRS…' : err),
    about: 'Night-light blackouts from space: VIIRS Day/Night Band (NOAA-20/21, 500 m, nightly ~01:30–02:30, ~3 h latency, NASA GIBS) decoded to radiance, last night vs the median of ~30 clear nights per pixel, cloud-masked; lit areas below 35 % = blackout candidates (matched against E-Redes planned works), brightenings ×3 flagged. Lisbon, Almada, Oeiras, Amadora, Loures.',
    ask: [{ name: 'blackouts_space', label: ['Apagões vistos do espaço', 'Blackouts from space'], description: 'Areas around Lisbon that were dark (or unusually bright) on the last VIIRS night pass compared with their normal, with area, brightness vs normal, parish, whether a planned E-Redes cut explains it, and the satellite/date.',
      input_schema: { type: 'object', properties: {} }, run: async () => { if (!st) await run(); return st ? { night: st.last.date, satellite: st.last.sat, clear_sky_share: +st.clear.toFixed(2), baseline_nights: st.baseN, patches: st.patches.map((p) => ({ kind: p.f < 0 ? 'dark' : 'bright', parish: p.parish, area_km2: +p.area.toFixed(2), brightness_vs_normal: +(p.now / Math.max(0.1, p.base)).toFixed(2), planned_cut: !!p.planned, lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4) })), source: 'NASA GIBS VIIRS DNB + clear-sky; E-Redes open data' } : { error: err || 'sem dados' }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: $t('CORVO · BLACKOUTS'), title: $t('The city at night, seen from space'), cls: 'blk', view: { cx: -9.22, cy: 38.75, span: 0.5 }, onClose: () => handle.setOn(false), draw: drawMap }); if (st) { paintSide(); ov.show(me, { k: 0.85, mode: 1 }); } else run(); }
      else { panel?.close(); panel = null; ov.hide(me); }
      invalidate();
    },
  });
  return { get state() { return st; } };
}
