// Eventos: what's on and what's closed, pinned on the city (data: /api/events, see api/_lib/events.js).
// Pins: football, concerts and shows, street events (races, fairs, parades), demonstrations, culture, filming, public works,
// live road closures and incidents. Size follows the expected crowd. Works, routes and closures are drawn on the ground
// (outline / route / closed stretch), and a tap opens a card with when, how many people, the traffic footprint
// (radius + time window), the nearest Metro, and the source. "Agora" follows the HUD clock, so dragging the time slider
// to 21:00 shows what will be on at nine tonight.
// Cost: two point clouds and one line set, rebuilt only when the filter, the data or the loaded ground changes.
import * as THREE from 'three';
import { createBeacons } from '../live/beacons.js';
import { registerLayer, geo } from '../layers/registry.js';
import { claimTap, tapClaimed, setProbe } from '../pick.js';
import { lisbonDate, lisbonEpoch } from '../../shared/events.js';
import { $t, CITY, LOC, KILO } from '../i18n/index.js';

const KINDS = {
  match: { label: $t('Football'), col: 0x2e7d32, grp: 'sport', ic: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5l3.6 2.6-1.4 4.2H9.8l-1.4-4.2z"/>' },
  concert: { label: $t('Concert'), col: 0x8e3fb4, grp: 'music', ic: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>' },
  show: { label: $t('Show / fair'), col: 0xb04a8a, grp: 'music', ic: '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/>' },
  culture: { label: $t('Culture'), col: 0x6d5a99, grp: 'culture', ic: '<path d="M4 9h16M5 9v9M19 9v9M9 9v9M15 9v9M3 20h18M12 3l9 5H3z"/>' },
  street: { label: $t('Street event'), col: 0xd9822b, grp: 'street', ic: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>' },
  demo: { label: $t('Demonstration'), col: 0xc0392b, grp: 'street', ic: '<path d="M4 10v4l12 5V5L4 10z"/><path d="M16 9a3 3 0 0 1 0 6"/>' },
  film: { label: $t('Filming'), col: 0x5d6d7e, grp: 'street', ic: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/>' },
  works: { label: $t('Roadworks'), col: 0xe0a100, grp: 'roads', ic: '<path d="M3 20h18M6 20l4-12h4l4 12M8.5 14h7"/>' },
  closure: { label: $t('Road closure'), col: 0xd32f2f, grp: 'roads', ic: '<circle cx="12" cy="12" r="8.5"/><path d="M7.5 12h9"/>' },
  incident: { label: $t('Incident'), col: 0xef6c00, grp: 'roads', ic: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>' },
};
const GROUPS = { sport: $t('Sport'), music: $t('Concerts'), culture: $t('Culture'), street: $t('Street'), roads: $t('Works and closures') };
const RANGES = { now: $t('Now'), today: $t('Today'), week: $t('7 days') };
const LVL = ['', $t('light'), $t('heavy'), $t('very heavy')];
const LVLC = ['#888', '#e0a100', '#ef6c00', '#c62828'];
const KEY = 'ilisboa.events';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nf = (n) => Math.round(n).toLocaleString(LOC);
const TZ = { timeZone: CITY.tz };
const hm = (t) => new Date(t * 1000).toLocaleTimeString(LOC, { ...TZ, hour: '2-digit', minute: '2-digit' });
const dshort = (t) => new Date(t * 1000).toLocaleDateString(LOC, { ...TZ, weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '').replace(',', '');

export function initEvents({ scene, camera, canvas, live, marks, hud, mobile = false, invalidate = () => {} }) {
  const ground = live.ground;
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const big = createBeacons(600, { size: 13, lift: 16 }), small = createBeacons(1500, { size: 8.5, lift: 4 });
  group.add(big.obj, small.obj);
  const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false });
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), lineMat); lines.frustumCulled = false; lines.renderOrder = 11; group.add(lines);
  const ringMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, depthTest: false });
  const ring = new THREE.LineLoop(new THREE.BufferGeometry(), ringMat); ring.frustumCulled = false; ring.renderOrder = 13; ring.visible = false; group.add(ring);

  let st; try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { st = {}; }
  let range = RANGES[st.range] ? st.range : 'today';
  const hidden = new Set(Array.isArray(st.hide) ? st.hide : []);
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ range, hide: [...hidden] })); } catch { /* private mode */ } };

  let on = false, data = null, loadedAt = 0, loading = null, err = '', shown = [], placedV = -1, dirty = true, metro = null;
  let hover = null, selected = null, listOpen = false;

  // ─── data ───
  function load(force = false) {
    if (loading || (!force && data && Date.now() - loadedAt < 10 * 60e3)) return loading || Promise.resolve(data);
    return (loading = fetch('/api/events').then((r) => (r.ok || r.status === 502 ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then((d) => {
      data = d; loadedAt = Date.now(); err = d.ev?.length ? '' : $t('no data right now');
      if (selected) selected = d.ev.find((e) => e.id === selected.id) || null;
      dirty = true; handle.refresh(); paintLegend(); invalidate();
      return d;
    }).catch((e) => { err = $t('no connection to the data'); handle.refresh(); paintLegend(); return data; }).finally(() => { loading = null; }));
  }

  // ─── time: real now, or the HUD slider's hour today ───
  const nowT = () => (hud && !hud.live() ? lisbonEpoch(lisbonDate(Date.now() / 1000), `${Math.floor(hud.hour())}:${String(Math.round((hud.hour() % 1) * 60)).padStart(2, '0')}`) : Date.now() / 1000);
  const activeAt = (e, t) => (e.imp && e.imp.a <= t && e.imp.b >= t) || (e.a <= t && e.b >= t && (!e.days || e.days.includes(lisbonDate(t))) && !(e.day && e.k !== 'works' && e.k !== 'film' && e.k !== 'street' && e.k !== 'demo' && e.k !== 'culture'));
  function onDay(e, d) {
    if (e.days) return e.days.includes(d);
    const a = lisbonEpoch(d), b = a + 86400;
    return e.a < b && e.b >= a;
  }
  function inRange(e, t) {
    if (hidden.has(KINDS[e.k]?.grp)) return false;
    if (range === 'now') return activeAt(e, t);
    const d0 = lisbonDate(t);
    if (range === 'today') return onDay(e, d0) && (e.day || !e.b || e.b >= t - 3600 || e.k === 'works');
    for (let i = 0; i < 7; i++) if (onDay(e, lisbonDate(t + i * 86400))) return true;
    return false;
  }
  // the next moment this event matters (for sorting and the "when" line)
  function nextStart(e, t) {
    if (e.days) { const d = e.days.find((x) => x >= lisbonDate(t)); if (d) { const s = e.a % 86400; return Math.max(t, lisbonEpoch(d) + ((e.a - lisbonEpoch(lisbonDate(e.a))))); } }
    return Math.max(e.a, Math.min(t, e.b));
  }
  const score = (e, t) => (activeAt(e, t) ? 0 : 1) * 1e9 + (nextStart(e, t) - t) - (e.n || 0) * 2;

  // ─── place pins + draw ground geometry ───
  const c3 = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
  const kcol = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, new THREE.Color(v.col)]));
  function place() {
    if (!data) return;
    const t = nowT();
    shown = data.ev.filter((e) => inRange(e, t));
    big.begin(); small.begin();
    const pos = [], col = [];
    for (const e of shown) {
      const z = ground.at(e.x, e.y), act = activeAt(e, t);
      e._z = z;
      const crowd = e.n >= 1500, lit = e === hover || e === selected;
      const sz = crowd ? THREE.MathUtils.clamp(0.75 + 0.42 * Math.log10(e.n / 1500), 0.75, 1.9) : e.k === 'closure' ? 1.1 : 0.9;
      c3.copy(kcol[e.k] || WHITE);
      if (!act && range !== 'now') c3.lerp(WHITE, 0.32);   // later today / this week: paler
      if (lit) c3.lerp(WHITE, 0.55);
      (crowd || e.k === 'match' || e.k === 'concert' ? big : small).push(e.x, z, -e.y, c3, sz * (lit ? 1.35 : act ? 1.12 : 1));
      // outlines (works), routes (races, parades), closed stretches (TomTom)
      const geo = e.poly || (e.k === 'closure' || e.k === 'incident' || e.k === 'works' || e.k === 'street' || e.k === 'demo' ? e.path : null);
      if (!geo) continue;
      const lc = kcol[e.k];
      const closed = !!e.poly;
      for (const L of geo) {
        const n = L.length / 2, lift = e.k === 'closure' ? 2.2 : 1.4;
        for (let i = 0; i + 1 < n + (closed ? 1 : 0) - (closed ? 0 : 0); i++) {
          const j = (i + 1) % n; if (!closed && j === 0) break;
          const x0 = L[i * 2], y0 = L[i * 2 + 1], x1 = L[j * 2], y1 = L[j * 2 + 1];
          // drape long segments over the terrain
          const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 20));
          for (let s = 0; s < steps; s++) {
            const u0 = s / steps, u1 = (s + 1) / steps;
            const ax = x0 + (x1 - x0) * u0, ay = y0 + (y1 - y0) * u0, bx = x0 + (x1 - x0) * u1, by = y0 + (y1 - y0) * u1;
            pos.push(ax, ground.at(ax, ay) + lift, -ay, bx, ground.at(bx, by) + lift, -by);
            col.push(lc.r, lc.g, lc.b, lc.r, lc.g, lc.b);
          }
        }
      }
    }
    big.end(); small.end();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    lines.geometry.dispose(); lines.geometry = g;
    drawRing();
    placedV = ground.version; dirty = false;
  }
  function drawRing() {
    const e = selected;
    if (!e || !e.imp?.r || !on) { ring.visible = false; return; }
    const N = 160, p = [];
    for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, x = e.x + Math.cos(a) * e.imp.r, y = e.y + Math.sin(a) * e.imp.r; p.push(x, ground.at(x, y) + 6, -y); }
    ring.geometry.dispose(); ring.geometry = new THREE.BufferGeometry(); ring.geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    ringMat.color.set(LVLC[e.imp.lvl] || '#fff');
    ring.visible = true;
  }

  // ─── picking ───
  const v3 = new THREE.Vector3();
  function pick(x, y, touch) {
    if (!on || !shown.length) return null;
    const r = canvas.getBoundingClientRect();
    let best = null, bd = touch ? 30 : 20;
    for (const e of shown) {
      const crowd = e.n >= 1500 || e.k === 'match' || e.k === 'concert';
      v3.set(e.x, (e._z ?? 0) + (crowd ? 16 : 4), -e.y).project(camera);
      if (v3.z > 1 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1) continue;
      const sx = r.left + ((v3.x + 1) / 2) * r.width, sy = r.top + ((1 - v3.y) / 2) * r.height;
      const d = Math.hypot(sx - x, sy - y) * (crowd ? 0.8 : 1);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  setProbe('event', (x, y) => pick(x, y, false));
  const blocked = () => live.following || document.body.classList.contains('driving');
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !on || e.buttons) return;
    const g = blocked() ? null : pick(e.clientX, e.clientY, false);
    if (g !== hover) { hover = g; canvas.style.cursor = g ? 'pointer' : ''; dirty = true; invalidate(); }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || e.timeStamp - down.t > 450) return;
    if (!on || tapClaimed() || blocked()) return;
    const g = pick(e.clientX, e.clientY, e.pointerType === 'touch');
    if (g) { claimTap('event'); open(g, false); }
    else if (selected || listOpen) close();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && (selected || listOpen)) close(); });

  // ─── card ───
  const card = document.createElement('aside');
  card.className = 'st-card ev-card'; card.hidden = true; card.setAttribute('aria-live', 'polite');
  document.body.appendChild(card);
  const showCard = () => {
    document.querySelector('.lm-card')?.setAttribute('hidden', '');
    document.querySelector('.st-card:not(.ev-card)')?.setAttribute('hidden', '');
    document.querySelector('.live-card:not(.follow)')?.setAttribute('hidden', '');
    if (card.hidden) { card.hidden = false; requestAnimationFrame(() => card.classList.add('in')); }
  };
  function open(e, fly = true) {
    selected = e; listOpen = false; dirty = true;
    render(); showCard(); invalidate();
    if (fly) marks?.flyTo?.(e.x, e.y, e.imp?.r ? Math.max(700, e.imp.r * 2.6) : 600);
  }
  function openList() { selected = null; listOpen = true; dirty = true; render(); showCard(); invalidate(); }
  function close() { selected = null; listOpen = false; card.hidden = true; card.classList.remove('in'); dirty = true; invalidate(); }

  function when(e, t) {
    const today = lisbonDate(t), tomorrow = lisbonDate(t + 86400);
    const dayName = (d) => (d === today ? 'hoje' : d === tomorrow ? $t('tomorrow') : dshort(lisbonEpoch(d, '12:00')));
    if (e.k === 'closure' || e.k === 'incident') return e.b - e.a < 3 * 86400 ? $t`since ${dayName(lisbonDate(e.a))} ${hm(e.a)}${e.b ? $t` · expected until ${dayName(lisbonDate(e.b))} ${hm(e.b)}` : ''}` : `${dshort(e.a)} → ${dshort(e.b)}`;
    if (e.when) {   // Agenda Cultural: its own phrasing, plus the next date
      const d = e.days?.find((x) => x >= today);
      return `${d ? dayName(d) : ''}${e.day ? '' : ` · ${hm(e.a)}`} · ${e.when}`;
    }
    if (e.day) {
      const da = lisbonDate(e.a), db = lisbonDate(e.b);
      return da === db ? dayName(da) : `${dshort(e.a)} → ${dshort(e.b)}${e.lic ? $t(' (licence, includes set-up)') : ''}`;
    }
    const d = lisbonDate(e.a);
    return `${dayName(d)} · ${hm(e.a)}${e.doors ? ` (portas ${e.doors})` : ''}${e.b - e.a < 12 * 3600 ? ` → ${hm(e.b)}` : ''}`;
  }
  function nearestMetro(e) {
    metro ||= live.layers?.transit?.metroStations?.() || null;
    if (!metro) return null;
    let b = null, bd = 1e9;
    for (const s of metro) { const d = Math.hypot(s.x - e.x, s.y - e.y); if (d < bd) { bd = d; b = s; } }
    return b && bd < 1600 ? { s: b, d: bd } : null;
  }
  const icon = (k) => `<b class="ic ev-ic" style="background:#${(KINDS[k]?.col ?? 0x555555).toString(16).padStart(6, '0')}"><svg viewBox="0 0 24 24">${KINDS[k]?.ic || ''}</svg></b>`;

  function render() {
    const t = nowT();
    if (listOpen || !selected) {
      const items = (data?.ev || []).filter((e) => inRange(e, t)).sort((a, b) => score(a, t) - score(b, t));
      const top = items.filter((e) => e.k !== 'works' && e.k !== 'film').slice(0, 40), works = items.filter((e) => e.k === 'works' || e.k === 'film');
      const row = (e) => `<li data-id="${esc(e.id)}">${icon(e.k)}<span class="hd"><b>${esc(e.t)}</b><small>${esc(when(e, t))}${e.s ? ` · ${esc(e.s)}` : ''}</small></span>${e.n ? `<span class="et">${e.n >= 1000 ? `${Math.round(e.n / 1000)}${KILO}` : nf(e.n)}</span>` : activeAt(e, t) ? $t('<span class="et now">now</span>') : '<span class="et"></span>'}</li>`;
      card.innerHTML = $t`<header><b class="ic ev-ic" style="background:#26323c"><svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg></b><div><b class="ti">Events · ${esc(RANGES[range].toLowerCase())}</b><small>${items.length ? $t`${items.length - works.length} events and closures · ${works.length} works and filming` : data ? $t('nothing in this window') : $t('loading…')}</small></div></header>`
        + $t`<button type="button" class="x" aria-label="Close">×</button>`
        + `<ol class="ev-list">${top.map(row).join('') || $t('<li class="none">No events in this window.</li>')}${works.length ? $t`<li class="sep">Works and filming</li>${works.slice(0, 30).map(row).join('')}` : ''}</ol>`
        + `<p class="src">${srcLine()}</p>`;
      card.querySelectorAll('li[data-id]').forEach((li) => { li.onclick = () => { const e = data.ev.find((x) => x.id === li.dataset.id); if (e) open(e, true); }; });
    } else {
      const e = selected, act = activeAt(e, t), M = nearestMetro(e);
      const rows = [];
      rows.push([$t('When'), esc(when(e, t)) + (act ? ' <i class="ev-now">a decorrer</i>' : '') + (e.live && e.live !== 'ao vivo' ? ` <i class="ev-now">${esc(e.live)}${e.score ? ` · ${esc(e.score)}` : ''}</i>` : '')]);
      if (e.n) rows.push([$t('Crowd'), $t`≈ ${nf(e.n)} people<small>${esc(e.nk || $t('estimated'))}</small>`]);
      if (e.imp && (e.imp.r || e.k === 'closure' || e.k === 'incident')) {
        const span = e.imp.b - e.imp.a < 20 * 3600 ? ` · ${hm(e.imp.a)}–${hm(e.imp.b)}` : '';
        rows.push([$t('Traffic'), `<b style="color:${LVLC[e.imp.lvl]}">${LVL[e.imp.lvl]}</b>${e.imp.r ? $t` within ${e.imp.r >= 1000 ? (e.imp.r / 1000).toLocaleString(LOC, { maximumFractionDigits: 1 }) + ' km' : e.imp.r + ' m'}` : ''}${span}${e.delay ? $t` · delay +${Math.max(1, Math.round(e.delay / 60))} min` : ''}${e.len ? ` · ${e.len >= 1000 ? (e.len / 1000).toFixed(1) + ' km' : e.len + ' m'}` : ''}`
          + `<small>${e.k === 'closure' || e.k === 'incident' ? $t('TomTom, real time') : e.k === 'works' ? $t('works in the carriageway: expect narrowing') : e.lic ? $t('radius from the estimated crowd · the date is the council licence\'s') : $t('radius from the estimated crowd; arrivals ~2 h before, egress ~1 h after')}</small>`]);
      }
      if (M && (e.n >= 1500 || e.k === 'match' || e.k === 'concert')) rows.push(['Metro', `${esc(M.s.name)} <span class="mlines">${M.s.lines.map((l) => `<i class="dot" style="background:${l.colour}"></i>`).join('')}</span> · ${Math.round(M.d / 10) * 10} m${e.n >= 5000 ? $t('<small>expect full carriages before and after</small>') : ''}`]);
      if (e.m2) rows.push([$t('Area'), `${nf(e.m2)} m²`]);
      if (e.more) rows.push([$t('Detail'), esc(e.more)]);
      const btns = [$t`<button type="button" data-a="fly">View on map</button>`];
      if (e.q && marks?.select) btns.push($t`<button type="button" data-a="lm">The building</button>`);
      if (e.url) btns.push($t`<a href="${esc(e.url)}" target="_blank" rel="noopener">More info ↗</a>`);
      btns.push($t`<button type="button" data-a="list" class="ghost">List</button>`);
      card.innerHTML = `<header>${icon(e.k)}<div><b class="ti">${esc(e.t)}</b><small>${esc([KINDS[e.k]?.label, e.tag && e.tag !== KINDS[e.k]?.label ? e.tag : '', e.s].filter(Boolean).join(' · '))}</small></div></header>`
        + $t`<button type="button" class="x" aria-label="Close">×</button>`
        + `<dl class="ev-dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`
        + `<div class="ev-btns">${btns.join('')}</div>`
        + $t`<p class="src">Source: ${esc(e.src)}${e.n ? $t(' · crowd and traffic <b>estimated</b>') : ''}${data?.t ? $t` · updated ${hm(data.t)}` : ''}</p>`;
      card.querySelector('[data-a="fly"]').onclick = () => marks?.flyTo?.(e.x, e.y, e.imp?.r ? Math.max(700, e.imp.r * 2.6) : 500);
      const lm = card.querySelector('[data-a="lm"]'); if (lm) lm.onclick = () => { marks.select(e.q); };
      card.querySelector('[data-a="list"]').onclick = openList;
    }
    card.querySelector('.x').onclick = close;
  }
  function srcLine() {
    if (!data) return err || $t('loading…');
    const S = data.sources || {}, N = { ocupacoes: $t('CML occupations'), obras: $t('CML works'), agenda: 'Agenda Cultural', arena: 'MEO Arena', futebol: $t('football (ESPN)'), transito: $t('TomTom live closures') };
    return Object.entries(N).map(([k, v]) => `<span class="${S[k]?.ok ? 'ok' : 'off'}" title="${esc(S[k]?.err || '')}">${v}</span>`).join(' · ') + $t` · updated ${hm(data.t)} · crowd and traffic are estimates`;
  }

  // ─── legend: time window + what to show + the list ───
  const legend = document.createElement('div');
  legend.className = 'ev-legend';
  function paintLegend() {
    legend.innerHTML = $t`<div class="ev-row">${Object.entries(RANGES).map(([k, v]) => `<button type="button" data-r="${k}" class="${k === range ? 'on' : ''}">${v}</button>`).join('')}<button type="button" data-l="1" class="ev-lst">List</button></div>`
      + `<div class="ev-row ev-kinds">${Object.entries(GROUPS).map(([k, v]) => { const c = Object.values(KINDS).find((x) => x.grp === k).col.toString(16).padStart(6, '0'); return `<button type="button" data-g="${k}" class="${hidden.has(k) ? 'off' : ''}"><i style="background:#${c}"></i>${v}</button>`; }).join('')}</div>`;
    legend.querySelectorAll('[data-r]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); range = b.dataset.r; save(); dirty = true; paintLegend(); handle.refresh(); if (listOpen) render(); invalidate(); }; });
    legend.querySelectorAll('[data-g]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); const g = b.dataset.g; hidden.has(g) ? hidden.delete(g) : hidden.add(g); save(); dirty = true; paintLegend(); handle.refresh(); if (listOpen) render(); invalidate(); }; });
    legend.querySelector('[data-l]').onclick = (ev) => { ev.stopPropagation(); listOpen && !selected ? close() : openList(); };
  }
  paintLegend();

  // ─── layer ───
  let poll = 0;
  const handle = registerLayer({
    id: 'events', label: $t('Events'), group: 'city', on: true, legend,
    about: 'City events and closures pinned on the map: football at the Lisbon stadiums (ESPN fixtures), MEO Arena shows, Agenda Cultural de Lisboa (concerts, theatre…), CML licensed street events (races, parades, fairs, demonstrations, filming), CML public works and urgent utility works, and live TomTom road closures/incidents. Crowd and traffic impact are estimates (capacity × typical fill, typical race/parade sizes).',
    ask: [{
      name: 'events_search', label: ['a ver a agenda da cidade', 'checking the city agenda'],
      description: 'Events, road closures and public works in and around the city from the Eventos layer. Filter by day (today, tomorrow, a date YYYY-MM-DD, or the next 7 days), by kind, by minimum expected crowd and by distance to a point. Returns events with start/end in local time, venue, lat/lon, estimated crowd (with how it was estimated), traffic impact (radius, level, time window) and source.',
      input_schema: { type: 'object', properties: {
        when: { type: 'string', description: "'now', 'today', 'tomorrow', 'week' (next 7 days) or a date YYYY-MM-DD (default today)" },
        kinds: { type: 'array', items: { type: 'string', enum: Object.keys(KINDS) }, description: 'Only these kinds (default all)' },
        min_crowd: { type: 'integer', description: 'Only events expecting at least this many people' },
        lat: { type: 'number' }, lon: { type: 'number' }, radius_m: { type: 'integer', description: 'Only within this distance of lat/lon (default 2000 when lat/lon given)' },
        query: { type: 'string', description: 'Text to match in the title or venue' },
        limit: { type: 'integer', description: 'Max results (default 12, max 40)' },
      } },
      async run({ when: w = 'today', kinds, min_crowd = 0, lat, lon, radius_m = 2000, query, limit = 12 } = {}) {
        await load();
        if (!data?.ev) return { error: 'Events data not available right now (' + (err || 'no answer from /api/events') + ').' };
        const t = nowT(), d0 = lisbonDate(t);
        const day = w === 'tomorrow' ? lisbonDate(t + 86400) : /^\d{4}-\d\d-\d\d$/.test(w) ? w : d0;
        const c = isFinite(lat) && isFinite(lon) ? geo.toLocal(lat, lon) : null;
        const q = query ? String(query).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : '';
        const hit = data.ev.filter((e) => {
          if (w === 'now' ? !activeAt(e, t) : w === 'week' ? ![...Array(7)].some((_, i) => onDay(e, lisbonDate(t + i * 86400))) : !onDay(e, day)) return false;
          if (kinds?.length && !kinds.includes(e.k)) return false;
          if (min_crowd && !(e.n >= min_crowd)) return false;
          if (c && Math.hypot(e.x - c[0], e.y - c[1]) > radius_m) return false;
          if (q && !(`${e.t} ${e.s}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(q))) return false;
          return true;
        }).sort((a, b) => (b.n || 0) - (a.n || 0) || a.a - b.a);
        const iso = (x) => new Date(x * 1000).toLocaleString('sv-SE', { timeZone: CITY.tz }).slice(0, 16);
        return {
          when: w, day: w === 'week' ? `${d0} +7 days` : day, total: hit.length, timezone: CITY.tz, updated: iso(data.t),
          events: hit.slice(0, Math.min(40, limit)).map((e) => { const [la, lo] = geo.toLatLon(e.x, e.y); return {
            title: e.t, kind: e.k, tag: e.tag, venue: e.s, start: iso(e.a), end: iso(e.b), date_only: !!e.day, days: e.days?.slice(0, 10), lat: +la.toFixed(5), lon: +lo.toFixed(5),
            crowd: e.n || null, crowd_basis: e.nk, traffic: e.imp ? { level: LVL[e.imp.lvl], radius_m: e.imp.r || null, from: iso(e.imp.a), to: iso(e.imp.b) } : null,
            delay_min: e.delay ? Math.round(e.delay / 60) : undefined, source: e.src, url: e.url, licence_window: e.lic || undefined }; }),
          note: 'Crowd and traffic figures are estimates; CML street-event dates are licence windows (may include set-up).',
        };
      },
    }],
    icon: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><circle cx="12" cy="15" r="1.6"/>',
    status: () => {
      if (!on) return '';
      if (!data) return err || $t('loading…');
      const t = nowT(), n = shown.length || data.ev.filter((e) => inRange(e, t)).length, a = data.ev.filter((e) => activeAt(e, t) && !hidden.has(KINDS[e.k]?.grp)).length;
      return `${n} ${range === 'now' ? $t('now') : range === 'today' ? 'hoje' : $t('in 7 days')}${range !== 'now' ? ` · ${a} a decorrer` : ''}`;
    },
    set: (v) => {
      on = v; group.visible = v;
      clearInterval(poll);
      if (v) { load().then(() => { dirty = true; invalidate(); }); poll = setInterval(() => load(), 5 * 60e3); }
      else { close(); hover = null; }
    },
  });

  // the HUD clock moving (live tick or the slider) changes what is "now"
  let lastNow = 0;
  return {
    update() {
      if (!on || !data) return;
      const t = nowT();
      if (Math.abs(t - lastNow) > 60) { lastNow = t; dirty = true; if (selected || listOpen) render(); handle.refresh(); }
      if (dirty || placedV !== ground.version) place();
    },
    get on() { return on; },
    // test hooks
    get data() { return data; }, get shown() { return shown; }, get selected() { return selected; },
    open: (q) => { const e = data?.ev.find((x) => x.id === q || x.t === q || x.t?.toLowerCase().includes(String(q).toLowerCase())); if (e) open(e, true); return !!e; },
    list: openList, close, pick, setRange: (r) => { if (RANGES[r]) { range = r; dirty = true; paintLegend(); handle.refresh(); } },
    reload: () => load(true),
  };
}
