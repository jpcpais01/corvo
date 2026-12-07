// CORVO alert engine: the data side of the watch floor (the console draws it, src/corvo/shell.js).
//   · polls the backend every minute: pattern-of-life anomalies, quakes, GNSS degradation + likely jammer sources, big crowds
//   · merges whatever the deep-intel engines push through src/intel/deep/bus.js between polls
//   · severity is CORVO's own calibration (the pattern detector rates many routine bus deviations "high": those are a
//     watch, not an alert). Learning-phase detections are counted apart and never raised.
//   · a NEW red alert "strikes": subscribers get it once (edge flash, chime, sticky card); acknowledging is per browser.
// Events: on('change', fn(alerts)), on('strike', fn(alert)), on('feeds', fn(rows, age)).
import { geo } from '../layers/registry.js';
import { intelAlerts, onIntel } from '../intel/deep/bus.js';
import { feedStats } from '../intel/deep/tracks.js';
import { $t, DP, KILO } from '../i18n/index.js';

export const km = (a, b, c, d) => { const R = 6371, p = Math.PI / 180, x = Math.sin(((c - a) * p) / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(((d - b) * p) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
export const LIS = [38.7223, -9.1393];
// where a far GNSS-interference source is, in words (the known European jamming theatres, then the nearest country)
const REGIONS = [[$t('Kaliningrad (Baltic)'), 54.7, 20.5], [$t('Baltic, off Gotland'), 57.5, 18.8], [$t('Gulf of Finland'), 59.9, 27.0], [$t('Estonia / Latvia'), 57.8, 25.5],
  [$t('Black Sea (Romania / Ukraine)'), 45.0, 30.5], [$t('Black Sea (Turkey)'), 42.0, 34.0], [$t('Thrace (Greece / Bulgaria / Turkey)'), 41.3, 25.0], [$t('Aegean Sea'), 38.5, 25.5],
  [$t('Cyprus / Levant'), 34.6, 34.0], [$t('Poland'), 52.2, 19.0], [$t('North Africa'), 35.0, -3.0], [$t('Iberian Peninsula'), 40.0, -4.0], ['Portugal', 39.5, -8.2], [$t('Atlantic, off Portugal'), 38.5, -13.0]];
export const region = (lat, lon) => { let b = null, bd = 1e9; for (const r of REGIONS) { const d = km(lat, lon, r[1], r[2]); if (d < bd) { bd = d; b = r[0]; } } return bd < 600 ? b : `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`; };
export const STATE = ['NORMAL', $t('WATCH'), $t('ALERT')];
// every kind the console knows: [label, short code]. Deep-intel kinds appear only while their engine reports something.
export const KINDS = {
  ANOMALIA: [$t('Anomalies'), 'ANOM'], GNSS: [$t('GNSS interference'), 'GNSS'], SISMO: [$t('Earthquakes'), $t('QUAK')], MULTIDÃO: [$t('Crowds'), $t('CRWD')],
  EMERGÊNCIA: [$t('Emergency'), 'SOS'], ÓRBITA: [$t('Orbits'), 'ORB'], ENGANO: [$t('Deception'), $t('DCP')], INTENÇÃO: [$t('Intent'), 'INT'], PREVISÃO: [$t('Forecast'), $t('FCST')],
  ATIVIDADE: [$t('Activity'), $t('ACT')], APAGÃO: [$t('Blackouts'), $t('BLK')], SOLO: [$t('Ground'), $t('GRND')], CASCATA: [$t('Cascade'), 'CASC'], RESILIÊNCIA: [$t('Resilience'), 'RES'],
};
export const kindLabel = (k) => KINDS[k]?.[0] || k;
export const kindCode = (k) => KINDS[k]?.[1] || String(k).slice(0, 4);

const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

export function createAlerts() {
  const subs = { change: new Set(), strike: new Set(), feeds: new Set() };
  const emit = (ev, ...a) => { for (const f of subs[ev]) try { f(...a); } catch (e) { console.error(e); } };
  let base = [], tests = [], alerts = [], level = 0, learning = 0, first = true, feedRows = [], cycleAge = null, lastPoll = 0;
  const seenHigh = new Set();
  // acknowledged alerts ("visto"), remembered for a day so a reload doesn't re-raise what the analyst already triaged
  let ack = new Map();
  try { ack = new Map(Object.entries(JSON.parse(read('corvo.ack') || '{}')).filter(([, t]) => Date.now() - t < 864e5)); } catch { /* fresh */ }
  const saveAck = () => store('corvo.ack', JSON.stringify(Object.fromEntries(ack)));

  const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let evData = null, evAt = 0;
  async function poll() {
    if (!evData || Date.now() - evAt > 10 * 60e3) { evAt = Date.now(); get('/api/events').then((d) => { if (d) evData = d; }); }
    const [pat, qk, gn] = await Promise.all([get('/api/events?pattern=now'), get('/api/quakes?days=1&min=2'), get('/api/planes?kind=gnss')]);
    lastPoll = Date.now();
    const A = [];
    learning = 0;
    for (const e of pat?.events || []) {
      if (e.learning) { learning++; continue; }
      const sev = e.sev >= 2 && e.score >= 40 ? 2 : e.sev >= 1 ? 1 : 0;
      A.push({ id: 'p:' + e.id, sev, kind: 'ANOMALIA', title: e.title, where: e.where, why: (e.why || []).slice(0, 2).join(' · '), lat: e.lat, lon: e.lon, t: e.since, layer: 'padroes', score: e.score, src: $t('Patterns (collector)') });
    }
    for (const q of qk?.quakes || []) {
      const d = km(LIS[0], LIS[1], q.lat, q.lon); if (d > 400 || (q.mag ?? 0) < 2.5) continue;
      A.push({ id: 'q:' + (q.id || q.t), sev: q.mag >= 4.5 ? 2 : q.mag >= 3.5 ? 1 : 0, kind: 'SISMO', title: `M${(q.mag ?? 0).toFixed(1)} ${q.place || ''}`.trim(), where: $t`${Math.round(d)} km from {city} · ${q.depth ?? '?'} km deep`, why: (q.srcs || [q.src]).filter(Boolean).join(', '), lat: q.lat, lon: q.lon, t: q.t / 1000, layer: 'sismos', src: 'IPMA · EMSC · USGS' });
    }
    // GPS degraded now within 500 km. NACp 0 alone is "accuracy unknown", what old (v0/v1) transponders always send, so
    // it counts only when readsb saw that aircraft with good GPS before (a[5]). Jamming hits many aircraft in one area at
    // once: the level needs both a count and a share of the aircraft up there now.
    const near500 = (gn?.live || []).filter((a) => km(LIS[0], LIS[1], a[1], a[2]) < 500);
    const deg = near500.filter((a) => a[5] || (a[4] > 0 && a[4] < 8)), share = near500.length ? deg.length / near500.length : 0;
    if (deg.length) A.push({ id: 'g:now', sev: deg.length >= 5 && share >= 0.1 ? 2 : deg.length >= 3 && share >= 0.05 ? 1 : 0, kind: 'GNSS', title: $t`${deg.length} of ${near500.length} aircraft with degraded GPS`, where: deg.slice(0, 4).map((a) => (a[6] || a[0]).trim()).join(' · '), why: $t('ADS-B: NACp 1–7 (accuracy worse than 93 m) or GPS lost after being good'), lat: deg[0][1], lon: deg[0][2], t: gn.t, layer: 'gnss', src: 'ADS-B (adsb.lol)' });
    for (const s of gn?.hist?.sources || []) {
      const d = km(LIS[0], LIS[1], s.lat, s.lon), near = d < 800;
      // a jammer 3,000 km away (Baltic, Black Sea) is context, not a Lisbon alert: watch level, and named by region
      A.push({ id: `g:src:${s.lat},${s.lon}`, sev: near ? (s.conf === 'alta' ? 2 : 1) : 0, kind: 'GNSS', title: $t`Likely GNSS interference: ${region(s.lat, s.lon)}`, where: $t`±${s.rmsKm} km · ${d >= 1000 ? (d / 1000).toFixed(1).replace('.', DP) + KILO : Math.round(d)} km from {city} · confidence ${s.conf}`, why: $t`${s.n} aircraft lost GPS accuracy there in the last 24 h (ADS-B NACp < 8)`, lat: s.lat, lon: s.lon, t: gn.hist.t, layer: 'gnss', src: 'ADS-B NIC/NACp, 24 h' });
    }
    const now = Date.now() / 1000;
    for (const e of evData?.ev || []) if (e.n >= 5000 && e.a - 7200 <= now && e.b + 3600 >= now) {
      const [lat, lon] = geo.toLatLon(e.x, e.y);
      A.push({ id: 'e:' + e.id, sev: e.n >= 30000 ? 1 : 0, kind: 'MULTIDÃO', title: $t`${e.t} · ~${e.n >= 10000 ? Math.round(e.n / 1000) + KILO : e.n} people`, where: e.s, lat, lon, t: e.a, layer: 'pessoas', src: $t('Event calendar + crowd model') });
    }
    base = A;
    // feeds: the pattern engine reports each collector's health (share of expected samples in its last cycle)
    const f = pat?.feeds || {}, h = (v) => (v == null ? -1 : v >= 0.8 ? 2 : v >= 0.3 ? 1 : 0);
    // ADS-B and AIS: what this console itself receives right now (the collector's share only describes its last 15 min,
    // and read "AIS down" for a quarter hour after every collector restart while ships were arriving fine)
    const ts = feedStats(), nowS = Date.now() / 1000;
    const adsb = ts.pErr ? 0 : ts.pAt && nowS - ts.pAt < 90 ? 2 : ts.pAt ? 1 : 1;   // amber until this console's first poll lands
    const aisS = ts.sErr ? 0 : ts.sAt && nowS - ts.sAt < 300 ? (ts.shipSrc === 'collector' ? 2 : 1) : 1;
    cycleAge = pat?.age ?? null;
    feedRows = [
      { k: $t('TRAFFIC'), s: h(f.traffic), v: f.traffic, about: $t('TomTom: road speeds') }, { k: 'CARRIS', s: h(f.carris), v: f.carris, about: $t('Carris: buses and trams (GPS)') },
      { k: 'CMET', s: h(f.cm), v: f.cm, about: 'Carris Metropolitana (GPS)' }, { k: 'ADS-B', s: adsb, v: f.planes, about: $t`Aircraft (adsb.lol, open ADS-B)${ts.pErr ? $t(' · error: ') + ts.pErr : ts.pAt ? $t` · ${ts.planes} aircraft, ${Math.round(nowS - ts.pAt)} s ago` : ''}` },
      { k: 'AIS', s: aisS, v: f.ships, about: $t`Ships on the Tagus (AIS, aisstream.io)${ts.sErr ? $t(' · error: ') + ts.sErr : ts.sAt ? $t` · ${ts.ships} ships · ${ts.shipSrc === 'collector' ? $t('continuous collector') : $t('direct listening (collector stopped)')}${ts.cover?.p50 ? $t` · each moving ship is heard every ~${Math.round(ts.cover.p50 / 60)} min (median)` : ''}` : ''}` }, { k: 'GNSS', s: gn ? (gn.liveOk === false ? 1 : 2) : 0, about: $t('GPS interference from ADS-B') },
      { k: $t('QUAKES'), s: qk ? (typeof qk.status === 'string' && qk.status !== 'ok' ? 1 : 2) : 0, about: 'IPMA · EMSC · USGS' },
    ];
    emit('feeds', feedRows, cycleAge);
    merge(first);
  }
  function merge(quiet) {
    const A = [...tests, ...base, ...intelAlerts()];
    for (const a of A) { a.ack = ack.has(a.id); if (!isFinite(a.lat) && isFinite(a.x)) [a.lat, a.lon] = geo.toLatLon(a.x, a.y); }
    A.sort((a, b) => (a.ack - b.ack) || b.sev - a.sev || (b.t || 0) - (a.t || 0));
    const fresh = A.filter((a) => a.sev >= 2 && !a.ack && !seenHigh.has(a.id));
    fresh.forEach((a) => seenHigh.add(a.id));
    alerts = A;
    level = Math.max(0, ...A.filter((a) => !a.ack).map((a) => a.sev));
    emit('change', alerts);
    if (!quiet && fresh.length) emit('strike', fresh[0]);
    first = false;
  }
  onIntel(() => { if (!first) merge(false); });

  // the chime: two tones, sine, ~0.5 s. Browsers allow sound after the first tap; muting is remembered.
  let muted = read('corvo.mute') === '1', actx = null;
  addEventListener('pointerdown', () => { try { actx ??= new AudioContext(); if (actx.state === 'suspended') actx.resume(); } catch { /* no audio */ } }, { once: true });
  function chime() {
    if (muted || !actx || actx.state !== 'running') return;
    const t0 = actx.currentTime;
    for (const [f, dt] of [[880, 0], [660, 0.16]]) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(0.18, t0 + dt + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.28);
      o.start(t0 + dt); o.stop(t0 + dt + 0.3);
    }
  }

  poll(); setInterval(poll, 60000); setTimeout(poll, 25000);   // (once more when the ADS-B/AIS trackers have had their first poll)
  return {
    on(ev, f) { subs[ev].add(f); return () => subs[ev].delete(f); },
    poll,
    get list() { return alerts; }, get level() { return level; }, get learning() { return learning; },
    get feeds() { return feedRows; }, get cycleAge() { return cycleAge; }, get lastPoll() { return lastPoll; },
    get muted() { return muted; }, setMuted(v) { muted = !!v; store('corvo.mute', muted ? '1' : '0'); },
    chime,
    ack(id, v = true) { if (v) ack.set(id, Date.now()); else ack.delete(id); saveAck(); merge(true); },
    find: (id) => alerts.find((a) => a.id === id),
    // alerts within r km of a point, nearest first (the dossier's "around here")
    near(lat, lon, r = 2) { return alerts.filter((a) => isFinite(a.lat)).map((a) => ({ a, d: km(lat, lon, a.lat, a.lon) })).filter((x) => x.d <= r).sort((x, y) => x.d - y.d); },
    // tests: raise a fake red alert as if a detector had (window.__ops.strike())
    test(a = {}) { const t = { id: 'test:' + Date.now(), sev: 2, kind: 'ANOMALIA', title: $t('Test alert'), where: $t('Baixa · {city}'), why: $t('generated by hand to test the screen'), lat: 38.7107, lon: -9.1366, t: Date.now() / 1000, layer: 'padroes', src: $t('test'), ...a }; tests = [t, ...tests]; merge(false); return t; },
  };
}
