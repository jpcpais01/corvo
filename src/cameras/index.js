// Câmaras: public road and city cameras pinned where they stand, with what they see.
// Data: /api/cameras (Lusoponte bridges, Brisa A1/A2 via Via Verde, Windy webcams when a key is set) — every image is the
// operator's own URL, shown as published and credited, never stored here.
// Map: an amber pin per road camera (violet for city/beach webcams, grey when the picture has been frozen for 15+ min),
// and for cameras whose direction is known a soft wedge on the ground showing which way they look.
// Hover (desktop) peeks at the latest picture beside the pin; a tap opens the card, which reloads the picture as often
// as the operator refreshes it (Lusoponte and Brisa: every minute) and can go full screen.
import * as THREE from 'three';
import { createBeacons } from '../live/beacons.js';
import { registerLayer, setLayer } from '../layers/registry.js';
import { claimTap, tapClaimed, setProbe } from '../pick.js';
import { createLive3D } from './live3d.js';
import { createTrackSim, SENSOR } from './sim.js';
import { $t, CITY, LOC } from '../i18n/index.js';

const R_PIN = 60000, R_CONE = 9000;   // m from the camera
const COL = { road: new THREE.Color(0xf0a020), city: new THREE.Color(0x7c4dd8), track: new THREE.Color(0x7fe7ff), stale: new THREE.Color(0x9a948c), hover: new THREE.Color(0xffffff) };
const CONE_LEN = 170, CONE_HALF = (26 * Math.PI) / 180, SEG = 10;
const OPS = { lusoponte: 'Lusoponte', brisa: 'Brisa', windy: 'Windy', youtube: 'YouTube', corvo: 'CORVO' };

export function initCameras({ renderer, scene, camera, controls, canvas, live, mobile = false, invalidate = () => {} }) {
  const ground = live.ground;
  // live 3D (cameras with a solved pose): the picture painted onto the city, vehicles/people as 3D stand-ins
  const l3d = renderer && controls ? createLive3D({ renderer, scene, camera, controls, ground, mobile, invalidate }) : null;
  let l3dOn = true, l3dBusy = false;
  // tracking demo at Martim Moniz (simulated tracks on the real street graph; see sim.js)
  const sim = createTrackSim({ scene, ground });
  let simBusy = false, simPaint = 0;
  const TRACK_CAM = { id: 'trk-mm', name: 'Martim Moniz', src: 'corvo', place: 'Rua da Palma', x: SENSOR.x, y: SENSOR.y, lat: SENSOR.lat, lon: SENSOR.lon, head: SENSOR.head, look: 'Martim Moniz', status: 'live', every: 0, img: null, sim: true };
  if (l3d) l3d.onChange = () => { const el = card.querySelector('.cam-3d .st'); if (el) el.innerHTML = l3dLine(); const b = card.querySelector('.cam-3d .from'); if (b) b.disabled = l3d.status.state !== 'live'; };
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const pins = createBeacons(600, { size: 13, lift: 9 });
  group.add(pins.obj);

  // view wedges: one dynamic mesh, apex at the camera, fading out along the view
  const MAXC = 120, VPC = SEG + 2;
  const cg = new THREE.BufferGeometry();
  const cpos = new Float32Array(MAXC * VPC * 3), ca = new Float32Array(MAXC * VPC), cidx = [];
  for (let c = 0; c < MAXC; c++) for (let s = 0; s < SEG; s++) cidx.push(c * VPC, c * VPC + 1 + s, c * VPC + 2 + s);
  cg.setIndex(cidx);
  cg.setAttribute('position', new THREE.BufferAttribute(cpos, 3).setUsage(THREE.DynamicDrawUsage));
  cg.setAttribute('aA', new THREE.BufferAttribute(ca, 1).setUsage(THREE.DynamicDrawUsage));
  cg.setDrawRange(0, 0);
  const coneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    uniforms: { uCol: { value: new THREE.Color(0xffb02e) } },
    vertexShader: 'attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform vec3 uCol; varying float vA; void main(){ gl_FragColor = vec4(uCol, vA); }',
  });
  const cones = new THREE.Mesh(cg, coneMat); cones.frustumCulled = false; cones.renderOrder = 11; group.add(cones);

  let on = false, data = null, loadedAt = 0, loading = null, err = '';
  let hover = null, selected = null, lastCam = new THREE.Vector3(1e9, 0, 0), placedV = -1;
  const vis = [];

  function load(force = false) {
    if (!force && data && Date.now() - loadedAt < 5 * 60e3) return Promise.resolve(data);
    return (loading ||= fetch('/api/cameras').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((d) => {
      const keep = selected?.id;
      data = d; loadedAt = Date.now(); err = '';
      for (const c of d.cams) c.at = d.t;   // ages are as of the listing
      if (!d.cams.some((c) => c.id === TRACK_CAM.id)) d.cams.push(Object.assign(TRACK_CAM, { at: d.t }));
      if (keep) { const s = d.cams.find((c) => c.id === keep); if (s) { selected = s; renderCard(); } }
      lastCam.set(1e9, 0, 0); handle.refresh();
      return d;
    }).catch((e) => { err = $t('no connection to the camera list'); if (!data) { const t = Date.now() / 1000; data = { cams: [Object.assign(TRACK_CAM, { at: t })], t, sources: {} }; } handle.refresh(); return data; }).finally(() => { loading = null; }));
  }
  const kind = (c) => (c.sim ? 'track' : (c.src === 'windy' && !c.traffic) || c.src === 'youtube' ? 'city' : 'road');
  const colour = (c) => (c === hover || c === selected ? COL.hover : c.status === 'stale' || c.status === 'down' ? COL.stale : COL[kind(c)]);

  function place() {
    if (!data) return;
    const cx = camera.position.x, cy = -camera.position.z, ch = Math.max(0, camera.position.y - ground.at(cx, cy));
    vis.length = 0; pins.begin();
    let nc = 0;
    for (const c of data.cams) {
      const d = Math.hypot(c.x - cx, c.y - cy, ch);
      if (d > R_PIN) continue;
      const z = ground.at(c.x, c.y);
      vis.push({ c, z });
      const lit = c === hover || c === selected;
      pins.push(c.x, z, -c.y, colour(c), lit ? 1.45 : 1);
      if (c.head == null || nc >= MAXC || (d > R_CONE && !lit)) continue;
      // wedge: compass heading → plan angle (x east, y north)
      const a0 = ((90 - c.head) * Math.PI) / 180, L = CONE_LEN * (lit ? 1.25 : 1), base = nc * VPC;
      const zc = z + 1.2, alpha = (lit ? 0.5 : 0.3) * (c.status === 'stale' || c.status === 'down' ? 0.5 : 1);
      cpos.set([c.x, zc, -c.y], base * 3); ca[base] = alpha;
      for (let s = 0; s <= SEG; s++) {
        const a = a0 - CONE_HALF + (2 * CONE_HALF * s) / SEG, px = c.x + Math.cos(a) * L, py = c.y + Math.sin(a) * L;
        cpos.set([px, Math.max(zc, ground.at(px, py) + 1.2), -py], (base + 1 + s) * 3); ca[base + 1 + s] = 0;
      }
      nc++;
    }
    pins.end();
    cg.setDrawRange(0, nc * SEG * 3);
    cg.attributes.position.needsUpdate = true; cg.attributes.aA.needsUpdate = true;
    lastCam.copy(camera.position); placedV = ground.version;
  }

  // ─── picking ───
  const v3 = new THREE.Vector3();
  function screen(e) {
    const r = canvas.getBoundingClientRect();
    v3.set(e.c.x, e.z + 9, -e.c.y).project(camera);
    if (v3.z > 1) return null;
    return [r.left + ((v3.x + 1) / 2) * r.width, r.top + ((1 - v3.y) / 2) * r.height];
  }
  function pick(x, y, touch) {
    if (!on || !vis.length) return null;
    let best = null, bd = touch ? 30 : 20;
    for (const e of vis) { const s = screen(e); if (!s) continue; const d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = e.c; } }
    return best;
  }
  setProbe('camera', (x, y) => pick(x, y, false));
  const blocked = () => live.following || document.body.classList.contains('driving');
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !on || e.buttons) return;
    const c = blocked() ? null : pick(e.clientX, e.clientY, false);
    if (c !== hover) { hover = c; canvas.style.cursor = c ? 'pointer' : ''; place(); invalidate(); }
    peekAt(c, e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerleave', () => peekAt(null));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || e.timeStamp - down.t > 450) return;
    if (!on || tapClaimed() || blocked()) return;
    const c = pick(e.clientX, e.clientY, e.pointerType === 'touch');
    if (c) { claimTap('camera'); open(c); } else if (selected) close();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!lightbox.hidden) shut(); else if (selected) close(); } });

  // ─── image URLs: the operator's own, with a bucket so a reload asks for the newest picture ───
  const fresh = (c) => (c.src === 'windy' ? c.img : `${c.img}${c.img.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / (c.every * 1000 / 2))}`);

  // ─── hover peek (desktop) ───
  const peek = document.createElement('div'); peek.className = 'cam-peek'; peek.hidden = true;
  peek.innerHTML = '<img alt=""><b></b>'; document.body.appendChild(peek);
  function peekAt(c, x, y) {
    if (!c || mobile || c === selected) { peek.hidden = true; return; }
    const img = peek.querySelector('img');
    if (peek.dataset.id !== c.id) { peek.dataset.id = c.id; img.src = c.img ? fresh(c) : ''; peek.querySelector('b').textContent = c.name; }
    peek.hidden = false;
    const w = 240, left = x + 18 + w > innerWidth ? x - 18 - w : x + 18;
    peek.style.left = `${left}px`; peek.style.top = `${Math.max(8, Math.min(innerHeight - 180, y - 70))}px`;
  }

  // ─── card ───
  const card = document.createElement('aside');
  card.className = 'st-card cam-card'; card.hidden = true; card.setAttribute('aria-live', 'polite');
  document.body.appendChild(card);
  const lightbox = document.createElement('div'); lightbox.className = 'cam-full'; lightbox.hidden = true;
  lightbox.innerHTML = $t('<img alt=""><p></p><button type="button" aria-label="Close">×</button>');
  document.body.appendChild(lightbox);
  const shut = () => { lightbox.hidden = true; };
  lightbox.onclick = shut;

  let tick = 0, shownAt = 0, playing = false;
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const clock = (ms) => new Date(ms).toLocaleTimeString(LOC, { timeZone: CITY.tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const ago = (s) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 2 * 86400 ? `${Math.round(s / 3600)} h` : $t`${Math.round(s / 86400)} days`);
  const DIRS = [$t('north'), $t('northeast'), $t('east'), $t('southeast'), $t('south'), $t('southwest'), $t('west'), $t('northwest')];
  const camIcon = '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/></svg>';

  const cadence = (c) => (!c.every || c.every <= 75 ? $t('new picture every minute') : $t`new picture every ~${Math.round(c.every / 60)} min`);
  function statusLine(c) {
    const now = Date.now() / 1000, age0 = c.age == null ? null : c.age + (now - c.at);
    if (c.status === 'down') return $t('<span class="cam-st down">no picture</span> the operator isn\'t serving this camera right now');
    if (c.status === 'stale') return $t`<span class="cam-st stale">stalled</span> the last picture is ${ago(age0)} old`;
    if (c.src === 'windy') return `<span class="cam-st live"><i></i>${c.player ? $t('live') : 'recente'}</span>${age0 != null ? $t` picture from ${ago(age0)} ago` : ''}`;
    if (c.status === 'unchecked' && !shownAt) return $t`<span class="cam-st">connecting…</span> ${cadence(c)}`;
    return $t`<span class="cam-st live"><i></i>live</span> ${cadence(c)}${shownAt ? $t` · loaded at ${clock(shownAt)}` : ''}`;
  }

  function renderCard() {
    const c = selected; if (!c) return;
    if (c.sim) return renderTrackCard(c);
    const meta = [OPS[c.src], c.road, c.place].filter(Boolean).join(' · ');
    const dir = c.head != null ? $t`Facing ${DIRS[Math.round(c.head / 45) % 8]}${c.look ? ` (${esc(c.look)})` : ''}` : c.src !== 'windy' ? $t('Direction not published: it may rotate') : '';
    const media = c.src === 'windy' && playing && c.player
      ? `<div class="cam-media play"><iframe src="${esc(c.player)}" title="${esc(c.name)}" allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe></div>`
      : c.img ? `<div class="cam-media"><img src="${esc(fresh(c))}" alt="${esc(c.name)}"><span class="cam-load"></span>${c.src === 'windy' && c.player ? $t('<button type="button" class="cam-play">▶ Watch live</button>') : $t('<button type="button" class="cam-zoom" aria-label="Full screen">⤢</button>')}</div>`
      : $t('<div class="cam-media none">no picture</div>');
    const credit = c.src === 'windy'
      ? `Webcams provided by <a href="https://www.windy.com/" target="_blank" rel="noopener">windy.com</a> — <a href="https://www.windy.com/webcams/add" target="_blank" rel="noopener">add a webcam</a>`
      : $t`Picture from <a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.credit)}</a>, as published${c.approx ? $t(' · approximate position') : ''}`;
    card.innerHTML = $t`<header><b class="ic cam ${kind(c)}">${camIcon}</b><div><b class="ti">${esc(c.name)}</b><small>${esc(meta)}</small></div></header><button type="button" class="x" aria-label="Close">×</button>
      ${media}<p class="cam-line">${statusLine(c)}</p>${dir ? `<p class="cam-line dim">${dir}</p>` : ''}${l3dBlock(c)}<p class="src">${credit}</p>`;
    card.querySelector('.x').onclick = close;
    const img = card.querySelector('.cam-media img');
    if (img) {
      const box = img.parentElement;
      img.onload = () => { box.classList.add('ok'); shownAt = Date.now(); const l = card.querySelector('.cam-line'); if (l) l.innerHTML = statusLine(c); };
      img.onerror = () => { box.classList.add('err'); const l = card.querySelector('.cam-line'); if (l) l.innerHTML = $t('<span class="cam-st down">no picture</span> the operator isn\'t serving this camera right now'); };
      const wrap = c.src === 'windy' ? null : () => { lightbox.querySelector('img').src = img.src; lightbox.querySelector('p').textContent = `${c.name} · ${OPS[c.src]}`; lightbox.hidden = false; };
      if (wrap) { img.onclick = wrap; box.querySelector('.cam-zoom').onclick = wrap; }
      else img.onclick = () => window.open(c.link, '_blank', 'noopener');   // Windy terms: every image links to their page
    }
    const pb = card.querySelector('.cam-play'); if (pb) pb.onclick = () => { playing = true; renderCard(); };
    const tg = card.querySelector('.cam-3d .tg');
    if (tg) tg.onclick = () => { l3dOn = !l3dOn; tg.setAttribute('aria-pressed', l3dOn); if (l3dOn) l3d.attach(c, c.every || 60); else l3d.detach(); const el = card.querySelector('.cam-3d .st'); if (el) el.innerHTML = l3dLine(); invalidate(); };
    const fb = card.querySelector('.cam-3d .from'); if (fb) fb.onclick = () => { if (l3d.viewing) l3d.leaveView(); else l3d.viewFrom(); fb.textContent = l3d.viewing ? $t('Back to the map') : $t('See from the camera'); };
  }
  const KN = { car: $t('car'), van: $t('van'), bus: $t('bus'), motorcycle: $t('motorbike'), person: $t('person') };
  function renderTrackCard(c) {
    card.innerHTML = $t`<header><b class="ic cam track">${camIcon}</b><div><b class="ti">${esc(c.name)}</b><small>CORVO · camera tracking · Rua da Palma</small></div></header><button type="button" class="x" aria-label="Close">×</button>
      <div class="trk-radar"><canvas width="600" height="330"></canvas><span class="trk-live"><i></i>TRACKING</span><span class="trk-sim">SIMULATED</span></div>
      <p class="cam-line trk-count"></p><table class="trk-list"></table>
      <div class="cam-3d"><button type="button" class="fly">See in 3D</button></div>
      <p class="src">Simulated demo: tracks generated on the real street graph and square. Once this camera's pose is solved, live detections take their place with the same drawing. Never faces or plates.</p>`;
    card.querySelector('.x').onclick = close;
    card.querySelector('.fly').onclick = flyToSquare;
    paintTrack();
  }
  const flyToSquare = () => window.__marks?.flyTo?.(300, 250, 430, { orbit: true });
  const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function paintTrack() {
    const cv = card.querySelector('.trk-radar canvas'); if (!cv) return;
    const T = sim.tracks(), g = cv.getContext('2d'), W = cv.width, H = cv.height;
    // plan of the footprint, turned so the camera looks "up" the panel (heading 215°)
    const a = (-SENSOR.head * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), cx = 300, cy = 245, k = 1.45;
    const P = (x, y) => { const dx = x - cx, dy = y - cy; return [W / 2 + (dx * ca - dy * sa) * k, H / 2 - (dx * sa + dy * ca) * k]; };
    g.clearRect(0, 0, W, H); g.fillStyle = '#05070a'; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(127,231,255,0.08)'; g.lineWidth = 1;
    for (let i = 0; i <= W; i += 30) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, H); g.stroke(); }
    for (let i = 0; i <= H; i += 30) { g.beginPath(); g.moveTo(0, i); g.lineTo(W, i); g.stroke(); }
    const poly = (pts, st, fill) => { g.beginPath(); pts.forEach(([x, y], i) => { const [u, v] = P(x, y); i ? g.lineTo(u, v) : g.moveTo(u, v); }); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } g.strokeStyle = st; g.stroke(); };
    poly(sim.FOOT, 'rgba(127,231,255,0.55)', 'rgba(127,231,255,0.04)');
    poly(sim.PLAZA, 'rgba(232,236,240,0.25)', 'rgba(232,236,240,0.05)');
    for (const t of T) {
      const [u, v] = P(t.x, t.y);
      if (t.kind === 'person') { g.fillStyle = 'rgba(232,236,240,0.85)'; g.fillRect(u - 1.5, v - 1.5, 3, 3); continue; }
      const stop = t.kmh < 2, col = stop ? '#ffb02e' : '#7fe7ff', h = (t.head * Math.PI) / 180 + a;
      g.save(); g.translate(u, v); g.rotate(h); g.strokeStyle = col; g.lineWidth = 1.5;
      const L = t.kind === 'bus' ? 16 : 8; g.strokeRect(-3, -L / 2, 6, L); g.beginPath(); g.moveTo(0, -L / 2); g.lineTo(0, -L / 2 - 6); g.stroke(); g.restore();
      g.fillStyle = col; g.font = '600 15px "JetBrains Mono", ui-monospace, monospace'; g.fillText(`T${t.id}`, u + 8, v - 6);
    }
    const veh = T.filter((t) => t.kind !== 'person'), ppl = T.length - veh.length, moving = veh.filter((t) => t.kmh > 2);
    const avg = moving.length ? moving.reduce((s, t) => s + t.kmh, 0) / moving.length : 0;
    const cnt = card.querySelector('.trk-count');
    if (cnt) cnt.innerHTML = $t`<b class="num">${veh.length}</b> vehicles · <b class="num">${ppl}</b> people · flow <b class="num">${Math.round(avg)}</b> km/h · <b class="num">${veh.length - moving.length}</b> stopped`;
    const tb = card.querySelector('.trk-list');
    if (tb) tb.innerHTML = veh.sort((p, q) => p.id - q.id).slice(0, 7).map((t) => `<tr><td class="num">T${t.id}</td><td>${KN[t.kind] || t.kind}</td><td class="num">${Math.round(t.kmh)} km/h</td><td class="num">${COMPASS[Math.round(t.head / 45) % 8]}</td><td class="num dim">${t.kmh < 2 ? $t('stopped') : $t('moving')}</td></tr>`).join('');
  }
  function l3dBlock(c) {
    if (!l3d?.has(c.id)) return '';
    return $t`<div class="cam-3d"><button type="button" class="tg" aria-pressed="${l3dOn}"><i></i>3D projection</button><button type="button" class="from" ${l3d.status.state === 'live' ? '' : 'disabled'}>${l3d.viewing ? $t('Back to the map') : $t('See from the camera')}</button><p class="st">${l3dLine()}</p></div>`;
  }
  function l3dLine() {
    if (!l3d || !l3dOn) return 'desligada';
    const s = l3d.status;
    if (s.state === 'loading') return $t('connecting to the picture…');
    if (s.state === 'other-view') return $t('<span class="cam-st stale">other view</span> the camera turned to a view with no pose yet: nothing is projected');
    if (s.state === 'error') return $t`<span class="cam-st down">failed</span> ${esc(s.error)}`;
    if (s.state !== 'live') return '';
    const n = s.dets ? Object.entries(s.dets) : null;
    const PT = { car: $t('cars'), van: 'carrinhas', truck: $t('lorries'), bus: $t('buses'), motorcycle: 'motas', bicycle: 'bicicletas', person: $t('people') };
    const det = s.error ? $t`<span class="cam-st down">detector</span> ${esc(s.error)}` : n == null ? $t('detecting vehicles and people…') : n.length ? n.map(([k, v]) => `<b class="num">${v}</b> ${PT[k] || k}`).join(' · ') : $t('no vehicles or people visible');
    const src = s.source === 'relay' ? $t('<span class="cam-st live"><i></i>video</span> local relay · ') : '';
    return `${src}${s.preset ? $t`view <b>${esc(s.preset)}</b> · ` : ''}pose ${esc(s.fit)}<br>${det}${s.dets ? $t(' <small>(estimated 3D models: type, colour and heading; position from the LiDAR ground)</small>') : ''}`;
  }
  // reload the picture in place (no flash): fetch into a fresh Image, swap when it has arrived
  function reload() {
    const c = selected; if (!c || c.src === 'windy') return;
    const img = card.querySelector('.cam-media img'); if (!img) return;
    const n = new Image(); n.onload = () => { if (selected === c) { img.src = n.src; } }; n.src = fresh(c);
  }

  function open(c) {
    if (selected !== c) l3d?.detach();
    if (c.sim) { sim.start().then(() => { invalidate(); }); flyToSquare(); } else sim.stop();
    selected = c; playing = false; shownAt = 0;
    if (l3dOn && l3d?.has(c.id)) l3d.attach(c, c.every || 60);
    document.querySelector('.lm-card')?.setAttribute('hidden', '');
    for (const o of document.querySelectorAll('.st-card:not(.cam-card)')) if (!o.hidden) o.querySelector('.x')?.click();
    document.querySelector('.live-card:not(.follow)')?.setAttribute('hidden', '');
    peek.hidden = true;
    renderCard(); place(); invalidate();
    if (card.hidden) { card.hidden = false; requestAnimationFrame(() => card.classList.add('in')); }
    clearInterval(tick);
    // the operators refresh about once a minute: ask again every 20 s so a new picture shows within ~20 s of its upload
    tick = setInterval(() => { if (!selected || selected.sim) return; reload(); if (Date.now() - loadedAt > 5 * 60e3) load(true); const l = card.querySelector('.cam-line'); if (l && !playing) l.innerHTML = statusLine(selected); }, 20000);
  }
  function close() { l3d?.detach(); sim.stop(); selected = null; playing = false; clearInterval(tick); card.hidden = true; card.classList.remove('in'); card.innerHTML = ''; place(); invalidate(); }
  // another card opening closes this one
  new MutationObserver(() => {
    if (selected && [...document.querySelectorAll('.lm-card, .st-card:not(.cam-card), .live-card:not(.follow)')].some((o) => !o.hidden)) close();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });

  // ─── layer ───
  const handle = registerLayer({
    id: 'cams', label: $t('Cameras'), group: 'live',
    about: 'Public road cameras with their live picture: Lusoponte (25 de Abril and Vasco da Gama bridges) and Brisa motorway cameras (A1, A2, via Via Verde), plus Windy city/beach webcams when configured; pins, view direction, a card with the image',
    ask: [{
      name: 'road_cameras', label: [$t('Traffic cameras'), 'Traffic cameras'],
      description: 'List public traffic/road cameras near a place, or by road or name (e.g. "ponte 25 de abril", "A2"), with live/frozen status, picture age and view direction. Set open=true to open the nearest match on the map so the user sees its live picture.',
      input_schema: { type: 'object', properties: {
        lat: { type: 'number' }, lon: { type: 'number' },
        query: { type: 'string', description: 'road (A1, A2), bridge or place name' },
        open: { type: 'boolean', description: 'open the best match card for the user' },
        limit: { type: 'integer', minimum: 1, maximum: 12 } } },
      run: async ({ lat, lon, query, open: show, limit = 5 } = {}) => {
        const d = await load();
        if (!d) return { error: 'camera list unavailable' };
        const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        let list = d.cams;
        if (query) { const q = norm(query).split(/\s+/).filter(Boolean); list = list.filter((c) => { const h = norm(`${c.name} ${c.road} ${c.place} ${OPS[c.src]}`); return q.every((w) => h.includes(w)); }); }
        const ref = Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
        const dist = (c) => (ref ? Math.hypot((c.lat - ref[0]) * 111.1, (c.lon - ref[1]) * 86.8) : 0);
        list = [...list].sort((a, b) => dist(a) - dist(b) || (a.status === 'live' ? -1 : 1));
        if (!list.length) return { error: 'no camera matches', total: d.cams.length };
        if (show) open(list[0]);
        const now = Date.now() / 1000;
        return { source: 'Lusoponte, Brisa/Via Verde' + (d.sources?.windy === 'ok' ? ', windy.com' : ''), listed_at: new Date(d.t * 1000).toISOString(), opened: show ? list[0].name : undefined,
          cameras: list.slice(0, limit).map((c) => ({ name: c.name, operator: OPS[c.src], road: c.road || null, lat: +c.lat.toFixed(5), lon: +c.lon.toFixed(5),
            km: ref ? +dist(c).toFixed(1) : undefined, status: c.status, picture_age_s: c.age == null ? null : Math.round(c.age + now - c.at),
            looks: c.head != null ? `${c.head}°${c.look ? ' (' + c.look + ')' : ''}` : null, position: c.approx ? 'approximate' : 'operator' })) };
      },
    }],
    icon: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/>',
    status: () => {
      if (!on) return '';
      if (!data) return err || $t('loading…');
      const n = data.cams.length, l = data.cams.filter((c) => c.status === 'live' || c.status === 'unchecked').length;
      return $t`${n} cameras · ${l} live${err ? ' · ' + err : ''}`;
    },
    set: (v) => { on = v; group.visible = v; if (v) load().then(() => { place(); invalidate(); }); else { if (selected) close(); hover = null; peek.hidden = true; } },
  });

  const handleAsk = { run: (i) => import('../layers/registry.js').then((m) => m.getLayer('cams').ask[0].run(i)) };
  return {
    update() {
      l3dBusy = l3d ? l3d.update() : false;
      simBusy = sim.update();
      if (simBusy && selected?.sim && performance.now() - simPaint > 250) { simPaint = performance.now(); paintTrack(); }
      if (!on || !data) return;
      if (placedV !== ground.version || camera.position.distanceToSquared(lastCam) > 30 * 30) place();
    },
    get on() { return on; },
    get busy() { return l3dBusy || simBusy; },
    sim,
    live3d: l3d,
    // test hooks
    open: (q) => { if (!on) setLayer('cams', true); const c = data?.cams.find((x) => x.id === q || x.name.toLowerCase().includes(String(q).toLowerCase())); if (c) open(c); return !!c; },
    ask: (input) => handleAsk.run(input), close, pick, get selected() { return selected; }, get data() { return data; }, get visible() { return vis.length; }, load,
  };
}
