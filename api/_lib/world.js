// CORVO · Globo: the world-analysis feeds behind /api/globe (one function; this file only holds the kinds).
// Every kind fetches open, keyless sources, reduces them on the server (so a phone downloads kilobytes, not the 20 MB a
// raw feed weighs) and says where each number comes from. Nothing here identifies a private person.
//
//   jam       GNSS interference, live: ADS-B position-integrity of every aircraft heard by adsb.lol over the watched regions
//             (Europe, Middle East, Black Sea/Caucasus, East Asia). An aircraft that broadcasts ADS-B v1/v2 and reports
//             NACp < 8 (NIC < 7 when no NACp), or that is placed by MLAT though its own GPS position was valid minutes before
//             (readsb gpsOkBefore), is "degraded". Per 1° cell: aircraft and degraded. The share is the signal (GPSJam's method,
//             computed live instead of daily).
//   choke     Maritime chokepoints: IMF PortWatch daily transit counts (satellite AIS, all 28 chokepoints, published weekly,
//             about a week behind). Last 7 days vs the 8–91 days before (z of weekly means) and vs the same week a year ago.
//   hazards   USGS M4.5+ (7 days) + GDACS current alerts (cyclones, floods, volcanoes, droughts, wildfires; orange/red and
//             recent green) + NOAA planetary Kp (geomagnetic storms degrade GNSS and HF).
//   fires     NASA FIRMS VIIRS active fires, last 24 h (NOAA-20 + NOAA-21), binned to 0.25° with count and radiative power.
//   outages   IODA (Georgia Tech) Internet outage events of the last 24 h: country-level signals and the networks (ASNs) inside.
//   conflict  GDELT 2.0: material-conflict events (CAMEO 18–20) and protests (14), last 24 h vs the 7 days before, per country
//             and per 2° cell, as a ratio and a Poisson z. Sampled (1 file in 4 for 24 h, 1 in 8 for the baseline).
//   cables    Submarine cables (TeleGeography Submarine Cable Map, CC BY-SA 4.0), simplified.
//   milpat    Military ISR / tanker / AEW / patrol / UAV aircraft heard now, with their last 2 h track (adsb.lol traces) and
//             whether they fly an orbit (loiter: ≥ 540° of turning inside ≤ 160 km for ≥ 40 min).
//   trace     ?hex= one aircraft's last 6 h track (adsb.lol trace).
import zlib from 'node:zlib';

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; CORVO open-data console)' };
export async function get(u, ms = 9000, as = 'json') {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`);
  return as === 'json' ? r.json() : as === 'text' ? r.text() : Buffer.from(await r.arrayBuffer());
}
const mem = (globalThis.__cvw ??= {});
async function pool(items, n, f) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await f(items[k], k); } catch (e) { out[k] = e; } } }));
  return out;
}
const r1 = (v, d = 2) => +v.toFixed(d);
const D2R = Math.PI / 180;
function km(a, b, c, d) { const x = (d - b) * D2R * Math.cos(((a + c) / 2) * D2R), y = (c - a) * D2R; return Math.hypot(x, y) * 6371; }

// ─── GNSS interference ───
// circle centres (250 nm ≈ 463 km radius each, ~650 km apart): where jamming/spoofing is reported and ADS-B coverage is dense
const JAM_C = (() => {
  const c = [];
  const band = (lat, lo0, lo1, step) => { for (let lo = lo0; lo <= lo1 + 1e-6; lo += step) c.push([lat, r1(lo, 1)]); };
  band(36, -8, 44, 7); band(41.5, -8, 48, 7); band(47, -4, 46, 7.5); band(52.5, -6, 42, 8); band(58, 4, 34, 8.5); band(63, 8, 30, 11);
  band(31, 26, 58, 7); band(25.5, 34, 58, 8);   // Levant, Iraq, Iran, Gulf, Red Sea
  band(16, 38, 50, 12);                          // Bab-el-Mandeb, Yemen
  band(56.5, 38, 54, 8); band(61, 40, 56, 8);   // western Russia (GPSJam shows wide interference there)
  c.push([33, 66], [31, 73], [28, 77], [24, 70]); // Afghanistan/Pakistan/India border
  c.push([37.5, 127], [35, 132], [25, 121], [21, 96], [40, 140]);   // Korea, Japan, Taiwan, Myanmar
  return c;
})();
export async function jam(res) {
  // two community networks with the same readsb API, each paced under its public limit (adsb.fi 1/s; adsb.lol refuses
  // ~40% at 1/s, fine at 1 per 2 s); circles split by capacity, a refused circle moves to the other network. Different
  // feeders, so the union also widens coverage. (airplanes.live refuses server requests: 403.)
  const NET = [['adsb.fi', (la, lo) => `https://opendata.adsb.fi/api/v2/lat/${la}/lon/${lo}/dist/250`, 1050], ['adsb.lol', (la, lo) => `https://api.adsb.lol/v2/point/${la}/${lo}/250`, 2000]];
  const q = NET.map(() => []), got = [], stat = NET.map(([n]) => ({ n, ok: 0, fail: 0 }));
  JAM_C.forEach((c, i) => q[i % 3 === 2 ? 1 : 0].push([c, 0]));
  const t0 = Date.now();
  await Promise.all(NET.map(async ([, url, gap], w) => {
    while (Date.now() - t0 < 50000) {
      const src = q[w].length ? q[w] : q.find((x) => x.length); if (!src) break;   // (idle: take the other network's work)
      const [c, tries] = src.shift(), t = Date.now();
      try { got.push(await get(url(c[0], c[1]), 7000)); stat[w].ok++; }
      catch { stat[w].fail++; if (tries < 2) q[(w + 1) % NET.length].push([c, tries + 1]); }
      await new Promise((r) => setTimeout(r, Math.max(0, gap - (Date.now() - t))));
    }
  }));
  const seen = new Map(); let ok = 0, now = Date.now();
  got.forEach((g) => {
    if (!g || g instanceof Error) return; ok++; if (g.now) now = Math.max(now, g.now);
    for (const a of g.ac || g.aircraft || []) {
      if (a.lat == null || a.lon == null || a.alt_baro === 'ground' || (a.seen_pos ?? 99) > 60 || !(a.version >= 1)) continue;
      if (seen.has(a.hex)) continue;
      const nacp = a.nac_p, nic = a.nic;
      const lost = a.gpsOkBefore != null && now / 1000 - a.gpsOkBefore < 900;
      if (nacp == null && nic == null && !lost) continue;
      const bad = lost || (nacp != null ? nacp < 8 : nic < 7);   // GPSJam's rule (NACp < 8); NIC only when NACp is absent
      seen.set(a.hex, [a.lat, a.lon, bad, lost]);
    }
  });
  if (!ok) throw new Error('ADS-B networks unreachable');
  const cells = new Map();
  for (const [la, lo, bad, lost] of seen.values()) {
    const k = `${Math.floor(la)}:${Math.floor(lo)}`;
    let c = cells.get(k); if (!c) cells.set(k, (c = [Math.floor(la) + 0.5, Math.floor(lo) + 0.5, 0, 0, 0]));
    c[2]++; if (bad) c[3]++; if (lost) c[4]++;
  }
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  return { t: now / 1000, circles: JAM_C.length, heard: ok, nets: stat, aircraft: seen.size, degraded: [...seen.values()].filter((v) => v[2]).length,
    cover: JAM_C, r: 463, c: [...cells.values()] };   // c: [lat, lon, aircraft, degraded, gps-lost→MLAT]
}

// ─── chokepoints (IMF PortWatch) ───
const CHOKE = {   // portid → [lat, lon, short]
  chokepoint1: [30.6, 32.35, 'SUEZ'], chokepoint2: [9.1, -79.7, 'PANAMA'], chokepoint3: [41.1, 29.05, 'BOSPORUS'], chokepoint4: [12.6, 43.4, 'BAB-EL-MANDEB'],
  chokepoint5: [2.5, 101.4, 'MALACCA'], chokepoint6: [26.55, 56.45, 'HORMUZ'], chokepoint7: [-34.6, 18.6, 'CAPE OF GOOD HOPE'], chokepoint8: [35.95, -5.55, 'GIBRALTAR'],
  chokepoint9: [51.0, 1.45, 'DOVER'], chokepoint10: [55.95, 12.7, 'ØRESUND'], chokepoint11: [24.4, 119.6, 'TAIWAN'], chokepoint12: [34.4, 129.4, 'KOREA'],
  chokepoint13: [41.55, 140.6, 'TSUGARU'], chokepoint14: [20.4, 121.3, 'LUZON'], chokepoint15: [-8.75, 115.75, 'LOMBOK'], chokepoint16: [-8.4, 125.1, 'OMBAI'],
  chokepoint17: [38.3, 121.1, 'BOHAI'], chokepoint18: [-10.4, 142.3, 'TORRES'], chokepoint19: [-6.0, 105.8, 'SUNDA'], chokepoint20: [-2.5, 118.2, 'MAKASSAR'],
  chokepoint21: [-53.4, -70.6, 'MAGELLAN'], chokepoint22: [21.6, -85.8, 'YUCATÁN'], chokepoint23: [19.9, -73.8, 'WINDWARD'], chokepoint24: [18.3, -67.9, 'MONA'],
  chokepoint25: [7.8, 117.0, 'BALABAC'], chokepoint26: [65.9, -169.0, 'BERING'], chokepoint27: [12.5, 120.6, 'MINDORO'], chokepoint28: [45.3, 36.55, 'KERCH'],
};
const PW = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query';
export async function choke(res) {
  const last = await get(`${PW}?where=1%3D1&outFields=date&orderByFields=date+DESC&resultRecordCount=1&f=json`);
  const lastD = last.features?.[0]?.attributes?.date; if (!lastD) throw new Error('portwatch: no date');
  const end = new Date(lastD + 'T00:00:00Z'), from = new Date(end - 400 * 864e5).toISOString().slice(0, 10);
  const where = encodeURIComponent(`date >= DATE '${from}'`), F = 'date,portid,portname,n_total,n_tanker,n_container,n_dry_bulk,n_cargo,capacity';
  const pages = await pool([0, 1, 2, 3, 4, 5, 6], 7, (k) => get(`${PW}?where=${where}&outFields=${F}&orderByFields=ObjectId&resultOffset=${k * 2000}&resultRecordCount=2000&f=json`, 15000));
  const by = new Map();
  for (const p of pages) if (p && !(p instanceof Error)) for (const f of p.features || []) {
    const a = f.attributes; let s = by.get(a.portid); if (!s) by.set(a.portid, (s = { name: a.portname, d: new Map() }));
    s.d.set(a.date, a);
  }
  if (!by.size) throw new Error('portwatch: no rows');
  const day = (k) => new Date(end - k * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (const [id, s] of by) {
    const at = (k, f = 'n_total') => s.d.get(day(k))?.[f];
    const mean = (a, b, f) => { let t = 0, n = 0; for (let k = a; k <= b; k++) { const v = at(k, f); if (v != null) { t += v; n++; } } return n ? t / n : null; };
    const wk = mean(0, 6), tk = mean(0, 6, 'n_tanker'), cap = mean(0, 6, 'capacity');
    const weeks = []; for (let w = 1; w <= 12; w++) { const m = mean(w * 7, w * 7 + 6); if (m != null) weeks.push(m); }
    const mu = weeks.reduce((a, b) => a + b, 0) / (weeks.length || 1);
    const sd = Math.sqrt(weeks.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, weeks.length - 1));
    const yoy = mean(364, 370), capY = mean(364, 370, 'capacity');
    const spark = []; for (let k = 89; k >= 0; k -= 1) { const m = mean(k, k + 6); spark.push(m == null ? null : r1(m, 1)); }
    const z = wk != null && weeks.length >= 6 ? (wk - mu) / Math.max(sd, Math.sqrt(Math.max(mu, 1)) / Math.sqrt(7), 0.5) : null;
    const [lat, lon, short] = CHOKE[id] || [null, null, s.name.toUpperCase()];
    out.push({ id, name: s.name, short, lat, lon, wk: wk == null ? null : r1(wk, 1), tanker: tk == null ? null : r1(tk, 1), cap: cap == null ? null : Math.round(cap),
      base: r1(mu, 1), sd: r1(sd, 1), z: z == null ? null : r1(z, 2), dBase: wk != null && mu ? r1((wk / mu - 1) * 100, 1) : null,
      yoy: yoy == null ? null : r1(yoy, 1), dYoy: wk != null && yoy ? r1((wk / yoy - 1) * 100, 1) : null, dCapYoy: cap != null && capY ? r1((cap / capY - 1) * 100, 1) : null, spark });
  }
  out.sort((a, b) => (b.cap || 0) - (a.cap || 0));
  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  return { t: Date.now() / 1000, last: lastD, p: out };
}

// ─── natural hazards ───
export async function hazards(res) {
  const [q, g, k] = await Promise.allSettled([
    get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson'),
    get('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP', 12000),
    get('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'),
  ]);
  if (q.status !== 'fulfilled' && g.status !== 'fulfilled') throw new Error('USGS and GDACS unreachable');
  const eq = q.status === 'fulfilled' ? q.value.features.map((f) => {
    const p = f.properties, [lon, lat, dep] = f.geometry.coordinates;
    return { id: f.id, mag: p.mag, place: p.place, t: p.time / 1000, lat: r1(lat, 3), lon: r1(lon, 3), depth: r1(dep, 1), tsunami: p.tsunami, alert: p.alert || '', sig: p.sig, felt: p.felt, url: p.url };
  }) : [];
  const now = Date.now();
  const gd = g.status === 'fulfilled' ? g.value.features.map((f) => {
    const p = f.properties, [lon, lat] = f.geometry.coordinates;
    return { id: `${p.eventtype}${p.eventid}`, type: p.eventtype, name: p.name, level: p.alertlevel, score: p.alertscore, from: p.fromdate, to: p.todate,
      country: p.country, sev: p.severitydata?.severitytext || '', lat: r1(lat, 3), lon: r1(lon, 3), url: p.url?.report, current: p.iscurrent === 'true' || p.iscurrent === true };
  }).filter((e) => e.type !== 'EQ' && (e.level !== 'Green' || now - Date.parse(e.to + 'Z') < 3 * 864e5) && now - Date.parse(e.to + 'Z') < 10 * 864e5) : [];
  let kp = null;
  if (k.status === 'fulfilled') {
    const rows = k.value.map((r) => Array.isArray(r) ? { time_tag: r[0], Kp: +r[1] } : r).filter((r) => r.Kp != null && isFinite(+r.Kp));
    const lastR = rows.at(-1), day = rows.filter((r) => now - Date.parse(r.time_tag + 'Z') < 864e5);
    if (lastR) kp = { now: +lastR.Kp, t: lastR.time_tag, max24: Math.max(...day.map((r) => +r.Kp)) };
  }
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
  return { t: now / 1000, eq, gd, kp, src: { usgs: q.status === 'fulfilled', gdacs: g.status === 'fulfilled', kp: !!kp } };
}

// ─── active fires (NASA FIRMS, keyless 24 h files) ───
export async function fires(res) {
  const F = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
  const files = [['noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv', 'NOAA-20'], ['noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv', 'NOAA-21']];
  const got = await Promise.allSettled(files.map(([f]) => get(F + f, 25000, 'text')));
  const cells = new Map(); let n = 0, used = [];
  got.forEach((g, i) => {
    if (g.status !== 'fulfilled') return; used.push(files[i][1]);
    const lines = g.value.split('\n'), h = lines[0].split(','), ix = (k) => h.indexOf(k);
    const iLa = ix('latitude'), iLo = ix('longitude'), iF = ix('frp'), iC = ix('confidence'), iD = ix('acq_date'), iT = ix('acq_time'), iN = ix('daynight');
    for (let j = 1; j < lines.length; j++) {
      const c = lines[j].split(','); if (c.length < 5) continue;
      if (c[iC] === 'l' || c[iC] === 'low') continue;
      const la = +c[iLa], lo = +c[iLo], frp = +c[iF] || 0; if (!isFinite(la) || !isFinite(lo)) continue;
      const k = `${Math.floor(la * 4)}:${Math.floor(lo * 4)}`;
      let e = cells.get(k); if (!e) cells.set(k, (e = [0, 0, 0, 0, 0, 0, 0]));
      e[0] += la; e[1] += lo; e[2]++; e[3] += frp; e[4] = Math.max(e[4], frp);
      const t = Date.parse(`${c[iD]}T${String(c[iT]).padStart(4, '0').replace(/(\d\d)(\d\d)/, '$1:$2')}:00Z`) / 1000; if (t > e[5]) e[5] = t;
      if (c[iN] === 'N') e[6]++;
      n++;
    }
  });
  if (!used.length) throw new Error(got.map((g) => g.reason?.message).filter(Boolean).join('; ') || 'FIRMS unreachable');
  const out = [...cells.values()].map((e) => [r1(e[0] / e[2], 3), r1(e[1] / e[2], 3), e[2], Math.round(e[3]), Math.round(e[4]), e[5], e[6]])
    .sort((a, b) => b[3] - a[3]).slice(0, 9000);
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
  return { t: Date.now() / 1000, sats: used, detections: n, cells: cells.size, c: out };   // c: [lat, lon, n, ΣFRP MW, max FRP, last t, night n]
}

// ─── country label points (Natural Earth), cached per warm instance ───
async function countries() {
  if (mem.ctry) return mem.ctry;
  const j = await get('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson', 12000);
  const m = new Map();
  for (const f of j.features) {
    const p = f.properties, iso = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2;
    const v = { iso, name: p.NAME, pt: p.NAME_PT || p.NAME, lat: p.LABEL_Y, lon: p.LABEL_X, fips: p.FIPS_10 };
    if (iso && iso !== '-99') m.set(iso, v);
    if (p.FIPS_10 && p.FIPS_10 !== '-99') m.set('F:' + p.FIPS_10, v);
  }
  return (mem.ctry = m);
}

// ─── Internet outages (IODA) ───
export async function outages(res) {
  const until = Math.floor(Date.now() / 1000), from = until - 86400;
  const [ev, C] = await Promise.all([get(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?from=${from}&until=${until}&limit=2000`, 20000), countries()]);
  const by = new Map();
  for (const e of ev.data || []) {
    const [kind, id] = e.location.split('/');
    let iso = null;
    if (kind === 'country') iso = id; else if (kind === 'geoasn') iso = id.split('-').pop(); else continue;
    const c = C.get(iso); if (!c) continue;
    let o = by.get(iso); if (!o) by.set(iso, (o = { iso, name: c.name, pt: c.pt, lat: r1(c.lat, 2), lon: r1(c.lon, 2), country: 0, srcs: new Set(), asns: [], start: Infinity, end: 0 }));
    const end = e.start + e.duration;
    o.start = Math.min(o.start, e.start); o.end = Math.max(o.end, end);
    if (kind === 'country') { o.country = Math.max(o.country, e.score); o.srcs.add(e.datasource); }
    else if (!o.asns.some((a) => a.n === e.location_name)) o.asns.push({ n: e.location_name.replace(/ -- .*$/, ''), s: Math.round(e.score), src: e.datasource, start: e.start, end });
  }
  const out = [...by.values()].map((o) => ({ ...o, srcs: [...o.srcs], ongoing: o.end > until - 1800, asns: o.asns.sort((a, b) => b.s - a.s).slice(0, 8), nAsn: o.asns.length, country: Math.round(o.country) }))
    .sort((a, b) => (b.country > 0) - (a.country > 0) || b.nAsn - a.nAsn);
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
  return { t: until, o: out };
}

// ─── conflict and unrest (GDELT 2.0, sampled) ───
function unzip1(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip');
  const method = buf.readUInt16LE(8), csize = buf.readUInt32LE(18), n = buf.readUInt16LE(26), x = buf.readUInt16LE(28), start = 30 + n + x;
  const data = buf.subarray(start, csize ? start + csize : buf.length);
  return method === 0 ? data : zlib.inflateRawSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
}
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
export async function conflict(res) {
  const last = await get('https://data.gdeltproject.org/gdeltv2/lastupdate.txt', 8000, 'text');
  const m = last.match(/(\d{14})\.export\.CSV\.zip/); if (!m) throw new Error('gdelt: no lastupdate');
  const s = m[1], t0 = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
  const recent = [], base = [];
  for (let k = 0; k < 96; k += 4) recent.push(t0 - k * 9e5);               // 24 files across the last 24 h
  for (let k = 96; k < 96 * 8; k += 8) base.push(t0 - k * 9e5);           // 84 files across the 7 days before
  const all = [...recent.map((t) => [t, 0]), ...base.map((t) => [t, 1])];
  const C = await countries().catch(() => new Map());
  const cty = new Map(), cell = new Map(); let ok = [0, 0];
  const seenUrl = [new Set(), new Set()];
  await pool(all, 16, async ([t, w]) => {
    const buf = await get(`https://data.gdeltproject.org/gdeltv2/${stamp(new Date(t))}.export.CSV.zip`, 12000, 'buf');
    const txt = unzip1(buf).toString('utf8'); ok[w]++;
    for (const line of txt.split('\n')) {
      const c = line.split('\t'); if (c.length < 61) continue;
      const root = c[28], gt = +c[51]; if (!['18', '19', '20', '14'].includes(root) || gt < 1) continue;
      const lat = +c[56], lon = +c[57], url = c[60].trim(), cc = c[53];
      if (!cc || !isFinite(lat) || (lat === 0 && lon === 0)) continue;
      const key = url + '|' + root; if (seenUrl[w].has(key)) continue; seenUrl[w].add(key);   // one article = one report per kind
      const kind = root === '14' ? 1 : 0;
      let a = cty.get(cc); if (!a) cty.set(cc, (a = { cc, name: c[52].split(',').pop().trim(), r: [0, 0], b: [0, 0], g: 0, tone: 0, urls: [] }));
      if (w === 0) { a.r[kind]++; a.tone += +c[34] || 0; if (kind === 0 && root !== '18' && a.urls.length < 6 && !a.urls.includes(url)) a.urls.push(url); } else a.b[kind]++;
      if (gt >= 3) {   // city/landmark-level only for the map grid
        const k = `${Math.floor(lat / 2)}:${Math.floor(lon / 2)}`;
        let e = cell.get(k); if (!e) cell.set(k, (e = { la: 0, lo: 0, n: 0, r: [0, 0], b: [0, 0], place: c[52], pm: 0 }));
        if (w === 0) { e.r[kind]++; e.la += lat; e.lo += lon; e.n++; if (+c[31] > e.pm) { e.pm = +c[31]; e.place = c[52]; } } else e.b[kind]++;
      }
    }
  });
  if (!ok[0]) throw new Error('gdelt: no recent files');
  // a sampled file = 15 min. Per-24 h rates: recent r·96/ok0, baseline b·96/ok1. Expected recent count under the baseline
  // E = b·ok0/ok1; z with both samples' Poisson noise.
  const stat = (r, b) => {
    const R = (r * 96) / ok[0], B = ok[1] ? (b * 96) / ok[1] : null, E = ok[1] ? (b * ok[0]) / ok[1] : null;
    return { now: Math.round(R), base: B == null ? null : Math.round(B), ratio: B ? r1(R / B, 2) : null,
      z: E == null ? null : r1((r - E) / Math.sqrt(Math.max(1, E + (E * ok[0]) / ok[1])), 1) };
  };
  const countriesOut = [...cty.values()].map((a) => {
    const ci = C.get('F:' + a.cc);
    return { cc: a.cc, name: ci?.name || a.name, pt: ci?.pt, lat: ci ? r1(ci.lat, 2) : null, lon: ci ? r1(ci.lon, 2) : null,
      conflict: stat(a.r[0], a.b[0]), protest: stat(a.r[1], a.b[1]), tone: a.r[0] + a.r[1] ? r1(a.tone / (a.r[0] + a.r[1]), 1) : 0, urls: a.urls };
  }).filter((a) => a.conflict.now + a.protest.now >= 8).sort((a, b) => b.conflict.now - a.conflict.now).slice(0, 120);
  const cells = [...cell.values()].filter((e) => e.n >= 2).map((e) => ({ lat: r1(e.la / e.n, 2), lon: r1(e.lo / e.n, 2), place: e.place, c: stat(e.r[0], e.b[0]), p: stat(e.r[1], e.b[1]) }))
    .sort((a, b) => b.c.now - a.c.now).slice(0, 400);
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=7200');
  return { t: t0 / 1000, files: ok, k: countriesOut, cells };
}

// ─── submarine cables ───
export async function cables(res) {
  const j = await get('https://www.submarinecablemap.com/api/v3/cable/cable-geo.json', 15000);
  const out = j.features.map((f) => {
    const ls = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    return [f.properties.id, f.properties.name, ls.map((l) => {
      const o = []; let pl = 1e9, pL = 1e9;
      l.forEach(([lo, la], i) => { if (i === 0 || i === l.length - 1 || Math.abs(la - pl) + Math.abs(lo - pL) > 0.15) { o.push(r1(lo, 2), r1(la, 2)); pl = la; pL = lo; } });
      return o;
    })];
  });
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  return { t: Date.now() / 1000, n: out.length, c: out };
}

// ─── military aircraft: roles, tracks, orbits ───
// role by ICAO type designator or the database description (adsb.lol desc); first match wins
export const ROLES = [
  ['isr', /^(R135|RC35|E3TF|E3CF|E767|E737|E7|E8|P8|P8A|P3|EP3|U2|Q4|RQ4|MQ9|Q9|Q1|MQ1|MQ4|HRON|TB2|GLF5|E2|E2C|E2D|C295M|ATL2|P1|SH37)$/i, /(sentry|awacs|wedgetail|joint stars|rivet|poseidon|orion|global hawk|reaper|predator|triton|hawkeye|atlantique|dragon lady|airseeker|nimrod|erieye|surveillance|reconn?aiss)/i],
  ['tanker', /^(K35R|K35E|KC10|DC10|K46|KC46|KC30|A332M|MRTT|A310M|KC2|KC39|IL78)$/i, /(stratotanker|pegasus|extender|mrtt|multi role tanker|tanker|voyager)/i],
  ['bomber', /^(B52|B1|B2|TU95|T160|TU22)$/i, /(stratofortress|lancer|spirit|bear|blackjack)/i],
  ['fighter', /^(F16|F15|F15E|F18|F18H|F18S|F35|F22|EUFI|RFAL|GRIF|F2TH|MIR2|TOR|SU27|SU30|SU35|MG29|J10|F5|F14|A10|T38|HAWK|M346|L39|TEX2|PC21)$/i, /(fighting falcon|eagle|hornet|lightning|raptor|typhoon|rafale|gripen|tornado|flanker|fulcrum|thunderbolt)/i],
  ['transport', /^(C17|C5|C5M|C130|C30J|A400|A400M|C2|IL76|AN12|AN26|AN124|C27J|CN35|C295|KC390|E390|Y20|C160|B703|B752|B762|A332|A339|A321|A320|B737|B738|BCS3)$/i, /(globemaster|galaxy|hercules|atlas|spartan|casa|candid)/i],
  ['heli', /^(H60|S70|UH60|H47|CH47|H53|NH90|EH10|EC35|EC45|H145|H135|AS32|AS65|A139|A169|LYNX|WILD|AH64|H64|UH1|B412|MI8|MI17|MI24|K32|V22)$/i, /(helicop|black hawk|chinook|apache|merlin|osprey|seahawk)/i],
];
export function role(t, desc) {
  for (const [r, a, b] of ROLES) if (a.test(t || '') || b.test(desc || '')) return r;
  return 'other';
}
function orbitOf(pts) {   // pts: [t s, lat, lon] ascending; looks at the last 90 min
  const tEnd = pts.at(-1)?.[0]; if (!tEnd) return null;
  const p = pts.filter((q) => tEnd - q[0] <= 5400); if (p.length < 12 || tEnd - p[0][0] < 2400) return null;
  let turn = 0, prevH = null, la = 0, lo = 0;
  for (let i = 1; i < p.length; i++) {
    const d = km(p[i - 1][1], p[i - 1][2], p[i][1], p[i][2]); if (d < 0.5) continue;
    const h = Math.atan2((p[i][2] - p[i - 1][2]) * Math.cos(p[i][1] * D2R), p[i][1] - p[i - 1][1]) / D2R;
    if (prevH != null) { let dh = h - prevH; dh = ((dh + 540) % 360) - 180; turn += Math.abs(dh); }
    prevH = h;
  }
  for (const q of p) { la += q[1]; lo += q[2]; }
  la /= p.length; lo /= p.length;
  const rad = Math.max(...p.map((q) => km(la, lo, q[1], q[2])));
  return { turn: Math.round(turn), rad: Math.round(rad), mins: Math.round((tEnd - p[0][0]) / 60), lat: r1(la, 3), lon: r1(lo, 3), orbit: turn >= 540 && rad <= 160 };
}
async function traceOf(hex, hours = 2) {
  const h = hex.toLowerCase();
  const j = await get(`https://adsb.lol/data/traces/${h.slice(-2)}/trace_full_${h}.json`, 8000);
  const t0 = j.timestamp, now = Date.now() / 1000, pts = [];
  for (const r of j.trace || []) { const t = t0 + r[0]; if (now - t > hours * 3600 || r[1] == null) continue; pts.push([Math.round(t), r1(r[1], 4), r1(r[2], 4), r[3] === 'ground' ? -1 : r[3]]); }
  return { pts, desc: j.desc || '', t: j.t || '', r: j.r || '' };
}
export async function milpat(res) {
  const j = await get('https://api.adsb.lol/v2/mil', 9000);
  const ac = (j.ac || []).filter((a) => a.lat != null && (a.seen_pos ?? 0) < 120 && a.alt_baro !== 'ground');
  const counts = {};
  for (const a of ac) { const r = role(a.t, a.desc); counts[r] = (counts[r] || 0) + 1; }
  const watch = ac.filter((a) => ['isr', 'tanker', 'bomber'].includes(role(a.t, a.desc))).slice(0, 70);
  const tr = await pool(watch, 14, (a) => traceOf(a.hex, 2));
  const out = watch.map((a, i) => {
    const t = tr[i] instanceof Error || !tr[i] ? null : tr[i];
    const pts = t?.pts || [];
    const o = orbitOf(pts);
    const step = Math.max(1, Math.ceil(pts.length / 90));
    return { hex: a.hex, cs: (a.flight || '').trim(), t: a.t || '', desc: a.desc || t?.desc || '', reg: a.r || '', role: role(a.t, a.desc), lat: r1(a.lat, 3), lon: r1(a.lon, 3),
      alt: a.alt_baro ?? null, gs: a.gs != null ? Math.round(a.gs) : null, trk: a.track != null ? Math.round(a.track) : null,
      orbit: o, path: pts.filter((_, k) => k % step === 0 || k === pts.length - 1).map((p) => [p[1], p[2]]) };
  });
  res.setHeader('Cache-Control', 'public, s-maxage=240, stale-while-revalidate=480');
  const all = ac.map((a) => [r1(a.lat, 2), r1(a.lon, 2), role(a.t, a.desc)]);
  return { t: (j.now || Date.now()) / 1000, total: ac.length, counts, a: out, all };
}
export async function trace(req, res) {
  const hex = String(req.query.hex || '').toLowerCase(); if (!/^~?[0-9a-f]{6}$/.test(hex)) throw new Error('bad hex');
  const t = await traceOf(hex.replace('~', ''), 6);
  const step = Math.max(1, Math.ceil(t.pts.length / 400));
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  return { t: Date.now() / 1000, hex, desc: t.desc, pts: t.pts.filter((_, k) => k % step === 0 || k === t.pts.length - 1) };
}
