// CORVO · Globo · Space: the orbital catalogue and the launch schedule behind /api/globe?k=sats|launches.
//
//   sats      every active satellite in the public catalogue (CelesTrak GP, NORAD/18 SDS elements, OMM) with its owner and
//             launch date (CelesTrak SATCAT) and three curated memberships (CelesTrak groups: military, GNSS, crewed
//             stations). Reduced to one array per satellite: [norad, name, owner, launch, flags, epoch ms, mean motion rev/day,
//             e, i°, RAAN°, arg. perigee°, mean anomaly°, B*, ṅ/2, n̈/6] — what SGP4 needs and nothing else (≈ 1/4 of the
//             OMM JSON). CDN 6 h: CelesTrak asks clients not to fetch the same data more than once every 2 h, and the
//             elements change only a few times a day. Classified objects (e.g. US KH-11, many Russian/Chinese military
//             payloads) are not in the public catalogue or carry stale elements; what is shown is what is published.
//   launches  the next ~25 orbital launches worldwide (The Space Devs Launch Library 2, free tier: 15 requests/hour per
//             server → CDN 20 min), incl. ones launched in the last day. Fallback: RocketLaunch.live's free next-5 feed
//             (pads placed from a table of launch sites).
import { get } from './world.js';

const mem = (globalThis.__cvs ??= {});
const CT = 'https://celestrak.org';

export async function sats(res) {
  const [gp, cat, mil, gnss, stn] = await Promise.allSettled([
    get(`${CT}/NORAD/elements/gp.php?GROUP=active&FORMAT=json`, 25000),
    get(`${CT}/satcat/records.php?GROUP=active&FORMAT=json`, 25000),
    get(`${CT}/NORAD/elements/gp.php?GROUP=military&FORMAT=json`, 12000),
    get(`${CT}/NORAD/elements/gp.php?GROUP=gnss&FORMAT=json`, 12000),
    get(`${CT}/NORAD/elements/gp.php?GROUP=stations&FORMAT=json`, 12000),
  ]);
  if (gp.status !== 'fulfilled' || !Array.isArray(gp.value) || gp.value.length < 1000) {
    if (mem.sats) { res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=86400'); return { ...mem.sats, stale: 1 }; }
    throw new Error('celestrak: ' + (gp.reason?.message || 'empty catalogue'));
  }
  const ids = (g) => new Set(g.status === 'fulfilled' && Array.isArray(g.value) ? g.value.map((o) => o.NORAD_CAT_ID) : []);
  const M = ids(mil), G = ids(gnss), S = ids(stn);
  const sc = new Map();
  if (cat.status === 'fulfilled' && Array.isArray(cat.value)) for (const o of cat.value) sc.set(o.NORAD_CAT_ID, o);
  // the groups also carry objects the active list lacks (e.g. a station's attached modules are fine; inactive military
  // payloads with fresh elements are not): merge them in, active list first
  const by = new Map();
  for (const g of [gp, mil, gnss, stn]) if (g.status === 'fulfilled' && Array.isArray(g.value)) for (const o of g.value) if (!by.has(o.NORAD_CAT_ID)) by.set(o.NORAD_CAT_ID, o);
  const r = (v, d) => (v == null ? 0 : +(+v).toFixed(d));
  const s = [];
  for (const o of by.values()) {
    if (!(o.MEAN_MOTION > 0) || o.ECCENTRICITY == null) continue;
    const c = sc.get(o.NORAD_CAT_ID);
    const ep = Date.parse(/Z$/.test(o.EPOCH) ? o.EPOCH : o.EPOCH + 'Z');
    if (!Number.isFinite(ep)) continue;
    s.push([o.NORAD_CAT_ID, o.OBJECT_NAME, c?.OWNER || '', c?.LAUNCH_DATE || '', (M.has(o.NORAD_CAT_ID) ? 1 : 0) | (G.has(o.NORAD_CAT_ID) ? 2 : 0) | (S.has(o.NORAD_CAT_ID) ? 4 : 0),
      ep, r(o.MEAN_MOTION, 8), r(o.ECCENTRICITY, 7), r(o.INCLINATION, 4), r(o.RA_OF_ASC_NODE, 4), r(o.ARG_OF_PERICENTER, 4), r(o.MEAN_ANOMALY, 4),
      +(+o.BSTAR || 0).toExponential(4), +(+o.MEAN_MOTION_DOT || 0).toExponential(4), +(+o.MEAN_MOTION_DDOT || 0).toExponential(4), o.OBJECT_ID || '']);
  }
  const out = { t: Date.now() / 1000, n: s.length, satcat: sc.size > 0, groups: [M.size, G.size, S.size], s };
  mem.sats = out;
  res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400');
  return out;
}

// launch sites: [regex on the pad/location name, lat, lon, name, country, preferred launch azimuth° (range safety)]
const SITES = [
  [/kennedy|canaveral|cape|florida|ksc|ccsfs/i, 28.56, -80.58, 'Cape Canaveral / KSC', 'US', 60],
  [/vandenberg|california/i, 34.63, -120.61, 'Vandenberg SFB', 'US', 190],
  [/starbase|boca chica|texas/i, 25.99, -97.15, 'Starbase', 'US', 95],
  [/wallops|virginia|mars\b/i, 37.83, -75.49, 'Wallops', 'US', 110],
  [/kodiak|alaska/i, 57.43, -152.34, 'Pacific Spaceport Kodiak', 'US', 180],
  [/mahia|new zealand|onenui/i, -39.26, 177.86, 'Rocket Lab LC-1 Mahia', 'NZ', 100],
  [/kourou|guiana|csg/i, 5.24, -52.77, 'Guiana Space Centre', 'FR', 90],
  [/baikonur|kazakhstan/i, 45.92, 63.34, 'Baikonur', 'KZ', 63],
  [/plesetsk/i, 62.93, 40.58, 'Plesetsk', 'RU', 20],
  [/vostochny/i, 51.88, 128.33, 'Vostochny', 'RU', 30],
  [/jiuquan|inner mongolia/i, 40.96, 100.29, 'Jiuquan', 'CN', 150],
  [/taiyuan|shanxi/i, 38.85, 111.61, 'Taiyuan', 'CN', 180],
  [/xichang|sichuan/i, 28.25, 102.03, 'Xichang', 'CN', 100],
  [/wenchang|hainan/i, 19.61, 110.95, 'Wenchang', 'CN', 100],
  [/haiyang|yellow sea|shandong|sea launch/i, 34.9, 121.2, 'Yellow Sea (sea launch)', 'CN', 160],
  [/sriharikota|satish dhawan|india/i, 13.72, 80.23, 'Satish Dhawan', 'IN', 100],
  [/tanegashima/i, 30.4, 130.97, 'Tanegashima', 'JP', 100],
  [/uchinoura/i, 31.25, 131.08, 'Uchinoura', 'JP', 100],
  [/naro|goheung|korea/i, 34.43, 127.53, 'Naro', 'KR', 170],
  [/sohae|north korea/i, 39.66, 124.71, 'Sohae', 'KP', 180],
  [/semnan|shahroud|iran/i, 35.23, 53.92, 'Semnan / Shahroud', 'IR', 150],
  [/palmachim|israel/i, 31.88, 34.68, 'Palmachim', 'IL', 270],
  [/andøya|andoya|norway/i, 69.29, 16.02, 'Andøya', 'NO', 0],
  [/esrange|kiruna|sweden/i, 67.89, 21.1, 'Esrange', 'SE', 0],
  [/saxavord|unst|shetland/i, 60.82, -0.77, 'SaxaVord', 'GB', 0],
];
const site = (txt) => SITES.find((s) => s[0].test(txt || ''));

export async function launches(res) {
  try {
    const j = await get('https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=25&mode=detailed', 15000);
    const L = (j.results || []).map((x) => {
      const pad = x.pad || {}, loc = pad.location || {}, m = x.mission || {}, cfg = x.rocket?.configuration || {}, sp = x.launch_service_provider || {};
      const s = site(`${pad.name} ${loc.name}`);
      const lat = pad.latitude != null ? +pad.latitude : s?.[1], lon = pad.longitude != null ? +pad.longitude : s?.[2];
      return {
        id: x.id, name: x.name || '', net: Date.parse(x.net), ws: Date.parse(x.window_start) || null, we: Date.parse(x.window_end) || null,
        prec: x.net_precision?.abbrev || x.net_precision?.name || '', st: x.status?.abbrev || '', stName: x.status?.name || '', prob: x.probability ?? null,
        hold: x.holdreason || '', fail: x.failreason || '',
        prov: sp.name || '', provAbbr: sp.abbrev || '', provType: sp.type?.name || sp.type || '', provCC: (sp.country?.[0]?.alpha_2_code || sp.country_code || '').slice(0, 3),
        rocket: cfg.full_name || cfg.name || '', fam: (cfg.families?.[0]?.name || cfg.family || ''),
        mission: m.name || '', mtype: m.type || '', orbit: m.orbit?.abbrev || '', orbitName: m.orbit?.name || '', desc: String(m.description || '').slice(0, 600),
        agencies: (m.agencies || []).map((a) => a.name).slice(0, 3),
        pad: pad.name || '', loc: loc.name || '', cc: loc.country?.alpha_2_code || loc.country_code || '', lat, lon, az: s?.[5] ?? null,
        vid: (x.vid_urls || []).map((v) => v.url).find((u) => /^https:\/\//.test(u || '')) || '', live: !!x.webcast_live,
      };
    }).filter((x) => Number.isFinite(x.net));
    if (!L.length) throw new Error('ll2: empty');
    mem.launches = { t: Date.now() / 1000, src: 'll2', l: L };
    res.setHeader('Cache-Control', 'public, s-maxage=1200, stale-while-revalidate=3600');
    return mem.launches;
  } catch (e) {
    try {
      const j = await get('https://fdo.rocketlaunch.live/json/launches/next/5', 10000);
      const L = (j.result || []).map((x) => {
        const loc = `${x.pad?.name || ''} ${x.pad?.location?.name || ''} ${x.pad?.location?.statename || ''} ${x.pad?.location?.country || ''}`, s = site(loc);
        const net = x.t0 ? Date.parse(x.t0) : x.win_open ? Date.parse(x.win_open) : +x.sort_date * 1000;
        return { id: 'rl' + x.id, name: `${x.vehicle?.name || ''} | ${x.missions?.[0]?.name || x.name || ''}`, net, ws: x.win_open ? Date.parse(x.win_open) : null, we: x.win_close ? Date.parse(x.win_close) : null,
          prec: x.t0 ? 'SEC' : x.win_open ? 'MIN' : x.date_str || '', st: x.t0 || x.win_open ? 'Go' : 'TBD', stName: '', prob: null, hold: '', fail: '',
          prov: x.provider?.name || '', provAbbr: '', provType: '', provCC: '', rocket: x.vehicle?.name || '', fam: '',
          mission: x.missions?.[0]?.name || '', mtype: '', orbit: '', orbitName: '', desc: String(x.missions?.[0]?.description || x.launch_description || '').slice(0, 600), agencies: [],
          pad: x.pad?.name || '', loc: x.pad?.location?.name || '', cc: s?.[4] || '', lat: s?.[1] ?? null, lon: s?.[2] ?? null, az: s?.[5] ?? null, vid: '', live: false };
      }).filter((x) => Number.isFinite(x.net));
      if (!L.length) throw new Error('empty');
      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
      return { t: Date.now() / 1000, src: 'rll', note: String(e.message || e), l: L };
    } catch {
      if (mem.launches) { res.setHeader('Cache-Control', 'public, s-maxage=300'); return { ...mem.launches, stale: 1 }; }
      throw e;
    }
  }
}
