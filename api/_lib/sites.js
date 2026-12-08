// CORVO · Satellite watch: what free satellites see at the strategic sites of shared/sites.js (behind /api/globe?k=site).
// Everything here is read from open, keyless Copernicus data served by Microsoft Planetary Computer (STAC catalogue +
// its TiTiler data API, which crops and renders the cloud-optimised GeoTIFFs for us), and measured on the server:
//
//   picture   Sentinel-2 L2A true colour (10 m), every recent scene with < 30% cloud over the tile; Sentinel-1 radar (10 m,
//             sees through cloud and at night); Sentinel-2 short-wave infrared (B12/B11/B8A, 20 m: hot things glow).
//   change    the newest locally clear Sentinel-2 scene against the clearest one about a year before (± 45 days, so the
//             season matches): per-pixel colour change after each picture is normalised to its own median brightness;
//             clouds, shadows and water masked (SCL); isolated pixels dropped. A share of the clear area + a mask to draw.
//   ships     Sentinel-1 VV backscatter: water = darker than the scene's own land/water split (Otsu on dB); a vessel = a
//             compact bright blob on water ≥ 3 dB above the water's 99th percentile (and ≥ −4 dB). Spots that are bright in
//             half the scenes (platforms, buoys, piers, wind turbines) are fixed structures and not counted. Ships moored
//             against a quay merge with it: this counts ships at anchor and under way.
//   flare     Sentinel-2 Thermal Anomaly Index (Liu et al.): TAI = (ρB12 − ρB11) / ρB8A ≥ 0.45 with ρB12 ≥ 0.15, on clear
//             pixels: gas flares, furnaces, fires. Hot pixels per clear scene = activity, not volume.
//   water     open-water area from Sentinel-1 (Otsu split), one orbit track so geometry is constant: a reservoir-level proxy.
//             Strong wind roughens water and can hide some of it.
// What 10 m cannot do, said plainly: oil-tank fill levels (floating-roof shadows need < 1 m imagery), aircraft types,
// vehicles. Those numbers are never estimated here.
import { SITES, siteBox } from '../../shared/sites.js';

const PC = 'https://planetarycomputer.microsoft.com/api';
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; CORVO open-data console)' };
const mem = (globalThis.__cvs ??= { route: null, site: new Map() });
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

async function http(u, ms, as = 'json', body) {
  const r = await fetch(u, { headers: body ? { ...UA, 'content-type': 'application/json' } : UA, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) { const t = await r.text().catch(() => ''); const e = new Error(`${new URL(u).host} ${r.status} ${t.slice(0, 120)}`); e.status = r.status; throw e; }
  return as === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
}
async function search(collection, box, from, to, extra = {}, limit = 100) {
  const j = await http(`${PC}/stac/v1/search`, 15000, 'json', { collections: [collection], bbox: box, datetime: `${iso(from)}/${iso(to)}`, limit, sortby: [{ field: 'datetime', direction: 'desc' }], ...extra });
  return j.features || [];
}
// one scene per day (a site on a tile edge has two items per pass): the clearest
function perDay(items) {
  const by = new Map();
  for (const f of items) { const d = f.properties.datetime.slice(0, 10), c = f.properties['eo:cloud_cover'] ?? 0, p = by.get(d); if (!p || c < (p.properties['eo:cloud_cover'] ?? 0)) by.set(d, f); }
  return [...by.values()].sort((a, b) => (a.properties.datetime < b.properties.datetime ? 1 : -1));
}

// ─── the data API: crop a box out of an item, as PNG (to look at) or NumPy (to measure) ───
// TiTiler names the route /crop (older) or /bbox (newer): found once per instance.
function cropUrl(route, box, w, h, fmt, q) { return `${PC}/data/v1/item/${route}/${box.join(',')}/${w}x${h}.${fmt}?${q}`; }
async function route(box, item, coll) {
  if (mem.route) return mem.route;
  for (const r of ['crop', 'bbox']) {
    try { await http(cropUrl(r, box, 8, 8, 'npy', `collection=${coll}&item=${item}&assets=${coll.startsWith('sentinel-2') ? 'SCL' : 'vv'}`), 20000, 'buf'); return (mem.route = r); }
    catch (e) { if (e.status !== 404 && e.status !== 405) throw e; }
  }
  throw new Error('planetary computer data API: no crop route');
}
// .npy → { dtype, shape: [bands, h, w], data } (TiTiler appends the validity mask as a last band, 0 = no data)
function npy(buf) {
  if (buf.readUInt32BE(0) !== 0x934e554d) throw new Error('not npy');
  const major = buf[6], hl = major === 1 ? buf.readUInt16LE(8) : buf.readUInt32LE(8), off = major === 1 ? 10 : 12;
  const head = buf.subarray(off, off + hl).toString('latin1');
  const descr = head.match(/'descr':\s*'([^']+)'/)[1], shape = head.match(/'shape':\s*\(([^)]*)\)/)[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const raw = buf.subarray(off + hl), ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const T = { '<f4': Float32Array, '<f8': Float64Array, '|u1': Uint8Array, '<u2': Uint16Array, '<i2': Int16Array, '<u4': Uint32Array, '<i4': Int32Array }[descr];
  if (!T) throw new Error('npy dtype ' + descr);
  const s = shape.length === 2 ? [1, ...shape] : shape;
  return { shape: s, data: new T(ab) };
}
async function chip(r, box, w, h, coll, item, assets, extra = '') {
  const a = npy(await http(cropUrl(r, box, w, h, 'npy', `collection=${coll}&item=${item}&${assets.map((x) => 'assets=' + x).join('&')}${extra}`), 30000, 'buf'));
  const [nb, H, W] = a.shape, n = H * W, band = (i) => a.data.subarray(i * n, (i + 1) * n);
  const want = assets.length + (extra.includes('asset_bidx=visual|1,2,3') ? 2 : 0);
  const mask = nb > want ? band(nb - 1) : null;
  return { W, H, n, band, ok: (i) => (mask ? mask[i] > 0 : true) };
}
async function pool(items, n, f, until) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length && Date.now() < until) { const k = i++; try { out[k] = await f(items[k], k); } catch (e) { out[k] = e; } } }));
  return out;
}
// chip size: about `m` metres a pixel, at most `cap` pixels a side
function dims(s, m, cap) { const px = Math.min(cap, Math.round((2 * s.r * 1000) / m)); return [px, px]; }
const pxKm2 = (s, W) => ((2 * s.r) / W) ** 2;

// Otsu split of a dB histogram (−35…+5 dB): land/water threshold, clamped to where water really sits
function otsu(db, ok, n) {
  const B = 160, hist = new Float64Array(B); let tot = 0;
  for (let i = 0; i < n; i++) if (ok(i) && isFinite(db[i])) { const b = Math.min(B - 1, Math.max(0, Math.floor((db[i] + 35) * 4))); hist[b]++; tot++; }
  if (tot < 100) return -16;
  let sum = 0; for (let b = 0; b < B; b++) sum += b * hist[b];
  let wB = 0, sB = 0, best = 0, th = 76;
  for (let b = 0; b < B; b++) { wB += hist[b]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += b * hist[b]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = b; } }
  return Math.min(-12, Math.max(-22, th / 4 - 35));
}
function dbOf(c, i0 = 0) {
  const v = c.band(i0), db = new Float32Array(c.n);
  for (let i = 0; i < c.n; i++) db[i] = c.ok(i) && v[i] > 0 && isFinite(v[i]) ? 10 * Math.log10(v[i]) : NaN;
  return db;
}
// 8-connected blobs of a boolean grid → [{ n, i (peak index) }]
function blobs(on, W, H, val) {
  const seen = new Uint8Array(W * H), out = [], st = [];
  for (let s = 0; s < W * H; s++) {
    if (!on[s] || seen[s]) continue;
    let n = 0, pk = s; st.push(s); seen[s] = 1;
    while (st.length) {
      const p = st.pop(); n++; if (val[p] > val[pk]) pk = p;
      const x = p % W, y = (p / W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = Y * W + X; if (on[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    out.push({ n, i: pk });
  }
  return out;
}
const pxLatLon = (box, W, H, i) => { const x = i % W, y = (i / W) | 0; return [+(box[3] - ((y + 0.5) / H) * (box[3] - box[1])).toFixed(5), +(box[0] + ((x + 0.5) / W) * (box[2] - box[0])).toFixed(5)]; };

// ─── radar: ships + water ───
async function radar(s, box, r, items, until) {
  const coll = items[0]._coll, [W, H] = dims(s, 15, 640);
  const out = { coll, W, H, scenes: [] };
  const want = s.reads.includes('ships') || s.reads.includes('water');
  if (!want) return out;
  // ships: the newest 8 scenes; water: up to 10 of the commonest track, spread over the window
  const orbitN = {}; for (const f of items) { const o = f.properties['sat:relative_orbit']; orbitN[o] = (orbitN[o] || 0) + 1; }
  const track = +Object.entries(orbitN).sort((a, b) => b[1] - a[1])[0][0];
  const pick = new Set(items.slice(0, 8));
  if (s.reads.includes('water')) { const tr = items.filter((f) => f.properties['sat:relative_orbit'] === track), k = Math.max(1, Math.ceil(tr.length / 10)); tr.forEach((f, i) => i % k === 0 && pick.add(f)); }
  const list = [...pick].sort((a, b) => (a.properties.datetime < b.properties.datetime ? 1 : -1));
  const got = await pool(list, 4, (f) => chip(r, box, W, H, coll, f.id, ['vv']), until);
  const ok = [];
  list.forEach((f, k) => { const c = got[k]; if (c && !(c instanceof Error)) { const db = dbOf(c); let v = 0; for (let i = 0; i < c.n; i++) if (!isNaN(db[i])) v++; if (v > 0.6 * c.n) ok.push({ f, c, db, valid: v }); } });
  if (!ok.length) { out.error = got.find((g) => g instanceof Error)?.message || 'no radar coverage'; return out; }
  const n = W * H, km2 = pxKm2(s, W);
  for (const o of ok) o.th = otsu(o.db, (i) => !isNaN(o.db[i]), n);
  // water that stays water: dark in most scenes (ships move, so they don't spoil it); fixed bright spots: bright in half
  const wet = new Uint8Array(n), fixed = new Uint8Array(n), seen = new Uint8Array(n);
  for (const o of ok) for (let i = 0; i < n; i++) { const d = o.db[i]; if (isNaN(d)) continue; seen[i]++; if (d < o.th) wet[i]++; if (d > -4) fixed[i]++; }
  const water = new Uint8Array(n), fx = new Uint8Array(n);
  for (let i = 0; i < n; i++) { if (seen[i] && wet[i] >= 0.5 * seen[i]) water[i] = 1; if (seen[i] >= 3 && fixed[i] >= 0.5 * seen[i]) fx[i] = 1; }
  // a ship's own pixels are bright, so "water" around them: a pixel counts as on water if most of its 5×5 neighbourhood is
  const near = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let w = 0, t = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; t++; w += water[Y * W + X]; }
    near[y * W + x] = w >= 0.6 * t ? 1 : 0;
  }
  let waterPx = 0; for (let i = 0; i < n; i++) waterPx += water[i];
  out.waterKm2 = +(waterPx * km2).toFixed(2); out.fixed = blobs(fx, W, H, new Float32Array(n)).length;
  for (const o of ok) {
    const f = o.f, sc = { id: f.id, t: Date.parse(f.properties.datetime) / 1000, track: f.properties['sat:relative_orbit'], dir: f.properties['sat:orbit_state'] || '' };
    if (s.reads.includes('water') && f.properties['sat:relative_orbit'] === track) {
      let w = 0, v = 0; for (let i = 0; i < n; i++) { const d = o.db[i]; if (isNaN(d)) continue; v++; if (d < o.th) w++; }
      sc.waterKm2 = +((w / v) * n * km2).toFixed(2); sc.cover = +(v / n).toFixed(2);
    }
    if (s.reads.includes('ships') && waterPx > 50) {
      const vals = []; for (let i = 0; i < n; i++) if (water[i] && !isNaN(o.db[i])) vals.push(o.db[i]);
      vals.sort((a, b) => a - b); const p99 = vals[Math.floor(vals.length * 0.99)] ?? -15, T = Math.max(-4, p99 + 3);
      const on = new Uint8Array(n); for (let i = 0; i < n; i++) if (near[i] && !fx[i] && o.db[i] >= T) on[i] = 1;
      const b = blobs(on, W, H, o.db).filter((x) => x.n <= 400);
      sc.ships = b.length; sc.T = +T.toFixed(1);
      if (!out.pts) out.pts = { id: f.id, t: sc.t, p: b.slice(0, 400).map((x) => [...pxLatLon(box, W, H, x.i), x.n]) };
    }
    out.scenes.push(sc);
  }
  return out;
}

// ─── optical: change over a year + hot pixels ───
const CLEAR = new Set([2, 4, 5, 7]);   // SCL: dark area, vegetation, bare, unclassified (water 6 is masked for change)
const offset = (f) => (parseFloat(f.properties['s2:processing_baseline'] || '0') >= 4 ? 1000 : 0);
async function change(s, box, r, items, until) {
  const [W, H] = dims(s, 10, 560), n = W * H;
  const look = async (f) => {
    const c = await chip(r, box, W, H, 'sentinel-2-l2a', f.id, ['visual', 'SCL'], '&asset_bidx=visual|1,2,3');
    const scl = c.band(3), r0 = c.band(0), g0 = c.band(1); let clear = 0, valid = 0;
    c.rgb = [r0, g0, c.band(2)];
    for (let i = 0; i < n; i++) { if (!c.ok(i) || (!r0[i] && !g0[i])) continue; valid++; if (CLEAR.has(scl[i])) clear++; }
    return { f, c, clear: valid ? clear / n : 0, valid: valid / n };
  };
  const firstClear = async (list) => { for (const f of list.slice(0, 4)) { if (Date.now() > until) break; const L = await look(f).catch(() => null); if (L && L.valid > 0.9 && L.clear > 0.6) return L; } return null; };
  const now = await firstClear(items.filter((f) => (f.properties['eo:cloud_cover'] ?? 100) < 20));
  if (!now) return { error: 'no clear scene in the last months' };
  const t0 = Date.parse(now.f.properties.datetime), yr = items.filter((f) => Math.abs(Date.parse(f.properties.datetime) - (t0 - 365 * DAY)) < 45 * DAY)
    .sort((a, b) => (a.properties['eo:cloud_cover'] ?? 100) - (b.properties['eo:cloud_cover'] ?? 100));
  const then = await firstClear(yr);
  if (!then) return { now: meta(now), error: 'no clear scene a year before' };
  const A = now.c, B = then.c, sa = A.band(3), sb = B.band(3);
  const both = new Uint8Array(n), med = (c, k) => { const h = new Uint32Array(256); let m = 0; for (let i = 0; i < n; i++) if (both[i]) { h[c.rgb[k][i]]++; m++; } let a = 0; for (let v = 0; v < 256; v++) { a += h[v]; if (a >= m / 2) return Math.max(8, v); } return 128; };
  let nb = 0; for (let i = 0; i < n; i++) if (A.ok(i) && B.ok(i) && CLEAR.has(sa[i]) && CLEAR.has(sb[i])) { both[i] = 1; nb++; }
  if (nb < 0.3 * n) return { now: meta(now), then: meta(then), error: 'too little ground clear in both' };
  const ga = [0, 1, 2].map((k) => med(A, k)), gb = [0, 1, 2].map((k) => med(B, k));
  const ch = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!both[i]) continue;
    let d = 0, raw = 0;
    for (let k = 0; k < 3; k++) { const x = A.rgb[k][i], z = B.rgb[k][i], a = x / ga[k], b = z / gb[k]; d += (a - b) ** 2; raw += (x - z) ** 2; }
    if (Math.sqrt(d / 3) > 0.45 && Math.sqrt(raw / 3) > 28) ch[i] = 1;
  }
  // drop speckle: a changed pixel needs ≥ 3 changed neighbours
  const keep = new Uint8Array(n); let nc = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!ch[i]) continue; let k = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && ch[i + dy * W + dx]) k++; if (k >= 3) { keep[i] = 1; nc++; } }
  // mask for the card: ≤ 140 px a side, one bit per cell (any change inside)
  const M = Math.min(140, W), sc = W / M, bits = new Uint8Array(Math.ceil((M * M) / 8));
  for (let i = 0; i < n; i++) if (keep[i]) { const x = Math.min(M - 1, Math.floor((i % W) / sc)), y = Math.min(M - 1, Math.floor(((i / W) | 0) / sc)), j = y * M + x; bits[j >> 3] |= 1 << (j & 7); }
  return { now: meta(now), then: meta(then), pct: +((nc / nb) * 100).toFixed(2), km2: +(nc * pxKm2(s, W)).toFixed(2), clear: +(nb / n).toFixed(2), M, mask: Buffer.from(bits).toString('base64') };
}
const meta = (L) => ({ id: L.f.id, t: Date.parse(L.f.properties.datetime) / 1000, clear: +L.clear.toFixed(2) });

async function flare(s, box, r, items, until) {
  const [W, H] = dims(s, 20, 400), n = W * H;
  const list = items.filter((f) => (f.properties['eo:cloud_cover'] ?? 100) < 40).slice(0, 8);
  const got = await pool(list, 4, (f) => chip(r, box, W, H, 'sentinel-2-l2a', f.id, ['B12', 'B11', 'B8A', 'SCL']), until);
  const series = []; let pts = null;
  list.forEach((f, k) => {
    const c = got[k]; if (!c || c instanceof Error) return;
    const off = offset(f), b12 = c.band(0), b11 = c.band(1), b8a = c.band(2), scl = c.band(3);
    let clear = 0, hot = 0; const on = new Uint8Array(n), tai = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!c.ok(i) || !b12[i]) continue;
      const cl = scl[i] !== 3 && scl[i] !== 8 && scl[i] !== 9 && scl[i] !== 10 && scl[i] !== 0; if (cl) clear++;
      const p12 = (b12[i] - off) / 1e4, p11 = (b11[i] - off) / 1e4, p8 = Math.max(0.01, (b8a[i] - off) / 1e4);
      tai[i] = (p12 - p11) / p8;
      if (tai[i] >= 0.45 && p12 >= 0.15) { on[i] = 1; hot++; }   // (a flare can make SCL call itself cloud: counted anyway)
    }
    if (clear < 0.5 * n) return;
    const b = blobs(on, W, H, tai);
    series.push({ id: f.id, t: Date.parse(f.properties.datetime) / 1000, hot, sources: b.length, clear: +(clear / n).toFixed(2) });
    if (!pts) pts = { id: f.id, p: b.slice(0, 200).map((x) => [...pxLatLon(box, W, H, x.i), x.n]) };
  });
  return { series, pts, W, H };
}

// ─── one site ───
export async function site(req, res) {
  const s = SITES.find((x) => x.id === req.query?.id);
  if (!s) throw new Error('unknown site');
  const hit = mem.site.get(s.id); if (hit && Date.now() - hit.at < 3 * 3600e3) { res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400'); return hit.v; }
  const until = Date.now() + 42000, box = siteBox(s), now = Date.now();
  const [s2, s1rtc] = await Promise.all([
    search('sentinel-2-l2a', box, now - 430 * DAY, now, { query: { 'eo:cloud_cover': { lt: 60 } } }, 200).then(perDay),
    search('sentinel-1-rtc', box, now - 120 * DAY, now, {}, 60).catch(() => []),
  ]);
  // radar: terrain-corrected RTC when it is current, else the raw GRD (the same physics; we only use relative levels)
  let s1 = perDay(s1rtc), coll = 'sentinel-1-rtc';
  if (!s1.length || now - Date.parse(s1[0].properties.datetime) > 30 * DAY) {
    const g = perDay(await search('sentinel-1-grd', box, now - 120 * DAY, now, {}, 60).catch(() => []));
    if (g.length && (!s1.length || g[0].properties.datetime > s1[0].properties.datetime)) { s1 = g; coll = 'sentinel-1-grd'; }
  }
  for (const f of s1) f._coll = coll;
  const any = s2[0] || s1[0]; if (!any) throw new Error('no Sentinel scenes over this site');
  const r = await route(box, any.id, s2[0] ? 'sentinel-2-l2a' : coll);
  const [ch, fl, rd] = await Promise.all([
    s2.length ? change(s, box, r, s2, until).catch((e) => ({ error: e.message })) : { error: 'no Sentinel-2' },
    s.reads.includes('flare') && s2.length ? flare(s, box, r, s2, until).catch((e) => ({ error: e.message })) : null,
    s1.length && (s.reads.includes('ships') || s.reads.includes('water')) ? radar(s, box, r, s1, until).catch((e) => ({ error: e.message })) : null,
  ]);
  // what the card shows: picture URLs straight from the data API (the browser fetches them; nothing is stored here)
  const [w, h] = dims(s, 10, 720), [w1, h1] = dims(s, 10, 720);
  const v = {
    id: s.id, t: now / 1000, box, src: 'Copernicus Sentinel-1/2 (ESA) via Microsoft Planetary Computer',
    img: {
      s2: cropUrl(r, box, w, h, 'png', 'collection=sentinel-2-l2a&item={item}&assets=visual&asset_bidx=visual|1,2,3&nodata=0'),
      swir: cropUrl(r, box, w, h, 'png', 'collection=sentinel-2-l2a&item={item}&assets=B12&assets=B11&assets=B8A&rescale=1000,5500&nodata=0'),
      s1: cropUrl(r, box, w1, h1, 'png', `collection=${coll}&item={item}&assets=vv&${coll === 'sentinel-1-rtc' ? 'rescale=0,0.35' : 'rescale=0,450'}`),
    },
    s2: s2.filter((f) => (f.properties['eo:cloud_cover'] ?? 100) < 30).slice(0, 24).map((f) => ({ id: f.id, t: Date.parse(f.properties.datetime) / 1000, cloud: Math.round(f.properties['eo:cloud_cover'] ?? 0) })),
    s1: s1.slice(0, 16).map((f) => ({ id: f.id, t: Date.parse(f.properties.datetime) / 1000, dir: f.properties['sat:orbit_state'] || '', track: f.properties['sat:relative_orbit'] ?? null })),
    s1coll: coll, change: ch, flare: fl, radar: rd, ms: Date.now() - now,
  };
  mem.site.set(s.id, { at: Date.now(), v });
  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  return v;
}
