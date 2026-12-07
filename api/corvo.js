// CORVO's own server route (one function; everything else comes from the iLisboa backend through vercel.json rewrites).
// A file in api/ wins over the /api/:path* rewrite, so /api/corvo is served here.
//   ?k=planes  — raw-ish ADS-B around Lisbon (adsb.lol, 60 nm) with the fields the deception and intent engines need:
//                [hex, callsign, type, reg, lat, lon, alt_baro ft|-1 ground, alt_geom ft, gs kt, track°, baro_rate fpm, geom_rate fpm,
//                 squawk, category, source, NIC, NACp, SIL, seen_pos s, emergency, nav_alt_mcp ft, nav_heading°, mag_heading°, ias kt, rssi]
//   ?k=routes&cs=TAP123,RYR45 — origin/destination airports per callsign (adsb.lol routeset, cached a day)
//   ?k=rel&repo=iLisboa&tag=pattern-live[&a=asset] — list a public release's assets, or proxy one (GitHub has no CORS)
//   ?k=tle     — orbital elements (CelesTrak OMM JSON) of every imaging, radar, weather and military satellite we model, merged
//                and CDN-cached 4 h so CelesTrak sees one request per group per 4 h, not one per viewer
//   ?k=camhash — integrity of the public road cameras: for each, a SHA-1 of the current picture's bytes, its size and the
//                server's Last-Modified. The deception engine watches the sequence: identical bytes long past the camera's
//                refresh period = frozen; a picture that comes back after others = looped feed.
//   ?k=ping
const UA = { 'user-agent': 'CORVO (open-data intel console)' };
const REPOS = new Set(['iLisboa', 'corvo']);
const mem = (globalThis.__cv ??= { routes: new Map() });

async function getJson(u, ms = 8000, init = {}) {
  const r = await fetch(u, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`);
  return r.json();
}

async function planes(res) {
  const b = await getJson('https://api.adsb.lol/v2/point/38.73/-9.15/60');
  const out = [];
  for (const a of b.ac || []) {
    if (a.lat == null || a.lon == null || (a.seen_pos ?? 0) > 60) continue;
    out.push([a.hex, (a.flight || '').trim(), a.t || '', a.r || '', +a.lat.toFixed(5), +a.lon.toFixed(5), a.alt_baro === 'ground' ? -1 : a.alt_baro ?? null,
      a.alt_geom ?? null, a.gs ?? null, a.track ?? null, a.baro_rate ?? null, a.geom_rate ?? null, a.squawk || '', a.category || '', a.type || '',
      a.nic ?? null, a.nac_p ?? null, a.sil ?? null, a.seen_pos ?? 0, a.emergency || '', a.nav_altitude_mcp ?? null, a.nav_heading ?? null,
      a.mag_heading ?? null, a.ias ?? null, a.rssi ?? null]);
  }
  res.setHeader('Cache-Control', 'public, s-maxage=4, stale-while-revalidate=8');
  return { t: (b.now || Date.now()) / 1000, a: out };
}

async function routes(req, res) {
  const cs = String(req.query.cs || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9]{3,8}$/.test(s)).slice(0, 60);
  const now = Date.now(), need = cs.filter((c) => !mem.routes.has(c) || now - mem.routes.get(c).at > 86400000);
  if (need.length) {
    try {
      const j = await getJson('https://api.adsb.lol/api/0/routeset', 9000, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planes: need.map((callsign) => ({ callsign, lat: 38.77, lng: -9.13 })) }) });
      for (const r of j || []) mem.routes.set(r.callsign, { at: now, r: { codes: r._airport_codes_iata || r.airport_codes || '', ap: (r._airports || []).map((p) => [p.iata, p.icao, p.name, p.location, +p.lat, +p.lon]), plausible: r.plausible } });
      for (const c of need) if (!mem.routes.has(c)) mem.routes.set(c, { at: now, r: null });
    } catch (e) { /* answer with what we have */ }
  }
  res.setHeader('Cache-Control', 'public, s-maxage=3600');
  return { routes: Object.fromEntries(cs.map((c) => [c, mem.routes.get(c)?.r || null])) };
}

const TLE_GROUPS = ['resource', 'planet', 'weather', 'military', 'radar'];
const TLE_NAMES = ['ICEYE', 'CAPELLA', 'UMBRA', 'BLACKSKY', 'CSO', 'HELIOS', 'SAR-LUPE', 'SARAH', 'PAZ', 'SAOCOM', 'JILIN', 'SUPERVIEW', 'RCM', 'NOVASAR', 'KONDOR', 'PERUSAT', 'SENTINEL-1', 'ALOS', 'SATELLOGIC', 'NUSAT', 'HYDRA', 'WORLDVIEW', 'TERRASAR'];
async function tle(res) {
  const urls = [...TLE_GROUPS.map((g) => `GROUP=${g}`), ...TLE_NAMES.map((n) => `NAME=${encodeURIComponent(n)}`)];
  const got = await Promise.allSettled(urls.map((q) => getJson(`https://celestrak.org/NORAD/elements/gp.php?${q}&FORMAT=json`, 12000)));
  const by = new Map(); let ok = 0;
  got.forEach((g, i) => { if (g.status !== 'fulfilled' || !Array.isArray(g.value)) return; ok++; for (const o of g.value) if (!by.has(o.NORAD_CAT_ID)) by.set(o.NORAD_CAT_ID, { ...o, _src: urls[i] }); });
  if (!ok) throw new Error('celestrak unreachable');
  res.setHeader('Cache-Control', `public, s-maxage=${ok === urls.length ? 14400 : 900}, stale-while-revalidate=86400`);
  return { t: Date.now() / 1000, ok, of: urls.length, sats: [...by.values()] };
}

async function camhash(res) {
  const { createHash } = await import('node:crypto');
  const list = await getJson('https://i-lisboa.vercel.app/api/cameras', 8000);
  const cams = (list.cams || []).filter((c) => c.img && /^https:\/\//.test(c.img) && c.src !== 'windy');
  const out = {};
  await Promise.all(cams.map(async (c) => {
    try {
      const r = await fetch(c.img + (c.img.includes('?') ? '&' : '?') + '_=' + Date.now(), { headers: UA, signal: AbortSignal.timeout(7000), redirect: 'follow' });
      if (!r.ok) { out[c.id] = { err: r.status }; return; }
      const b = Buffer.from(await r.arrayBuffer());
      out[c.id] = { h: createHash('sha1').update(b).digest('hex').slice(0, 12), n: b.length, lm: r.headers.get('last-modified') || '', every: c.every || 60, name: c.name, lat: c.lat, lon: c.lon };
    } catch (e) { out[c.id] = { err: String(e.name || e.message) }; }
  }));
  res.setHeader('Cache-Control', 'public, s-maxage=45, stale-while-revalidate=30');
  return { t: Date.now() / 1000, cams: out };
}

async function rel(req, res) {
  const repo = String(req.query.repo || 'iLisboa'), tag = String(req.query.tag || '');
  if (!REPOS.has(repo) || !/^[\w.-]{1,60}$/.test(tag)) throw new Error('bad release');
  const a = req.query.a ? String(req.query.a) : '';
  if (!a) {
    const j = await getJson(`https://api.github.com/repos/jpcpais01/${repo}/releases/tags/${tag}`, 8000, { headers: { accept: 'application/vnd.github+json' } });
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
    return { assets: (j.assets || []).map((x) => [x.name, x.size, x.updated_at]) };
  }
  if (!/^[\w.-]{1,80}$/.test(a)) throw new Error('bad asset');
  const r = await fetch(`https://github.com/jpcpais01/${repo}/releases/download/${tag}/${a}`, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`asset ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  res.setHeader('Cache-Control', /^day-/.test(a) ? 'public, s-maxage=86400' : 'public, s-maxage=60, stale-while-revalidate=300');
  res.setHeader('Content-Type', a.endsWith('.gz') ? 'application/gzip' : a.endsWith('.json') ? 'application/json' : 'application/octet-stream');
  res.status(200).send(buf);
  return null;
}

export default async function handler(req, res) {
  try {
    const k = req.query?.k;
    const out = k === 'planes' ? await planes(res) : k === 'routes' ? await routes(req, res) : k === 'tle' ? await tle(res) : k === 'camhash' ? await camhash(res) : k === 'rel' ? await rel(req, res)
      : k === 'ping' ? { ok: true, t: Date.now() / 1000 } : (() => { throw new Error('unknown k'); })();
    if (out) { res.setHeader('Content-Type', 'application/json'); res.status(200).send(JSON.stringify(out)); }
  } catch (e) {
    res.setHeader('Cache-Control', 'public, s-maxage=5');
    res.status(502).json({ error: String(e.message || e) });
  }
}
