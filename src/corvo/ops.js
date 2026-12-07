// CORVO operations layer: everything that makes the viewer a watch floor.
//   · ops bar (top centre): one threat word (NORMAL · VIGIA · ALERTA), the Lisbon clock, and a count per watch
//     (anomalies, GNSS, quakes, crowds). Grey while quiet; amber is "watch"; red only for a real alert.
//   · alerts panel (tap the bar): every item with why, where and how old; tap one to fly there with its layer on.
//   · feeds strip (bottom left): each sensor feed with its health, so nothing on screen pretends to be live when it is not.
//   · frame: hairline corner brackets and a centre reticle.
//   · a NEW red alert hits hard: the screen edge flashes red twice and a two-tone chime sounds (after the first tap,
//     browsers allow sound; mute in the alerts panel, remembered).
//   · command palette (⌘K / Ctrl+K, or the ⌘K key on the bar): layers, modes, places, alerts, ask the analyst.
// Severity is CORVO's own calibration of the backend scores (the pattern detector rates many routine bus deviations "high";
// those are a watch, not an alert). Learning-phase detections are listed apart and never counted.
import { listLayers, listActions, setLayer, registerAction, geo } from '../layers/registry.js';
import { logo } from './raven.js';
import { view } from './view.js';
import { intelAlerts, onIntel } from '../intel/deep/bus.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? 'agora' : m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
const km = (a, b, c, d) => { const R = 6371, p = Math.PI / 180, x = Math.sin(((c - a) * p) / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(((d - b) * p) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const LIS = [38.7223, -9.1393];
const STATE = ['NORMAL', 'VIGIA', 'ALERTA'];
const KIND = { ANOMALIA: 'Anomalias', GNSS: 'GNSS', SISMO: 'Sismos', MULTIDÃO: 'Multidões' };
const SHORT = { ANOMALIA: 'ANOM', GNSS: 'GNSS', SISMO: 'SISM', MULTIDÃO: 'MULT' };
// deep-intel engines (src/intel/deep, via the bus): a segment appears only while that engine has something to report
const DEEP = { EMERGÊNCIA: ['Emergência', 'SOS'], ÓRBITA: ['Órbitas', 'ORB'], ENGANO: ['Engano', 'ENG'], INTENÇÃO: ['Intenção', 'INT'], PREVISÃO: ['Previsão', 'PREV'], ATIVIDADE: ['Atividade', 'ATV'], APAGÃO: ['Apagões', 'APG'], SOLO: ['Solo', 'SOLO'], CASCATA: ['Cascata', 'CASC'], RESILIÊNCIA: ['Resiliência', 'RES'] };
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export function initOps({ marks, alf }) {
  // ── frame: corner brackets + reticle (pure CSS, pointer-transparent) ──
  const frame = document.createElement('div'); frame.className = 'cv-frame'; frame.setAttribute('aria-hidden', 'true');
  frame.innerHTML = '<i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i><b class="cv-ret"></b>';
  const edge = document.createElement('div'); edge.className = 'cv-edge'; edge.setAttribute('aria-hidden', 'true');

  // ── ops bar ──
  const bar = document.createElement('div'); bar.className = 'cv-ops s0';
  bar.innerHTML = `<button class="cv-state" type="button" aria-label="Alertas" aria-expanded="false"><i class="cv-dot"></i><b>NORMAL</b></button>
    <span class="cv-clock" title="Hora de Lisboa"></span><div class="cv-segs"></div><button class="cv-k" type="button" aria-label="Comandos (⌘K)"><kbd>⌘K</kbd></button>`;
  const list = document.createElement('div'); list.className = 'cv-alerts'; list.hidden = true;
  const feeds = document.createElement('div'); feeds.className = 'cv-feeds';
  const toasts = document.createElement('div'); toasts.className = 'cv-toasts';
  document.body.append(frame, edge, bar, list, feeds, toasts);
  const segs = bar.querySelector('.cv-segs'), clock = bar.querySelector('.cv-clock'), stateBtn = bar.querySelector('.cv-state');
  let alerts = [], learning = 0, feedRows = [], seenHigh = new Set(), first = true, level = 0;
  let muted = localStorage.getItem('corvo.mute') === '1';

  const fmt = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const tickClock = () => { clock.innerHTML = `${fmt.format(new Date())}<small>LIS</small>`; };
  tickClock(); setInterval(tickClock, 1000);

  const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let evData = null, evAt = 0;
  async function poll() {
    if (!evData || Date.now() - evAt > 10 * 60e3) { evAt = Date.now(); get('/api/events').then((d) => { if (d) evData = d; }); }
    const [pat, qk, gn] = await Promise.all([get('/api/events?pattern=now'), get('/api/quakes?days=1&min=2'), get('/api/planes?kind=gnss')]);
    const A = [];
    learning = 0;
    for (const e of pat?.events || []) {
      if (e.learning) { learning++; continue; }
      const sev = e.sev >= 2 && e.score >= 40 ? 2 : e.sev >= 1 ? 1 : 0;
      A.push({ id: 'p:' + e.id, sev, kind: 'ANOMALIA', title: e.title, where: e.where, why: (e.why || []).slice(0, 2).join(' · '), lat: e.lat, lon: e.lon, t: e.since, layer: 'padroes' });
    }
    for (const q of qk?.quakes || []) {
      const d = km(LIS[0], LIS[1], q.lat, q.lon); if (d > 400 || (q.mag ?? 0) < 2.5) continue;
      A.push({ id: 'q:' + (q.id || q.t), sev: q.mag >= 4.5 ? 2 : q.mag >= 3.5 ? 1 : 0, kind: 'SISMO', title: `M${(q.mag ?? 0).toFixed(1)} ${q.place || ''}`.trim(), where: `${Math.round(d)} km de Lisboa · ${q.depth ?? '?'} km de profundidade · ${(q.srcs || [q.src]).filter(Boolean).join(', ')}`, lat: q.lat, lon: q.lon, t: q.t / 1000, layer: 'sismos' });
    }
    const deg = (gn?.live || []).filter((a) => (a[4] < 8 || a[5]) && km(LIS[0], LIS[1], a[1], a[2]) < 500);
    if (deg.length) A.push({ id: 'g:now', sev: deg.length >= 5 ? 2 : deg.length >= 2 ? 1 : 0, kind: 'GNSS', title: `${deg.length} aeronave${deg.length > 1 ? 's' : ''} com GPS degradado`, where: deg.slice(0, 4).map((a) => (a[6] || a[0]).trim()).join(' · '), why: 'ADS-B: NACp < 8 (precisão pior que 93 m)', lat: deg[0][1], lon: deg[0][2], t: gn.t, layer: 'gnss' });
    for (const s of gn?.hist?.sources || []) {
      const d = km(LIS[0], LIS[1], s.lat, s.lon), near = d < 800;
      A.push({ id: `g:src:${s.lat},${s.lon}`, sev: near ? (s.conf === 'alta' ? 2 : 1) : 0, kind: 'GNSS', title: `Fonte provável de interferência ±${s.rmsKm} km`, where: `${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}° · ${Math.round(d)} km de Lisboa · confiança ${s.conf}`, why: `${s.n} aeronaves afetadas nas últimas 24 h`, lat: s.lat, lon: s.lon, t: gn.hist.t, layer: 'gnss' });
    }
    const now = Date.now() / 1000;
    for (const e of evData?.ev || []) if (e.n >= 5000 && e.a - 7200 <= now && e.b + 3600 >= now) {
      const [lat, lon] = geo.toLatLon(e.x, e.y);
      A.push({ id: 'e:' + e.id, sev: e.n >= 30000 ? 1 : 0, kind: 'MULTIDÃO', title: `${e.t} · ~${e.n >= 10000 ? Math.round(e.n / 1000) + ' mil' : e.n} pessoas`, where: e.s, lat, lon, t: e.a, layer: 'pessoas' });
    }
    base = A;
    // feeds: the pattern engine reports each collector's health (share of expected samples in its last cycle)
    const f = pat?.feeds || {}, h = (v) => (v == null ? -1 : v >= 0.8 ? 2 : v >= 0.3 ? 1 : 0);
    const age = pat?.age;
    feedRows = [
      ['TRÂNSITO', h(f.traffic), 'TomTom: velocidades nas estradas'], ['CARRIS', h(f.carris), 'Carris: autocarros e elétricos (GPS)'],
      ['CMET', h(f.cm), 'Carris Metropolitana (GPS)'], ['ADS-B', h(f.planes), 'Aeronaves (adsb.lol, ADS-B aberto)'],
      ['AIS', h(f.ships), 'Navios no Tejo (AIS)'], ['GNSS', gn ? (gn.liveOk === false ? 1 : 2) : 0, 'Interferência GPS a partir do ADS-B'],
      ['SISMOS', qk ? (qk.status && qk.status !== 'ok' && typeof qk.status === 'string' ? 1 : 2) : 0, 'IPMA · EMSC · USGS'],
    ];
    paintFeeds(age);
    merge(first);
  }
  // the backend's alerts + whatever the deep-intel engines report now (they push through the bus between polls)
  let base = [];
  function merge(quiet) {
    const A = [...base, ...intelAlerts()];
    A.sort((a, b) => b.sev - a.sev || (b.t || 0) - (a.t || 0));
    const fresh = A.filter((a) => a.sev >= 2 && !seenHigh.has(a.id));
    fresh.forEach((a) => seenHigh.add(a.id));
    alerts = A;
    render(!quiet && fresh.length > 0, fresh[0]); first = false;
  }
  onIntel(() => { if (!first) merge(false); });

  function render(hit, top) {
    level = Math.max(0, ...alerts.map((a) => a.sev));
    bar.className = `cv-ops s${level}`;
    stateBtn.querySelector('b').textContent = STATE[level];
    const n = (k) => alerts.filter((a) => a.kind === k);
    segs.innerHTML = Object.entries(KIND).map(([k, label]) => {
      const arr = n(k), watch = arr.filter((a) => a.sev >= 1), hi = Math.max(-1, ...arr.map((a) => a.sev));
      return `<button type="button" class="seg s${watch.length ? hi : -1}" data-k="${k}" data-s="${SHORT[k]}" title="${arr.length} no total, ${watch.length} em vigia ou alerta"><b>${watch.length}</b><span>${label}</span></button>`;
    }).join('') + Object.entries(DEEP).filter(([k]) => n(k).length).map(([k, [label, sh]]) => {
      const arr = n(k), watch = arr.filter((a) => a.sev >= 1), hi = Math.max(-1, ...arr.map((a) => a.sev));
      return `<button type="button" class="seg dp s${watch.length ? hi : -1}" data-k="${k}" data-s="${sh}" title="${label}: ${arr.length} no total, ${watch.length} em vigia ou alerta"><b>${arr.length}</b><span>${label}</span></button>`;
    }).join('');
    if (hit) strike(top);
    if (!list.hidden) paintList();
  }

  // a new red alert: the edge flashes red twice, the bar flashes, a chime sounds
  let actx = null;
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
  function strike(a) {
    for (const el of [edge, bar]) { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
    chime();
    if (!a) return;
    // the card stays until acknowledged (an alert nobody saw is not an alert); newest on top, three at most
    const t = document.createElement('div'); t.className = 'cv-toast'; t.setAttribute('role', 'alert');
    t.innerHTML = `<span class="k">ALERTA · ${a.kind}<em>${new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' }).format(new Date())}</em></span><b>${esc(a.title)}</b><small>${esc(a.where || '')}</small>
      <span class="acts"><button type="button" class="go">Ver no mapa</button><button type="button" class="ack">Visto</button></span>`;
    t.querySelector('.go').onclick = () => { go(a); t.remove(); };
    t.querySelector('.ack').onclick = () => t.remove();
    toasts.prepend(t); while (toasts.children.length > 3) toasts.lastChild.remove();
  }

  function paintFeeds(age) {
    const ok = feedRows.filter((r) => r[1] === 2).length;
    feeds.innerHTML = `<span class="lbl">FONTES <b>${ok}/${feedRows.length}</b></span>` + feedRows.map(([k, s, about]) => `<span class="fd f${s}" title="${esc(about)} · ${['sem dados', 'parcial', 'ok', 'sem dados'][s < 0 ? 3 : s]}"><i></i>${k}</span>`).join('') +
      (age != null ? `<span class="cyc" title="Idade do último ciclo do detetor de padrões">Δ ${age < 120 ? age + ' s' : Math.round(age / 60) + ' min'}</span>` : '');
  }

  let filterKind = null;
  function paintList() {
    const shown = filterKind ? alerts.filter((a) => a.kind === filterKind) : alerts;
    const rows = shown.map((a) => `<button class="al s${a.sev}" data-id="${esc(a.id)}"><i></i><span class="k">${a.kind}<em>${a.t ? ago(a.t) : ''}</em></span><span class="t"><b>${esc(a.title)}</b><small>${esc(a.where || '')}</small>${a.why ? `<small class="why">${esc(a.why)}</small>` : ''}</span><span class="go" aria-hidden="true">→</span></button>`).join('');
    list.innerHTML = `<header><span class="cv-tag s${level}">${STATE[level]}</span><span class="ttl">${filterKind ? KIND[filterKind] : 'Todos os alertas'} <b>${shown.length}</b></span>
      ${filterKind ? '<button class="lnk all" type="button">ver todos</button>' : ''}<button class="ic mute" type="button" aria-pressed="${!muted}" title="${muted ? 'Som desligado' : 'Som ligado'}">${muted ? '◌' : '♪'}</button><button class="ic x" type="button" aria-label="Fechar">✕</button></header>
      <div class="rows">${rows || `<p class="muted">Sem alertas${filterKind ? ' deste tipo' : ''}. A cidade está dentro do normal.</p>`}</div>
      <footer>${learning ? `<span>${learning} deteções em aprendizagem (não contadas)</span>` : '<span>Padrões: modelo aprendido</span>'}<span>vigia = âmbar · alerta = vermelho</span></footer>`;
  }
  function openList(kind = null) { filterKind = kind; list.hidden = false; stateBtn.setAttribute('aria-expanded', 'true'); paintList(); }
  function closeList() { list.hidden = true; stateBtn.setAttribute('aria-expanded', 'false'); }
  function go(a) {
    if (a.layer) setLayer(a.layer, true);
    if (isFinite(a.lat) && km(LIS[0], LIS[1], a.lat, a.lon) < 120) { const [x, y] = geo.toLocal(a.lat, a.lon); marks?.flyTo?.(x, y, a.kind === 'SISMO' ? 30000 : 1200, { orbit: true }); }
  }
  list.addEventListener('click', (e) => {
    if (e.target.closest('.x')) return closeList();
    if (e.target.closest('.all')) return openList(null);
    if (e.target.closest('.mute')) { muted = !muted; store('corvo.mute', muted ? '1' : '0'); return paintList(); }
    const b = e.target.closest('button.al'); if (!b) return;
    const a = alerts.find((x) => x.id === b.dataset.id); if (a) { go(a); closeList(); }
  });
  stateBtn.onclick = () => (list.hidden || filterKind ? openList(null) : closeList());
  segs.addEventListener('click', (e) => { const b = e.target.closest('.seg'); if (b) (!list.hidden && filterKind === b.dataset.k ? closeList() : openList(b.dataset.k)); });
  bar.querySelector('.cv-k').onclick = () => openPalette();
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !list.hidden) closeList(); });
  poll(); setInterval(poll, 60000);

  // ── the look: tactical / real (src/corvo/view.js), a mode button by the dock + key V ──
  const vista = registerAction({ id: 'vista', label: 'Vista tática', key: 'V', icon: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M2 12h0M22 12h0"/>', run: () => view.toggle() });
  vista.setActive(view.tactical); view.on((v) => vista.setActive(v));
  addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'v' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing() && !document.body.classList.contains('driving')) view.toggle(); });

  // ── command palette ──
  let pal = null, places = null;
  const loadPlaces = () => (places ??= fetch('/landmarks.json').then((r) => r.json()).then((j) => j.items.map((it) => ({ name: it[1], x: it[6], y: it[7], kind: it[5] }))).catch(() => []));
  const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function openPalette() {
    if (pal) { pal.querySelector('input').focus(); return; }
    loadPlaces();
    pal = document.createElement('div'); pal.className = 'cv-pal';
    pal.innerHTML = `<div class="box" role="dialog" aria-label="Comandos"><div class="in">${logo('cv-pal-mark')}<input type="text" placeholder="Camada, modo, local, alerta… ou uma pergunta" autocomplete="off" spellcheck="false" enterkeyhint="go"/><kbd>ESC</kbd></div><div class="res"></div>
      <footer><span><kbd>↑</kbd><kbd>↓</kbd> escolher</span><span><kbd>↵</kbd> executar</span><span><kbd>V</kbd> vista</span><span><kbd>/</kbd> camadas</span></footer></div>`;
    document.body.appendChild(pal);
    const inp = pal.querySelector('input'), res = pal.querySelector('.res');
    let items = [], sel = 0;
    const close = () => { pal?.remove(); pal = null; };
    async function search() {
      const raw = inp.value.trim(), q = fold(raw), m = (s) => !q || fold(s).includes(q);
      const Al = (q ? alerts.filter((a) => m(a.title) || m(a.kind) || m(a.where)) : alerts.filter((a) => a.sev >= 1)).slice(0, 4).map((a) => ({ g: 'ALERTAS', k: a.kind, s: a.sev, t: a.title, d: a.where, run: () => go(a) }));
      const Ac = listActions().filter((a) => m(a.label)).map((a) => ({ g: 'MODOS', k: a.active ? 'ATIVO' : 'MODO', t: a.label, d: a.key ? `tecla ${a.key}` : '', run: () => a.run(), on: a.active }));
      const L = listLayers().filter((l) => m(l.label) || m(l.about || '') || m(l.group)).slice(0, q ? 8 : 6).map((l) => ({ g: 'CAMADAS', k: l.on ? 'LIGADA' : 'CAMADA', t: l.label, d: l.on ? 'desligar' : '', run: () => setLayer(l.id, !l.on), on: l.on }));
      const P = q.length >= 2 ? [...new Map((await loadPlaces()).filter((p) => m(p.name)).map((p) => [p.name, p])).values()].slice(0, 6).map((p) => ({ g: 'LOCAIS', k: 'IR PARA', t: p.name, run: () => marks?.flyTo?.(p.x, p.y, 700, { orbit: true }) })) : [];
      const Q = raw.length >= 3 && alf ? [{ g: 'ANALISTA', k: 'PERGUNTAR', t: `“${raw}”`, run: () => alf.ask(raw) }] : [];
      if (pal == null) return;
      items = [...Al, ...Ac, ...L, ...P, ...Q]; sel = Math.min(sel, Math.max(0, items.length - 1));
      let g = '';
      res.innerHTML = items.length ? items.map((it, i) => (it.g !== g ? `<h6>${(g = it.g)}</h6>` : '') + `<button class="${i === sel ? 'sel' : ''}${it.on ? ' on' : ''}${it.s != null ? ' s' + it.s : ''}" data-i="${i}"><span class="k">${it.k}</span><span class="t">${esc(it.t)}</span>${it.d ? `<small>${esc(it.d)}</small>` : ''}</button>`).join('') : '<p class="muted">Nada encontrado.</p>';
      res.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    }
    inp.addEventListener('input', () => { sel = 0; search(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); search(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); search(); e.preventDefault(); }
      else if (e.key === 'Enter' && items[sel]) { items[sel].run(); close(); }
    });
    res.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && items[+b.dataset.i]) { items[+b.dataset.i].run(); close(); } });
    pal.addEventListener('pointerdown', (e) => { if (e.target === pal) close(); });
    search(); inp.focus();
  }
  addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); } });
  window.__ops = { poll, get alerts() { return alerts; }, get level() { return level; }, openPalette, openList, strike, view };
}
