// CORVO · Globo: the world-scale feeds, one small function (the city's feeds stay in /api/corvo and the iLisboa backend).
//   ?k=air     notable aircraft worldwide: military (adsb.lol /v2/mil) + emergency squawks 7700/7600/7500, deduplicated.
//              [hex, callsign, type, reg, lat, lon, alt ft (-1 ground), gs kt, track°, squawk, why, description, seen_pos s]
//              CDN 15 s. Community ADS-B: only aircraft that transmit and are heard.
//   ?k=markets major indices (Yahoo Finance spark, 1 day at 15 min): price, % change on the previous close, open/closed by each
//              exchange's own regular session, a sparkline. CDN 60 s. Delayed up to ~15 min (source terms).
//   ?k=news    GDELT 2.0 event files of the last hour (4 × 15 min): events geolocated to a city or a region outside the US
//              (country and US-state centroids dropped: too coarse to place a story), one per article
//              (its most-mentioned event), clustered by place; headline read from the article's address (GDELT has no
//              titles). CDN 10 min.
//   ?k=jam|choke|hazards|fires|outages|conflict|cables|milpat|trace — world analysis feeds, api/_lib/world.js
//   ?k=site&id= Satellite watch: one strategic site's Sentinel-1/2 scenes + what we measure on them, api/_lib/sites.js
//   ?k=sats|launches — the orbital catalogue and the launch schedule, api/_lib/space.js
import zlib from 'node:zlib';
import { site } from './_lib/sites.js';   // satellite watch of strategic sites (shared/sites.js)
import * as W from './_lib/world.js';   // jam, choke, hazards, fires, outages, conflict, cables, milpat, trace (see that file)
import * as S from './_lib/space.js';   // sats (orbital catalogue), launches (schedule)

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; CORVO open-data console)' };
async function get(u, ms = 9000, as = 'json') {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`);
  return as === 'json' ? r.json() : as === 'text' ? r.text() : Buffer.from(await r.arrayBuffer());
}

async function air(res) {
  const srcs = [['mil', 'military'], ['sqk/7700', 'squawk 7700'], ['sqk/7600', 'squawk 7600'], ['sqk/7500', 'squawk 7500']];
  const got = await Promise.allSettled(srcs.map(([p]) => get(`https://api.adsb.lol/v2/${p}`, 8000)));
  if (!got.some((g) => g.status === 'fulfilled')) throw new Error('adsb.lol unreachable');
  const by = new Map(); let now = Date.now();
  got.forEach((g, i) => {
    if (g.status !== 'fulfilled') return;
    if (g.value.now) now = g.value.now;
    for (const a of g.value.ac || []) {
      if (a.lat == null || a.lon == null || (a.seen_pos ?? 0) > 120) continue;
      const prev = by.get(a.hex);
      const why = prev ? (i > 0 ? srcs[i][1] + ' · ' + prev[10] : prev[10]) : srcs[i][1];
      by.set(a.hex, [a.hex, (a.flight || '').trim(), a.t || '', a.r || '', +a.lat.toFixed(4), +a.lon.toFixed(4), a.alt_baro === 'ground' ? -1 : a.alt_baro ?? null,
        a.gs != null ? Math.round(a.gs) : null, a.track != null ? Math.round(a.track) : null, a.squawk || '', why, a.desc || '', Math.round(a.seen_pos ?? 0)]);
    }
  });
  res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=30');
  return { t: now / 1000, a: [...by.values()] };
}

// [symbol, name, short, place, lat, lon] (no place: shown in the list only)
const IDX = [
  ['^GSPC', 'S&P 500', 'S&P 500', 'New York', 40.707, -74.011], ['^IXIC', 'Nasdaq Composite', 'NASDAQ', 'New York', 40.757, -73.986],
  ['^GSPTSE', 'S&P/TSX', 'TSX', 'Toronto', 43.648, -79.381], ['^MXX', 'IPC Mexico', 'IPC', 'Mexico City', 19.433, -99.133],
  ['^BVSP', 'Ibovespa', 'IBOVESPA', 'São Paulo', -23.547, -46.634], ['^FTSE', 'FTSE 100', 'FTSE 100', 'London', 51.515, -0.098],
  ['^GDAXI', 'DAX', 'DAX', 'Frankfurt', 50.111, 8.682], ['^FCHI', 'CAC 40', 'CAC 40', 'Paris', 48.869, 2.341],
  ['PSI20.LS', 'PSI', 'PSI', 'Lisbon', 38.711, -9.137], ['^IBEX', 'IBEX 35', 'IBEX', 'Madrid', 40.418, -3.704],
  ['FTSEMIB.MI', 'FTSE MIB', 'MIB', 'Milan', 45.464, 9.19], ['^SSMI', 'SMI', 'SMI', 'Zurich', 47.377, 8.54],
  ['^TA125.TA', 'TA-125', 'TA-125', 'Tel Aviv', 32.08, 34.78], ['^BSESN', 'BSE Sensex', 'SENSEX', 'Mumbai', 18.93, 72.833],
  ['000001.SS', 'SSE Composite', 'SSE', 'Shanghai', 31.23, 121.474], ['^HSI', 'Hang Seng', 'HANG SENG', 'Hong Kong', 22.283, 114.158],
  ['^N225', 'Nikkei 225', 'NIKKEI', 'Tokyo', 35.682, 139.774], ['^KS11', 'KOSPI', 'KOSPI', 'Seoul', 37.567, 126.978],
  ['^STI', 'Straits Times', 'STI', 'Singapore', 1.283, 103.851], ['^AXJO', 'S&P/ASX 200', 'ASX 200', 'Sydney', -33.865, 151.209],
  ['BZ=F', 'Brent (barrel)', 'BRENT'], ['GC=F', 'Gold (oz)', 'GOLD'], ['EURUSD=X', 'EUR/USD', 'EUR/USD'], ['BTC-USD', 'Bitcoin (USD)', 'BTC'],
];
async function markets(res) {
  const chunks = [IDX.slice(0, 12), IDX.slice(12)];
  const got = await Promise.allSettled(chunks.map((c) => get(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${c.map((x) => encodeURIComponent(x[0])).join(',')}&range=1d&interval=15m`, 9000)));
  const by = new Map();
  for (const g of got) if (g.status === 'fulfilled') for (const r of g.value?.spark?.result || []) by.set(r.symbol, r.response?.[0]);
  if (!by.size) throw new Error(got.find((g) => g.status === 'rejected')?.reason?.message || 'yahoo: no data');
  const now = Date.now() / 1000, q = [];
  for (const [s, name, short, place, lat, lon] of IDX) {
    const r = by.get(s), m = r?.meta; if (!m || m.regularMarketPrice == null) continue;
    const prev = m.previousClose ?? m.chartPreviousClose, p = m.regularMarketPrice;
    const reg = m.currentTradingPeriod?.regular, open = !!reg && now >= reg.start && now <= reg.end && now - (m.regularMarketTime || 0) < 3600;
    const closes = (r.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
    const step = Math.max(1, Math.ceil(closes.length / 48));
    q.push({ s, name, short, place: place || null, lat: lat ?? null, lon: lon ?? null, p: +p.toFixed(4), prev: prev != null ? +prev.toFixed(4) : null,
      c: m.regularMarketChangePercent ?? (prev ? ((p - prev) / prev) * 100 : 0), t: m.regularMarketTime || null, open, cur: m.currency || '',
      spark: closes.filter((_, i) => i % step === 0 || i === closes.length - 1).map((v) => +v.toFixed(4)) });
  }
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  return { t: now, q };
}

// ─── GDELT ───
function unzip1(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip');
  const method = buf.readUInt16LE(8), csize = buf.readUInt32LE(18), n = buf.readUInt16LE(26), x = buf.readUInt16LE(28), start = 30 + n + x;
  const data = buf.subarray(start, csize ? start + csize : buf.length);
  return method === 0 ? data : zlib.inflateRawSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
}
// a headline from an article's address: the path segment that reads most like a sentence
function slugTitle(u) {
  try {
    const U = new URL(u); let best = [];
    for (const seg of U.pathname.split('/')) {
      const s = decodeURIComponent(seg).replace(/\.(s?html?|php|aspx?|cms|ece|amp)$/i, '');
      const w = s.split(/[-_+.]+/).filter((t) => t && !/^\d+$/.test(t) && !/^[0-9a-f]{7,}$/i.test(t) && !(/\d/.test(t) && /^[0-9a-f]+$/i.test(t)) && !/^(amp|index|story|news|article|id\d*)$/i.test(t) && t.length < 28);
      if (w.length > best.length) best = w;
    }
    if (best.length < 3 || best.filter((t) => /^[a-zà-ÿ]{3,}$/i.test(t)).length < 3) return '';   // (ids and hashes are no headline)
    const t = best.join(' ').slice(0, 140);
    return t[0].toUpperCase() + t.slice(1);
  } catch { return ''; }
}
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
async function news(res) {
  const last = await get('https://data.gdeltproject.org/gdeltv2/lastupdate.txt', 8000, 'text');
  const m = last.match(/(\d{14})\.export\.CSV\.zip/); if (!m) throw new Error('gdelt: no lastupdate');
  const s = m[1], t0 = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
  const files = [0, 1, 2, 3].map((k) => stamp(new Date(t0 - k * 900000)));
  const got = await Promise.allSettled(files.map((f) => get(`https://data.gdeltproject.org/gdeltv2/${f}.export.CSV.zip`, 9000, 'buf')));
  const byUrl = new Map(); let events = 0;
  for (const g of got) {
    if (g.status !== 'fulfilled') continue;
    let txt; try { txt = unzip1(g.value).toString('utf8'); } catch { continue; }
    for (const line of txt.split('\n')) {
      const c = line.split('\t'); if (c.length < 61) continue;
      const gt = +c[51], lat = +c[56], lon = +c[57], url = c[60].trim();
      if (gt < 3 || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0) || !/^https?:\/\//.test(url)) continue;
      events++;
      const ev = { root: c[28], quad: +c[29], gold: +c[30], men: +c[31], src: +c[32], tone: +c[34], place: c[52], cc: c[53], fid: c[58], lat, lon, url };
      const prev = byUrl.get(url);
      if (!prev || ev.men > prev.men) byUrl.set(url, ev);
    }
  }
  if (!byUrl.size) throw new Error('gdelt: no events');
  const cl = new Map();
  for (const e of byUrl.values()) {
    const k = e.fid || `${Math.round(e.lat * 4)}:${Math.round(e.lon * 4)}`;
    let c = cl.get(k);
    if (!c) cl.set(k, (c = { place: e.place.split(',')[0], full: e.place, cc: e.cc, lat: e.lat, lon: e.lon, n: 0, mentions: 0, tone: 0, conf: 0, roots: {}, items: [] }));
    c.n++; c.mentions += e.men; c.tone += e.tone; if (e.quad === 4) c.conf++;
    c.roots[e.root] = (c.roots[e.root] || 0) + e.men;
    c.items.push(e);
  }
  const out = [...cl.values()].map((c) => {
    const root = Object.entries(c.roots).sort((a, b) => b[1] - a[1])[0][0];
    const items = c.items.sort((a, b) => b.men - a.men);
    const seenT = new Set(), heads = [];
    for (const e of items) {
      const title = slugTitle(e.url), key = title.toLowerCase().slice(0, 40);
      if (title && seenT.has(key)) continue; seenT.add(key);
      heads.push({ title, url: e.url, host: new URL(e.url).hostname.replace(/^www\./, ''), root: e.root });
      if (heads.length >= 5) break;
    }
    return { place: c.place, full: c.full, cc: c.cc, lat: +c.lat.toFixed(3), lon: +c.lon.toFixed(3), n: c.n, mentions: c.mentions, tone: +(c.tone / c.n).toFixed(2), root,
      conflict: c.conf / c.n >= 0.5 && ['18', '19', '20'].includes(root), score: +(c.n + c.mentions / 25).toFixed(1), items: heads };
  }).filter((c) => c.n >= 2 || c.mentions >= 10).sort((a, b) => b.score - a.score).slice(0, 160);
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=900');
  return { t: t0 / 1000, files: got.filter((g) => g.status === 'fulfilled').length, events, articles: byUrl.size, c: out };
}

export default async function handler(req, res) {
  try {
    const k = req.query?.k;
    const K = { air, markets, news, jam: W.jam, choke: W.choke, hazards: W.hazards, fires: W.fires, outages: W.outages, conflict: W.conflict, cables: W.cables, milpat: W.milpat, sats: S.sats, launches: S.launches };
    const out = k === 'trace' ? await W.trace(req, res) : k === 'site' ? await site(req, res) : K[k] ? await K[k](res) : (() => { throw new Error('unknown k'); })();
    res.setHeader('Content-Type', 'application/json'); res.status(200).send(JSON.stringify(out));
  } catch (e) {
    res.setHeader('Cache-Control', 'public, s-maxage=10');
    res.status(502).json({ error: String(e.message || e) });
  }
}
