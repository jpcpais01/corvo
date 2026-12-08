// CORVO · Globo intel: what the world shows from orbit. Every layer says where it comes from and how fresh it is.
//
//   Voos notáveis  military aircraft + emergency squawks (7700 emergency, 7600 radio failure, 7500 interference) from the
//                  community ADS-B network (adsb.lol, keyless) via /api/globe?k=air, every 20 s; dead-reckoned in between
//                  (≤ 2 min). Only aircraft that broadcast and are heard: many military flights never are.
//   Navios         AIS from aisstream.io's terrestrial receivers via iLisboa /api/ships?world=1 (a ~10 s global listen, cached
//                  2 min): coastal waters and busy lanes only; open ocean needs satellite AIS (paid). Dead-reckoned ≤ 30 min.
//   Mercados       major indices (Yahoo Finance spark, delayed up to ~15 min), at their exchange; open/closed from each
//                  market's own trading hours.
//   Notícias       GDELT 2.0 event files (every 15 min, last hour): world news coded and geolocated by machine. Clustered
//                  by place; headlines are read from each article's address (GDELT carries no titles), so treat as leads.
//   Cidades, Fronteiras  Natural Earth (static).   Nuvens: NASA GIBS NOAA-20 yesterday.   Luzes: NASA Black Marble 2016.
// Ships and aircraft are GL points (one draw each, glyphs turned to their track on screen); places, markets and news are a
// small pool of HTML labels, decluttered by priority each laid-out frame. Picking is one CPU pass on click.
import * as THREE from 'three';
import { createWorld } from './world.js';
import { createSites } from './sites.js';
import { createSpace } from './space.js';
import { $t, LOC, CITY, localNames } from '../i18n/index.js';

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const D2R = Math.PI / 180;
const CAMEO = { '01': $t('Statement'), '02': $t('Appeal'), '03': $t('Intent to cooperate'), '04': $t('Consultations'), '05': $t('Diplomatic cooperation'), '06': $t('Material cooperation'), '07': $t('Aid'), '08': $t('Concession'), '09': $t('Investigation'), 10: $t('Demand'), 11: $t('Disapproval'), 12: $t('Rejection'), 13: $t('Threat'), 14: $t('Protest'), 15: $t('Show of force'), 16: $t('Severed relations'), 17: $t('Coercion'), 18: $t('Assault'), 19: $t('Fighting'), 20: $t('Mass violence') };
const SQK = { 7700: $t('EMERGENCY'), 7600: $t('RADIO FAILURE'), 7500: $t('UNLAWFUL INTERFERENCE') };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => (n == null || !isFinite(n) ? '—' : n.toLocaleString(LOC, { minimumFractionDigits: d, maximumFractionDigits: d }));
const ago = (t) => { if (!t) return '—'; const s = Math.max(0, Date.now() / 1000 - t); return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`; };
// a great-circle step: from (lat, lon) along a track (°) for d metres
function step(lat, lon, trk, d) {
  const p = lat * D2R, l = lon * D2R, t = trk * D2R, a = d / 6371000;
  const p2 = Math.asin(Math.sin(p) * Math.cos(a) + Math.cos(p) * Math.sin(a) * Math.cos(t));
  const l2 = l + Math.atan2(Math.sin(t) * Math.sin(a) * Math.cos(p), Math.cos(a) - Math.sin(p) * Math.sin(p2));
  return [p2 / D2R, ((l2 / D2R + 540) % 360) - 180];
}

export function createIntel({ frame, gcam, scene, hud, mobile, invalidate, enterCity, flyTo, uniforms, attrib }) {
  const group = new THREE.Group(); group.name = 'globe-intel'; scene.add(group);
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private */ } };
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const world = createWorld({ frame, group, invalidate, esc, fmt, ago });   // world analysis layers + fusion (world.js)
  const sites = createSites({ esc, fmt, ago });   // satellite watch of strategic sites (sites.js)
  const space = createSpace({ frame, gcam, group, invalidate, esc, fmt, ago, home: { lat: 38.7223, lon: -9.1393, name: CITY.name } });   // stage VI: satellites + launches (space.js)
  const L = {
    air: { label: $t('Notable flights'), src: 'ADS-B · adsb.lol', fresh: 'live', def: false, tab: 3 },
    sea: { label: $t('Ships'), src: $t('Terrestrial AIS · aisstream.io'), fresh: 'live', def: false, tab: 3 },
    ...world.layers,
    ...sites.layers,
    mkt: { label: $t('Markets'), src: 'Yahoo Finance', fresh: 'delay', def: true, tab: 5 },
    news: { label: $t('News'), src: 'GDELT 2.0', fresh: '15m', def: true, tab: 5 },
    cities: { label: $t('Cities'), src: 'Natural Earth', fresh: 'static', def: true, tab: 1 },
    borders: { label: $t('Borders'), src: 'Natural Earth', fresh: 'static', def: true, tab: 1 },
    clouds: { label: $t('Clouds'), src: 'NASA GIBS · NOAA-20', fresh: 'day', def: false, tab: 1 },
    lights: { label: $t('Night lights'), src: 'NASA Black Marble', fresh: 'static', def: true, tab: 1 },
    ...space.layers,
  };
  // the globe's stages, like the city's (rail I–V, keys 1–5 while the globe is up): one question each
  const TABS = [
    { n: 'I', label: $t('Overview'), sub: $t('What the world is saying now') },
    { n: 'II', label: $t('Threats'), sub: $t('Conflict, interference, hazards') },
    { n: 'III', label: $t('Movement'), sub: $t('Military, aircraft and ships') },
    { n: 'IV', label: $t('Infrastructure'), sub: $t('Chokepoints, Internet, cables') },
    { n: 'V', label: $t('Markets'), sub: $t('Markets and news') },
    { n: 'VI', label: $t('Space'), sub: $t('Satellites, orbits and launches') },
  ];
  let tab = Math.min(6, Math.max(1, +read('corvo.globe.tab') || 1));
  const saved = JSON.parse(read('corvo.globe.layers') || '{}');
  for (const [k, l] of Object.entries(L)) { l.on = saved[k] ?? l.def; l.st = { state: 'wait', n: 0, t: 0, note: '' }; }

  // ─── HUD skeleton ───
  hud.innerHTML = $t`
    <aside class="gx-panel" aria-label="Globe">
      <header><span class="gx-cap">WORLD</span><h2>Globe</h2><p>Global intelligence in real and near-real time</p><button type="button" class="gx-fold" aria-label="Fold panel"></button><button type="button" class="gx-close" aria-label="Close panel" title="Close"></button></header>
      <div class="gx-body">
        <section class="gx-layers"></section>
        <section class="gx-sec gx-world"></section>
        <section class="gx-sec gx-sites" hidden></section>
        <section class="gx-sec gx-mkt"><h3>Markets <small></small></h3><div class="gx-mkt-rows"></div></section>
        <section class="gx-sec gx-news"><h3>News · latest hour <small></small></h3><ol class="gx-news-rows"></ol></section>
      </div>
      <footer><button type="button" class="gx-pri" data-gx="city"><span>Enter {city}</span><kbd>Esc</kbd></button><small class="gx-src"></small></footer>
    </aside>
    <div class="gx-marks" aria-hidden="true"></div>
    <article class="gx-card" hidden></article>`;
  const panel = hud.querySelector('.gx-panel'), marks = hud.querySelector('.gx-marks'), card = hud.querySelector('.gx-card');
  hud.querySelector('.gx-src').textContent = $t`Sources: ${attrib}; Natural Earth; adsb.lol (ODbL); aisstream.io; GDELT; Yahoo Finance; CelesTrak; The Space Devs.`;
  hud.querySelector('.gx-fold').onclick = () => panel.classList.toggle('folded');
  hud.querySelector('.gx-close').onclick = () => setOpen(false);
  if (mobile) panel.classList.add('folded');
  const FRESH = { live: $t('LIVE'), delay: $t('DELAY ≤15 MIN'), '15m': $t('EVERY 15 MIN'), static: $t('STATIC'), day: $t('YESTERDAY'), ...world.FRESH, ...sites.FRESH, ...space.FRESH };
  function paintLayers() {
    hud.querySelector('.gx-layers').innerHTML = (tab === 1 ? `<h3>${$t('Base map')}</h3>` : '') + Object.entries(L).filter(([, l]) => l.tab === tab).map(([k, l]) => {
      const s = l.st, live = l.fresh === 'live' && s.state === 'ok';
      const fresh = s.state === 'err' ? $t('NO DATA') : s.state === 'wait' ? $t('LOADING') : l.fresh === 'day' && s.note ? s.note : FRESH[l.fresh];
      return `<button type="button" class="gx-l${l.on ? ' on' : ''}" data-l="${k}" aria-pressed="${l.on}" title="${esc(l.src)}${s.note && l.fresh !== 'day' ? ' · ' + esc(s.note) : ''}">
        <i class="gx-box"></i><span class="nm">${esc(l.label)}</span><b class="n">${s.n ? fmt(s.n) : ''}</b>
        <span class="fr ${s.state}">${live ? '<i class="gx-live"></i>' : ''}${esc(fresh)}${s.t && l.fresh !== 'static' && l.fresh !== 'day' ? ` · ${ago(s.t)}` : ''}</span></button>`;
    }).join('');
  }
  hud.querySelector('.gx-layers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    const l = L[b.dataset.l]; l.on = !l.on;
    store('corvo.globe.layers', JSON.stringify(Object.fromEntries(Object.entries(L).map(([k, x]) => [k, x.on]))));
    apply(); paintLayers(); paintSites(); invalidate();
  });
  function apply() {
    airPts.visible = L.air.on; seaPts.visible = L.sea.on; borders.visible = L.borders.on; world.apply(L); space.apply(L);
    const lk = sel ? (sel.layer === 'site' ? 'sites' : sel.layer in world.owner ? world.owner[sel.layer] : sel.layer in space.owner ? space.owner[sel.layer] : sel.layer) : null;
    if (sel && lk && !L[lk]?.on) select(null);
  }

  // ─── geometry helpers ───
  const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Vector3();
  let W = innerWidth, H = innerHeight;
  // scene point → CSS px, or null if behind the Earth / off screen
  function screen(lat, lon, h, out) {
    frame.pos(lat, lon, h, _p);
    _n.copy(_p).sub(frame.center).normalize();
    if (_c.copy(gcam.position).sub(_p).dot(_n) < -1000) return null;   // over the horizon
    _q.copy(_p).project(gcam);
    if (_q.z > 1 || _q.x < -1.15 || _q.x > 1.15 || _q.y < -1.15 || _q.y > 1.15) return null;
    out.x = (_q.x * 0.5 + 0.5) * W; out.y = (-_q.y * 0.5 + 0.5) * H; return out;
  }
  const _ray = new THREE.Raycaster(), _s = new THREE.Sphere();
  function groundAt(x, y) {
    _ray.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, -(y / H) * 2 + 1), gcam);
    _s.center.copy(frame.center); _s.radius = frame.R;
    const hit = _ray.ray.intersectSphere(_s, _p); if (!hit) return null;
    const g = frame.inv(hit); return { lat: g.lat, lon: g.lon };
  }

  // ─── points (aircraft, ships) ───
  function makePoints(name, glyph) {
    const g = new THREE.BufferGeometry();
    const m = new THREE.ShaderMaterial({
      uniforms: { uPx: { value: 1 }, uSize: { value: 14 }, uAspect: { value: 1 }, uSel: { value: -1 }, uFar: { value: 0 } },
      vertexShader: /* glsl */ `
attribute vec3 aDir; attribute float aKind, aId; uniform float uPx, uSize, uAspect, uSel;
varying float vK, vAng, vSel;
void main() {
  vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  vec4 q = projectionMatrix * modelViewMatrix * vec4(position + aDir * 20000., 1.);
  vec2 s = (q.xy / q.w - c.xy / c.w) * vec2(uAspect, 1.);
  vAng = atan(s.x, s.y); vK = aKind; vSel = abs(aId - uSel) < .5 ? 1. : 0.;
  gl_Position = c; gl_PointSize = uSize * uPx * (aKind > 1.5 ? 1.3 : 1.) * (vSel > .5 ? 1.5 : 1.);
}`,
      fragmentShader: /* glsl */ `
varying float vK, vAng, vSel; uniform float uFar;
void main() {
  vec2 c = (gl_PointCoord - .5) * vec2(1., -1.);
  float ca = cos(vAng), sa = sin(vAng);
  vec2 g = vec2(c.x * ca - c.y * sa, c.x * sa + c.y * ca);
  ${glyph}
  // colours: cream (ordinary), amber (military / watch), red (emergency squawk)
  vec3 col = vK > 1.5 ? vec3(1., .231, .231) : vK > .5 ? vec3(1., .69, .125) : vec3(.93, .93, .86);
  if (vSel > .5) col = vec3(.5, .9, 1.);
  // from orbit (uFar → 1) a plain mark with no dark halo, a little transparent: thousands of ships read as traffic lanes,
  // not as a crust along every coast
  float halo = smoothstep(.5, .3, length(c)) * .45 * (1. - uFar);
  if (uFar > .5 && vK < .5 && vSel < .5) ink = smoothstep(.5, .25, length(c));
  if (ink < .02 && halo <= .01) discard;
  gl_FragColor = vec4(mix(vec3(0.), col, min(ink, 1.)), max(ink * (vK < .5 ? 1. - .45 * uFar : 1.), halo));
}`,
      transparent: true, depthWrite: false, depthTest: true,
    });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 8; p.name = name; group.add(p);
    return p;
  }
  // an aircraft: fuselage, swept wings, tail
  const airPts = makePoints('gx-air', `float ink = 0.;
  if (abs(g.x) < .055 && abs(g.y) < .42) ink = 1.;
  if (abs(g.x) < .44 && g.y < .1 - abs(g.x) * .55 && g.y > -.06 - abs(g.x) * .55) ink = 1.;
  if (abs(g.x) < .17 && g.y < -.27 - abs(g.x) * .3 && g.y > -.4) ink = 1.;`);
  // a ship: a pointed hull
  const seaPts = makePoints('gx-sea', `float ink = 0.;
  if (abs(g.x) < .13 * (1. - smoothstep(.05, .42, g.y)) + .001 && abs(g.y) < .4) ink = 1.;
  if (length(g) < .13) ink = 1.;`);
  seaPts.material.uniforms.uSize.value = 9;
  function fill(pts, rows, h) {
    const n = rows.length, pos = new Float32Array(n * 3), dir = new Float32Array(n * 3), kind = new Float32Array(n), id = new Float32Array(n);
    rows.forEach((r, i) => {
      frame.pos(r.lat, r.lon, h(r), _p); pos.set([_p.x, _p.y, _p.z], i * 3);
      const { e, n: nn } = frame.enu(r.lat, r.lon), t = (r.trk ?? 0) * D2R;
      _q.copy(nn).multiplyScalar(Math.cos(t)).addScaledVector(e, Math.sin(t)); dir.set([_q.x, _q.y, _q.z], i * 3);
      kind[i] = r.kind; id[i] = i;
    });
    const g = pts.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1)); g.setAttribute('aId', new THREE.BufferAttribute(id, 1));
    g.setDrawRange(0, n);
  }

  // ─── borders (hairlines) ───
  const borders = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0.3 } }, transparent: true, depthWrite: false,
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform float uA; void main() { gl_FragColor = vec4(vec3(.96, .96, .92) * uA, uA); }',
  }));
  borders.frustumCulled = false; borders.renderOrder = 4; group.add(borders);
  fetch(NE + 'ne_110m_admin_0_boundary_lines_land.geojson').then((r) => r.json()).then((j) => {
    const v = [];
    for (const f of j.features) {
      const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
      for (const ln of lines) for (let i = 1; i < ln.length; i++) {
        // subdivide long segments so they follow the curve
        const [a, b] = [ln[i - 1], ln[i]], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
        for (let s = 0; s < k; s++) {
          frame.pos(a[1] + ((b[1] - a[1]) * s) / k, a[0] + ((b[0] - a[0]) * s) / k, 2500, _p); v.push(_p.x, _p.y, _p.z);
          frame.pos(a[1] + ((b[1] - a[1]) * (s + 1)) / k, a[0] + ((b[0] - a[0]) * (s + 1)) / k, 2500, _p); v.push(_p.x, _p.y, _p.z);
        }
      }
    }
    borders.geometry.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    L.borders.st = { state: 'ok', n: j.features.length, t: 0 }; paintLayers(); invalidate();
  }).catch((e) => { L.borders.st = { state: 'err', n: 0, note: e.message }; paintLayers(); });

  // ─── the coastline (hairline, from orbit: Natural Earth 1:110m is smooth where the relief's land mask would show its
  // steps; below ~2,000 km the mask's own, finer coast takes over in the ground shader) ───
  const coastLn = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color(0.616, 0.698, 0.749) } }, transparent: true, depthWrite: false,
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform float uA; uniform vec3 uC; void main() { gl_FragColor = vec4(uC, uA); }',
  }));
  coastLn.frustumCulled = false; coastLn.renderOrder = 4; coastLn.visible = false; group.add(coastLn);   // (João Dec 7: no outline round the land)
  fetch(NE + 'ne_110m_coastline.geojson').then((r) => r.json()).then((j) => {
    const v = [];
    for (const f of j.features) {
      const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
      for (const ln of lines) for (let i = 1; i < ln.length; i++) {
        const [a, b] = [ln[i - 1], ln[i]], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
        for (let s = 0; s < k; s++) {
          frame.pos(a[1] + ((b[1] - a[1]) * s) / k, a[0] + ((b[0] - a[0]) * s) / k, 1500, _p); v.push(_p.x, _p.y, _p.z);
          frame.pos(a[1] + ((b[1] - a[1]) * (s + 1)) / k, a[0] + ((b[0] - a[0]) * (s + 1)) / k, 1500, _p); v.push(_p.x, _p.y, _p.z);
        }
      }
    }
    coastLn.geometry.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); invalidate();
  }).catch(() => {});

  // ─── data ───
  const D = { cities: [], air: [], sea: [], mkt: [], news: [], airT: 0, seaT: 0 };
  const getJ = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); const j = await r.json(); if (j.error) throw new Error(j.error); return localNames(j); };
  fetch(NE + 'ne_110m_populated_places_simple.geojson').then((r) => r.json()).then((j) => {
    D.cities = j.features.map((f) => { const p = f.properties; return { id: 'c' + p.ne_id, name: p.name, country: p.adm0name, lat: p.latitude, lon: p.longitude, pop: p.pop_max, cap: /capital/.test(p.featurecla) && !/alt/.test(p.featurecla), rank: p.scalerank }; })
      .filter((c) => !(Math.abs(c.lat - 38.72) < 0.3 && Math.abs(c.lon + 9.14) < 0.3));   // (Lisbon has its own marker)
    L.cities.st = { state: 'ok', n: D.cities.length, t: 0 }; paintLayers(); invalidate();
  }).catch((e) => { L.cities.st = { state: 'err', n: 0, note: e.message }; paintLayers(); });
  L.lights.st = { state: 'ok', n: 0, t: 0, note: '' }; L.clouds.st = { state: 'ok', n: 0, t: 0, note: $t`YESTERDAY · ${new Date(Date.now() - 864e5).toISOString().slice(5, 10).split('-').reverse().join('/')}` };

  async function pollAir() {
    try {
      const j = await getJ('/api/globe?k=air');
      D.airT = j.t; D.air = j.a.map((a) => ({ id: 'a' + a[0], hex: a[0], cs: a[1], type: a[2], reg: a[3], lat0: a[4], lon0: a[5], lat: a[4], lon: a[5], alt: a[6], gs: a[7], trk: a[8], sqk: a[9], why: a[10], desc: a[11] || '', seen: a[12] || 0,
        kind: /^7[567]00$/.test(a[9] || '') ? 2 : 1 }));
      L.air.st = { state: 'ok', n: D.air.length, t: j.t, note: $t`${D.air.filter((a) => a.kind === 2).length} in emergency` };
      fill(airPts, D.air, (r) => Math.max(1500, (r.alt > 0 ? r.alt : 0) * 0.3048));
    } catch (e) { L.air.st = { ...L.air.st, state: D.air.length ? 'ok' : 'err', note: e.message }; }
    paintLayers(); invalidate();
  }
  async function pollSea() {
    try {
      const j = await getJ('/api/ships?world=1');
      D.seaT = j.t; D.sea = j.s.map((s) => ({ id: 's' + s[0], mmsi: s[0], name: s[1], type: s[2], lat0: s[3], lon0: s[4], lat: s[3], lon: s[4], sog: s[5], trk: s[6] ?? 0, age: s[7], dest: s[8] || '', kind: s[2] === 35 ? 1 : 0 }));
      L.sea.st = { state: 'ok', n: D.sea.length, t: j.t, note: j.note || '' };
      fill(seaPts, D.sea, () => 400);
    } catch (e) { L.sea.st = { ...L.sea.st, state: D.sea.length ? 'ok' : 'err', note: e.message }; }
    paintLayers(); invalidate();
  }
  async function pollMkt() {
    try { const j = await getJ('/api/globe?k=markets'); D.mkt = j.q; L.mkt.st = { state: 'ok', n: j.q.length, t: j.t }; paintMkt(); }
    catch (e) { L.mkt.st = { ...L.mkt.st, state: D.mkt.length ? 'ok' : 'err', note: e.message }; }
    paintLayers(); invalidate();
  }
  async function pollNews() {
    try { const j = await getJ('/api/globe?k=news'); D.news = j.c.map((c, i) => ({ ...c, id: 'n' + i })); L.news.st = { state: 'ok', n: j.c.length, t: j.t, note: $t`${j.events} events` }; paintNews(); }
    catch (e) { L.news.st = { ...L.news.st, state: D.news.length ? 'ok' : 'err', note: e.message }; }
    paintLayers(); invalidate();
  }
  const polls = [[pollAir, 20000], [pollSea, 120000], [pollMkt, 60000], [pollNews, 300000], ...world.polls, ...space.polls].map(([f, every]) => ({ f, every, at: 0 }));
  let active = false;
  function setActive(v) { active = v; space.setActive(v); if (v) { mountRail(); for (const p of polls) if (Date.now() - p.at > p.every * 0.5) { p.at = Date.now(); p.f(); } } else select(null); }
  setInterval(() => { if (!active) return; for (const p of polls) if (Date.now() - p.at > p.every) { p.at = Date.now(); p.f(); } }, 2000);
  setInterval(() => { if (active) paintLayers(); }, 10000);

  // dead reckoning (aircraft ≤ 2 min, ships ≤ 30 min past their fix)
  let drT = 0;
  function reckon() {
    const now = Date.now() / 1000;
    if (D.air.length && D.airT) {
      const dt = Math.min(120, now - D.airT);
      for (const a of D.air) if (a.gs > 30 && a.trk != null && a.alt !== -1) { const d = a.gs * 0.5144 * (dt + a.seen); [a.lat, a.lon] = step(a.lat0, a.lon0, a.trk, d); }
      fill(airPts, D.air, (r) => Math.max(1500, (r.alt > 0 ? r.alt : 0) * 0.3048));
    }
    if (D.sea.length && D.seaT && ++drT % 4 === 0) {
      const dt = now - D.seaT;
      for (const s of D.sea) if (s.sog > 0.5 && s.sog < 40 && s.trk != null) { const d = s.sog * 0.5144 * Math.min(1800, dt + s.age); [s.lat, s.lon] = step(s.lat0, s.lon0, s.trk, d); }
      fill(seaPts, D.sea, () => 400);
    }
  }
  let rT = 0;
  function update(dt) { const a = update0(dt), b = active && space.update(); return a || b; }
  function update0(dt) {
    if (!active) return false;
    const goal = open ? 1 : 0; let moved = false;
    if (openK !== goal) { openK += (goal - openK) * Math.min(1, dt * 7); if (Math.abs(goal - openK) < 0.002) openK = goal; moved = true; }
    rT += dt;
    if (moved) { if (rT > 1.5) { rT = 0; reckon(); } return true; } if (rT > 1.5) { rT = 0; reckon(); return true; } return false; }

  // ─── side panel: markets, news ───
  function paintMkt() {
    const box = hud.querySelector('.gx-mkt-rows');
    hud.querySelector('.gx-mkt small').textContent = L.mkt.st.t ? ago(L.mkt.st.t) : '';
    box.innerHTML = D.mkt.map((q, i) => `<button type="button" class="gx-row" data-m="${i}"><span class="nm">${esc(q.name)}</span><b>${fmt(q.p, q.p < 100 ? 2 : 0)}</b>
      <span class="ch ${q.c >= 0 ? 'up' : 'dn'}">${q.c >= 0 ? '▲' : '▼'} ${fmt(Math.abs(q.c), 2)}%</span><i class="st ${q.open ? 'open' : ''}">${q.open ? $t('OPEN') : $t('CLOSED')}</i></button>`).join('');
  }
  function paintNews() {
    hud.querySelector('.gx-news small').textContent = L.news.st.t ? ago(L.news.st.t) : '';
    hud.querySelector('.gx-news-rows').innerHTML = D.news.slice(0, 10).map((c) => `<li><button type="button" class="gx-row gx-nrow" data-n="${c.id}">
      <span class="pl">${esc(c.place)}</span><span class="hl">${esc(c.items[0]?.title || CAMEO[c.root] || '')}</span><b>${c.n}</b></button></li>`).join('');
  }
  hud.querySelector('.gx-body').addEventListener('click', (e) => {
    if (sites.onPanel(e)) return;
    const m = e.target.closest('[data-m]'), n = e.target.closest('[data-n]');
    if (m) { const q = D.mkt[+m.dataset.m]; if (q?.lat != null) { flyTo(q.lat, q.lon, 2.2e6); select({ layer: 'mkt', d: q }); } }
    if (n) { const c = D.news.find((x) => x.id === n.dataset.n); if (c) { flyTo(c.lat, c.lon, 1.8e6); select({ layer: 'news', d: c }); } }
  });

  // ─── labels on the globe ───
  const pool = new Map();   // id → element
  const elOf = (id, cls, html) => {
    let el = pool.get(id);
    if (!el) { el = document.createElement('div'); el.className = cls; marks.append(el); pool.set(id, el); el.dataset.id = id; }
    if (el._h !== html) { el.innerHTML = html; el._h = html; el._w = 0; }
    return el;
  };
  let placed = [];   // [{ id, x, y, w, h, hit }]
  const _sp = { x: 0, y: 0 };
  const LIS = { id: 'lisboa', lat: 38.7223, lon: -9.1393 };
  function layout() {
    if (!active) return;
    W = innerWidth; H = innerHeight;
    const range = gcam.position.distanceTo(frame.center) - frame.R;
    const want = [];
    const add = (id, pri, lat, lon, h, cls, html, layer, d, dx = 0, dy = 0) => {
      const s = screen(lat, lon, h, _sp); if (!s) return;
      want.push({ id, pri, x: s.x + dx, y: s.y + dy, cls, html, layer, d });
    };
    const addXY = (id, pri, x, y, cls, html, layer, d, dx = 0, dy = 0) => want.push({ id, pri, x: x + dx, y: y + dy, cls, html, layer, d });
    add(LIS.id, 1e12, LIS.lat, LIS.lon, 0, 'gx-mk gx-lis', $t`<i></i><b>{CITY}</b><small>ENTER THE 3D CITY</small>`, 'lisboa', LIS);
    world.labels(add, range, L);
    sites.labels(add, range, L);
    space.labels(add, addXY, range);
    if (L.news.on) for (const c of D.news) {
      const big = c.score > 12 || c.conflict;
      add(c.id, 3e6 + c.score * 1e4, c.lat, c.lon, 0, `gx-mk gx-news${c.conflict ? ' amb' : ''}${big ? ' big' : ''}`,
        `<i style="--s:${Math.round(10 + Math.min(26, Math.sqrt(c.score) * 4))}px"></i>${range < 9e6 || c.score > 25 ? `<span><b>${esc(c.place)}</b>${esc(c.items[0]?.title || CAMEO[c.root] || '')}</span>` : ''}`, 'news', c);
    }
    if (L.mkt.on) for (const q of D.mkt) if (q.lat != null) add('m' + q.s, 5e6, q.lat, q.lon, 0, `gx-mk gx-mkt-m ${q.c >= 0 ? 'up' : 'dn'}`,
      `<b>${esc(q.short || q.name)}</b><span>${q.c >= 0 ? '▲' : '▼'}${fmt(Math.abs(q.c), 2)}%</span>`, 'mkt', q, 0, -18);
    if (L.cities.on) {
      const minPop = range > 1.5e7 ? 9e6 : range > 8e6 ? 4e6 : range > 3e6 ? 1.5e6 : 0;
      for (const c of D.cities) if (c.pop >= minPop || (c.cap && c.pop > 3e5 && range < 8e6)) add(c.id, c.pop / 10 + (c.cap && c.pop > 5e5 ? 1e6 : 0), c.lat, c.lon, 0, `gx-mk gx-city${c.cap ? ' cap' : ''}`, `<i></i><span>${esc(c.name)}</span>`, 'cities', c);
    }
    if (sel && (sel.layer === 'air' || sel.layer === 'sea')) {
      const d = sel.d; add('sel', 2e12, d.lat, d.lon, sel.layer === 'air' ? Math.max(1500, (d.alt > 0 ? d.alt : 0) * 0.3048) : 400, 'gx-mk gx-tag', `<b>${esc(sel.layer === 'air' ? d.cs || d.hex : d.name || d.mmsi)}</b>`, sel.layer, d, 14, -14);
    }
    want.sort((a, b) => b.pri - a.pri);
    placed = []; const seen = new Set();
    for (const w of want) {
      const el = elOf(w.id, w.cls, w.html);
      if (el.className !== w.cls) el.className = w.cls;
      if (!el._w) { el.style.display = ''; el._w = el.offsetWidth || 60; el._hh = el.offsetHeight || 16; }
      const r = { x: w.x - 6, y: w.y - el._hh / 2, w: el._w, h: el._hh };
      if (w.id !== LIS.id && w.id !== 'sel' && placed.some((p) => r.x < p.x + p.w + 4 && r.x + r.w + 4 > p.x && r.y < p.y + p.h + 2 && r.y + r.h + 2 > p.y)) continue;
      placed.push({ ...r, id: w.id, layer: w.layer, d: w.d, cx: w.x, cy: w.y });
      el.style.transform = `translate3d(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px, 0)`; el.style.display = '';
      el.classList.toggle('sel', !!sel && sel.d === w.d);
      seen.add(w.id);
    }
    for (const [id, el] of pool) if (!seen.has(id)) { if (el.style.display !== 'none') el.style.display = 'none'; if (pool.size > 400 && !want.some((w) => w.id === id)) { el.remove(); pool.delete(id); } }
  }

  // ─── picking ───
  function pickAt(x, y) {
    // labels first (their whole plate), then aircraft, then ships
    for (let i = placed.length - 1; i >= 0; i--) {
      const p = placed[i], m = p.layer === 'lisboa' ? 0 : 4;   // (Lisbon takes you down to the city: only a click on its own plate)
      if (x >= p.x - m && x <= p.x + p.w + m && y >= p.y - m && y <= p.y + p.h + m) return p;
    }
    let best = null, bd = 13 * 13;
    const scan = (rows, layer, h) => { for (const r of rows) { const s = screen(r.lat, r.lon, h(r), _sp); if (!s) continue; const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = { layer, d: r }; } } };
    if (L.air.on) scan(D.air, 'air', (r) => Math.max(1500, (r.alt > 0 ? r.alt : 0) * 0.3048));
    if (!best && L.sea.on) scan(D.sea, 'sea', () => 400);
    return best || space.pick(x, y) || world.pick(x, y, screen, groundAt, L);
  }
  function click(x, y) {
    const p = pickAt(x, y);
    if (!p) { select(null); return; }
    if (p.layer === 'lisboa') { enterCity(); return; }
    select({ layer: p.layer, d: p.d });
  }
  let hovering = false;
  function hover(x, y) { const p = pickAt(x, y); const h = !!p; if (h !== hovering) { hovering = h; document.querySelector('.gx-input')?.classList.toggle('hot', h); } }

  // ─── the card ───
  let sel = null;
  const row = (k, v) => (v == null || v === '' ? '' : `<div class="kv"><span>${k}</span><b>${v}</b></div>`);
  const badge = (l) => { const s = L[l].st; return `<span class="gx-badge ${L[l].fresh}">${L[l].fresh === 'live' ? '<i class="gx-live"></i>' : ''}${FRESH[L[l].fresh]}${s.t ? ` · ${ago(s.t)}` : ''}</span>`; };
  function select(s) {
    sel = s; space.onSelect(s);
    airPts.material.uniforms.uSel.value = s?.layer === 'air' ? D.air.indexOf(s.d) : -1;
    seaPts.material.uniforms.uSel.value = s?.layer === 'sea' ? D.sea.indexOf(s.d) : -1;
    if (!s) { card.hidden = true; invalidate(); return; }
    const d = s.d; let h = '';
    if (s.layer === 'air') {
      const em = SQK[d.sqk];
      h = $t`<header><span class="gx-cap">${em ? 'SQUAWK ' + d.sqk : $t('MILITARY AIRCRAFT')}</span><h3>${esc(d.cs || d.hex.toUpperCase())}</h3>${badge('air')}</header>
        ${em ? `<p class="gx-alert">${em}</p>` : ''}
        ${row($t('Type'), esc(d.desc || d.type))}${row($t('Registration'), esc(d.reg))}${row('ICAO 24', esc(d.hex.toUpperCase()))}
        ${row('Altitude', d.alt === -1 ? $t('on the ground') : d.alt != null ? `${fmt(d.alt)} ft` : '—')}${row($t('Speed'), d.gs != null ? `${fmt(d.gs)} kt` : '—')}${row($t('Heading'), d.trk != null ? `${fmt(d.trk)}°` : '—')}
        ${row($t('Position'), `${d.lat.toFixed(3)}, ${d.lon.toFixed(3)}`)}${row($t('Reason'), esc(String(d.why || '').split(' · ').map((x) => $t(x)).join(' · ')))}
        <p class="gx-note">Position estimated between readings (heading and speed). Only aircraft that transmit ADS-B/MLAT and are heard by the community network appear.</p>`;
    } else if (s.layer === 'sea') {
      h = $t`<header><span class="gx-cap">SHIP · AIS</span><h3>${esc(d.name || 'MMSI ' + d.mmsi)}</h3>${badge('sea')}</header>
        ${row('MMSI', d.mmsi)}${row($t('Type'), esc(shipType(d.type)))}${row($t('Speed'), d.sog != null ? `${fmt(d.sog, 1)} kn` : '—')}${row($t('Heading'), d.trk != null ? `${fmt(d.trk)}°` : '—')}
        ${row($t('Destination'), esc(d.dest))}${row($t('Last position'), $t`${ago(Date.now() / 1000 - d.age - (Date.now() / 1000 - D.seaT))} ago`)}
        <p class="gx-note">Terrestrial AIS: coastal waters and routes near receivers only. Position estimated between readings.</p>`;
    } else if (s.layer === 'mkt') {
      const sp = d.spark || [], lo = Math.min(...sp), hi = Math.max(...sp);
      const path = sp.length > 1 ? sp.map((v, i) => `${((i / (sp.length - 1)) * 300).toFixed(1)},${(46 - ((v - lo) / Math.max(1e-9, hi - lo)) * 42).toFixed(1)}`).join(' ') : '';
      h = $t`<header><span class="gx-cap">INDEX · ${esc(d.place || '')}</span><h3>${esc(d.name)}</h3>${badge('mkt')}</header>
        <div class="gx-big ${d.c >= 0 ? 'up' : 'dn'}"><b>${fmt(d.p, 2)}</b><span>${d.c >= 0 ? '▲' : '▼'} ${fmt(Math.abs(d.c), 2)}%</span></div>
        ${path ? `<svg class="gx-spark" viewBox="0 0 300 48" preserveAspectRatio="none"><polyline points="${path}"/></svg>` : ''}
        ${row($t('Previous close'), fmt(d.prev, 2))}${row($t('Market'), d.open ? $t('open') : $t('closed'))}${row($t('Last quote'), d.t ? new Date(d.t * 1000).toLocaleString(LOC, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '—')}${row($t('Currency'), esc(d.cur))}
        <p class="gx-note">Yahoo Finance; quotes delayed up to ~15 min.</p>`;
    } else if (s.layer === 'news') {
      h = $t`<header><span class="gx-cap">NEWS · ${esc(CAMEO[d.root] || $t('EVENT'))}</span><h3>${esc(d.place)}</h3>${badge('news')}</header>
        ${row($t('Articles (1 h)'), d.n)}${row($t('Mentions'), fmt(d.mentions))}${row($t('Mean tone'), fmt(d.tone, 1))}
        <ol class="gx-heads">${d.items.map((it) => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title || (CAMEO[it.root] || $t('Article')) + ' · ' + it.host)}</a><small>${esc(it.host)} · ${esc(CAMEO[it.root] || '')}</small></li>`).join('')}</ol>
        <p class="gx-note">GDELT: news coded and geolocated by machine; headlines read from the article's address. Leads, not confirmed facts.</p>`;
    } else if (s.layer === 'site') {
      h = sites.card(s, row, badge);
    } else if (world.card(s, row, badge)) {
      h = world.card(s, row, badge);
    } else if (space.card(s, row, badge)) {
      h = space.card(s, row, badge);
    } else if (s.layer === 'cities') {
      h = `<header><span class="gx-cap">${d.cap ? 'CAPITAL' : $t('CITY')}</span><h3>${esc(d.name)}</h3></header>${row($t('Country'), esc(d.country))}${row($t('Population (urban area)'), fmt(d.pop))}${row($t('Coordinates'), `${d.lat.toFixed(2)}, ${d.lon.toFixed(2)}`)}`;
    }
    card.innerHTML = h + $t`<footer><button type="button" class="gx-go">Centre</button><button type="button" class="gx-x">Close</button></footer>`;
    card.hidden = false; card.classList.toggle('gs-wide', s.layer === 'site');
    card.querySelector('.gx-x').onclick = () => select(null);
    card.querySelector('.gx-go').onclick = () => flyTo(d.lat, d.lon, s.layer === 'air' || s.layer === 'sea' ? 9e5 : s.layer === 'site' ? Math.max(6e4, d.r * 4.5e4) : 2e6);
    if (s.layer === 'site') sites.after(card);
    invalidate();
  }
  const shipType = (t) => (t >= 70 && t < 80 ? $t('Cargo') : t >= 80 && t < 90 ? $t('Tanker') : t >= 60 && t < 70 ? $t('Passenger') : t === 30 ? $t('Fishing') : t === 35 ? $t('Military') : t === 36 ? $t('Sailing') : t === 37 ? $t('Pleasure craft') : t === 52 ? $t('Tug') : t === 55 ? $t('Authority') : t >= 40 && t < 50 ? $t('High speed') : t ? $t`AIS type ${t}` : '—');

  function beforeRender() {
    const pr = gcam.userData.pr || 1;
    for (const p of [airPts, seaPts]) { p.material.uniforms.uPx.value = Math.min(2, devicePixelRatio || 1); p.material.uniforms.uAspect.value = gcam.aspect; }
    const range = gcam.position.distanceTo(frame.center) - frame.R;
    const far = Math.min(1, Math.max(0, (range - 2.5e6) / 5e6));
    seaPts.material.uniforms.uSize.value = 11 - 7.5 * far; seaPts.material.uniforms.uFar.value = far; airPts.material.uniforms.uFar.value = far * 0.6;
    airPts.material.uniforms.uSize.value = range > 1.2e7 ? 12 : 15;
    borders.material.uniforms.uA.value = 0.32 * (1 - Math.min(1, Math.max(0, (8e5 - range) / 6e5)) * 0.6);
    const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    coastLn.material.uniforms.uA.value = (uniforms.uTac.value > 0.5 ? 0.75 : 0.3) * sst(1.2e6, 3e6, range);
    world.beforeRender(range);
    space.beforeRender(range, uniforms.uSun?.value);
    void pr;
  }

  world.bind({
    setState: (k, st) => { L[k].st = { ...L[k].st, ...st }; paintLayers(); },
    select: (x) => select(x), flyTo: (...a) => flyTo(...a), cities: () => D.cities,
  });
  world.mount(hud.querySelector('.gx-world'));
  card.addEventListener('click', (e) => sites.onCard(e));
  const sitesBox = hud.querySelector('.gx-sites');
  const paintSites = () => { sitesBox.hidden = tab !== 4 || !L.sites.on; if (!sitesBox.hidden) sitesBox.innerHTML = sites.panel(); };
  sites.bind({
    setState: (k, st) => { L[k].st = { ...L[k].st, ...st }; paintLayers(); paintSites(); },
    select: (x) => select(x), flyTo: (...a) => flyTo(...a), get selected() { return sel; },
  });
  { const sec = document.createElement('section'); sec.className = 'gx-sec gx-world gx-world-space'; sec.hidden = true; hud.querySelector('.gx-world').after(sec);
    space.bind({ setState: (k, st) => { L[k].st = { ...L[k].st, ...st }; paintLayers(); }, select: (x) => select(x), flyTo: (...a) => flyTo(...a), get selected() { return sel; },
      centre: () => groundAt((freeLeft() + innerWidth) / 2, innerHeight / 2) });
    space.mount(sec); }
  // the panel closes and opens like the city's stages: click (or key) the open stage again, or the panel's ✕. The globe
  // recentres in the free space as it slides (index.js freeArea reads freeLeft(), animated in update()).
  let open = read('corvo.globe.open') !== '0', openK = open ? 1 : 0;
  function setOpen(v) {
    open = v; store('corvo.globe.open', v ? '1' : '0'); panel.classList.toggle('closed', !v);
    for (const b of document.querySelectorAll('.gx-stage')) b.setAttribute('aria-current', String(v && +b.dataset.t === tab));
    invalidate();
  }
  const toggleTab = (t) => (t === tab && open ? setOpen(false) : (setTab(t), setOpen(true)));
  function freeLeft() {   // CSS px from the left edge to where the free part of the screen starts
    const rail = document.querySelector('.cx-rail')?.getBoundingClientRect().right || 0;
    return rail + (panel.offsetWidth || 0) * openK;
  }
  function setTab(t) {
    tab = t; store('corvo.globe.tab', String(t)); panel.dataset.tab = t;
    const T = TABS[t - 1];
    panel.querySelector('header .gx-cap').textContent = `${$t('WORLD')} · ${T.n}`;
    panel.querySelector('header h2').textContent = T.label; panel.querySelector('header p').textContent = T.sub;
    panel.querySelector('.gx-body').scrollTop = 0;
    for (const b of document.querySelectorAll('.gx-stage')) b.setAttribute('aria-current', String(+b.dataset.t === t));
    world.setTab(t); space.setTab(t); paintLayers(); paintSites(); panel.classList.remove('folded');
  }
  // the stages sit in the console's rail (the city's own stages step aside while the globe is up)
  function mountRail() {
    const rail = document.querySelector('.cx-rail'); if (!rail || rail.querySelector('.gx-stages')) return;
    const nav = document.createElement('div'); nav.className = 'gx-stages'; nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', $t('World stages'));
    nav.innerHTML = TABS.map((T, i) => `<button type="button" class="gx-stage" data-t="${i + 1}" title="${esc(T.label)} (${i + 1})" aria-current="${i + 1 === tab}"><span class="n">${T.n}</span><span class="l">${esc(T.label)}</span></button>`).join('');
    nav.addEventListener('click', (e) => { const b = e.target.closest('.gx-stage'); if (b) toggleTab(+b.dataset.t); });
    rail.prepend(nav);
  }
  // keys 1–5 belong to the globe while it is up (capture: before the console's own stage keys)
  addEventListener('keydown', (e) => {
    if (!active || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    if (/^[1-6]$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); toggleTab(+e.key); }
  }, true);
  addEventListener('corvo:globe-tab', (e) => { if (active) { setTab(e.detail || 1); setOpen(true); } });
  mountRail(); setTab(tab); setOpen(open);
  paintLayers(); apply();
  return { setActive, update, farExtra: space.farExtra, freeLeft, get panelOpen() { return open; }, layout, click, hover, select, groundAt, beforeRender, get selected() { return sel; }, data: D, layers: L, world };
}
