// CORVO console: the whole interface around the 3D city, built for one loop: watch → alert → investigate → analyse → brief.
//
//   top bar    brand · threat state · command search (⌘K) · Lisbon + Zulu clock · environment · feed health · look · sound · analyst
//   rail       the five stages of the loop (keys 1–5), then the modes (photo, drive…)
//   workspace  the open stage's panel, beside the rail: I VIGIAR (readings + lenses + feeds) · II ALERTAS (triage queue)
//              · III DOSSIÊ (subject + case file) · IV ANÁLISE (instruments) · V BRIEFING (situation report, export)
//   timeline   the clock of the scene (live or scrubbed), the view's coordinates (decimal + MGRS), north
//   inspector  entity cards from the layers (vehicles, stations, cameras…) stack top right, under the bar
//   strike     a NEW red alert: the edge flashes red twice, a chime, a hard card at the top that stays until triaged
// Phones: the rail becomes a tab bar, the workspace a bottom sheet, the timeline folds into the clock.
//
// Hooks kept from the earlier shell: registerLayer/registerAction (src/layers/registry.js) feed the stages; alerts come
// from src/corvo/alerts.js (backend + deep-intel bus); the tactical look is src/corvo/view.js; the logo slot is
// src/corvo/raven.js; window.__ops keeps { poll, alerts, level, openPalette, openList, strike, view }.
import './shell.css';
import { listLayers, listActions, setLayer, registerAction, onLayersChange, geo } from '../layers/registry.js';
import { logo } from './raven.js';
import { view } from './view.js';
import { createAlerts, STATE, kindLabel } from './alerts.js';
import { svg, I } from './icons.js';
import { lisHMS, mgrs, esc } from './geo.js';
import { createPalette } from './palette.js';
import { createStages } from './stages.js';
import { createDossier } from './dossier.js';
import { initDrag } from './drag.js';
import { $t, lang, LANGS, setLang, LOC, CITY } from '../i18n/index.js';

const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
export const STAGES = [
  { id: 'watch', n: 'I', label: $t('Watch'), icon: I.watch, sub: $t('What the city is saying right now') },
  { id: 'alerts', n: 'II', label: $t('Alerts'), icon: I.alerts, sub: $t('What changed, by severity') },
  { id: 'dossier', n: 'III', label: $t('Dossier'), icon: I.dossier, sub: $t('One subject, everything known about it') },
  { id: 'analysis', n: 'IV', label: $t('Analysis'), icon: I.analysis, sub: $t('Instruments for a place or an hour') },
  { id: 'brief', n: 'V', label: 'Briefing', icon: I.brief, sub: $t('The report, ready to hand over') },
];
// entity cards the layers open (they keep their own logic; the console gives them one place to live)
const CARDS = '.live-card, .lm-card, .map-card, .st-card, .ev-card, .cam-card, .inf-card, .sight-card, .an-card, .pat-card, .seis-card, .reach-card';

// The skeleton is built first (the clock mounts into it at start-up); start() wires it once the layers and the analyst exist.
export function createShell() {
  const root = document.documentElement;
  const phone = matchMedia('(max-width: 640px)');
  // compact: a phone either way up (landscape is wide but short). The top bar keeps brand · state · clock · analyst · search;
  // every other control moves into the "more" sheet (below), so no desktop control is ever without a route on a phone.
  const compact = matchMedia('(max-width: 640px), (max-height: 520px) and (max-width: 1100px)');
  const top = document.createElement('header'); top.className = 'cx-top';
  top.innerHTML = $t`
    <div class="cx-brand"><span class="cx-markcell">${logo('cx-mark')}</span><b class="cx-word" data-slot="wordmark">CORVO</b></div>
    <button type="button" class="cx-threat s0" title="City state · open alerts"><b>NORMAL</b><span class="cx-say"></span></button>
    <button type="button" class="cx-search" aria-label="Search (⌘K)">${svg(I.search)}<span>Search place, alert, layer…</span><kbd>⌘K</kbd></button>
    <div class="cx-tr">
      <div class="cx-clock" title="{city} time · Zulu time (UTC)"><b class="lis">--:--:--</b><small>{code}</small><span class="z">--:--Z</span></div>
      <div class="cx-envslot"></div>
      <button type="button" class="cx-feeds" title="Source health"><span class="bars"></span><small>--</small></button>
      <div class="cx-set"><div class="cx-vista" role="group" aria-label="View"><button type="button" data-v="1" title="Tactical view (V)">TAC</button><button type="button" data-v="0" title="Real view (V)">REAL</button></div><div class="cx-vista cx-lang" role="group" aria-label="Language">${Object.keys(LANGS).map((l) => `<button type="button" data-l="${l}" title="${LANGS[l]}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('')}</div><button type="button" class="cx-ic cx-mute" aria-label="Alert sound"></button></div>
      <button type="button" class="cx-ask" aria-label="Analyst">${svg(I.ask)}<span>Analyst</span></button>
    </div>`;
  const rail = document.createElement('nav'); rail.className = 'cx-rail'; rail.setAttribute('aria-label', $t('Analysis flow'));
  rail.innerHTML = STAGES.map((s, i) => `<button type="button" class="cx-stage" data-s="${s.id}" title="${s.label} (${i + 1})"><span class="n">${s.n}</span><span class="l">${s.label}</span><b class="badge" hidden></b></button>`).join('')
    + $t('<span class="cx-rail-gap"></span><div class="cx-modes" role="group" aria-label="Modes"></div>');
  const ws = document.createElement('aside'); ws.className = 'cx-ws'; ws.hidden = true;
  ws.innerHTML = $t('<i class="cx-grab" aria-hidden="true"></i><header><span class="cx-cap"></span><h2></h2><p></p><button type="button" class="cx-ic x" aria-label="Close">') + svg(I.close) + '</button></header><div class="cx-ws-body"></div>';
  const bot = document.createElement('footer'); bot.className = 'cx-time';
  bot.innerHTML = $t('<div class="cx-timeslot"></div><div class="cx-pos"><span class="cx-mgrs" title="MGRS (WGS-84) of the view centre"></span><div class="cx-coordslot"></div><button type="button" class="cx-ic cx-north" title="Face north" aria-label="Face north">') + svg(I.north) + '</button></div>';
  const frame = document.createElement('div'); frame.className = 'cx-frame'; frame.setAttribute('aria-hidden', 'true'); frame.innerHTML = '<i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i>';
  const edge = document.createElement('div'); edge.className = 'cx-edge'; edge.setAttribute('aria-hidden', 'true');
  const toasts = document.createElement('div'); toasts.className = 'cx-toasts';
  const legends = document.createElement('div'); legends.className = 'cx-legends';
  const moreB = document.createElement('button'); moreB.type = 'button'; moreB.className = 'cx-ic cx-more-b';
  moreB.setAttribute('aria-label', $t('More controls')); moreB.title = $t('More controls'); moreB.setAttribute('aria-expanded', 'false'); moreB.innerHTML = svg(I.more);
  top.appendChild(moreB);
  const more = document.createElement('aside'); more.className = 'cx-more'; more.hidden = true; more.setAttribute('aria-label', $t('Controls'));
  const mrow = (k, label, inner = '') => `<div class="cxm" data-m="${k}"><span class="k">${label}</span><div class="v">${inner}</div></div>`;
  more.innerHTML = `<i class="cx-grab" aria-hidden="true"></i><header><span class="cx-cap">${$t('CONSOLE')}</span><h2>${$t('Controls')}</h2><button type="button" class="cx-ic x" aria-label="${$t('Close')}">${svg(I.close)}</button></header>
    <div class="cx-more-body">${mrow('modes', $t('Modes'))}${mrow('vista', $t('View'))}${mrow('env', $t('Environment'))}${mrow('time', $t('Time'), `<button type="button" class="cx-btn">${$t('Timeline')}</button>`)}${mrow('feeds', $t('Sources'))}${mrow('mute', $t('Alert sound'))}${mrow('lang', $t('Language'))}${mrow('pos', $t('Position'))}</div>`;
  const setMore = (o) => {
    if (o === !more.hidden) return;
    more.hidden = !o; moreB.setAttribute('aria-expanded', String(o)); root.classList.toggle('cx-moreopen', o);
    if (o) { root.classList.remove('cx-timeopen'); dispatchEvent(new CustomEvent('corvo:more')); }
  };
  document.body.append(frame, edge, top, rail, ws, bot, legends, toasts, more);
  root.classList.add('cx');

  const slots = { env: top.querySelector('.cx-envslot'), time: bot.querySelector('.cx-timeslot') };
  // hour marks under the timeline's track (the clock module moves its slider in at start-up)
  const hours = () => { const tr = bot.querySelector('.sun .track'); if (tr) tr.insertAdjacentHTML('beforeend', `<span class="cx-hours" aria-hidden="true">${['00', '03', '06', '09', '12', '15', '18', '21', '24'].map((h) => `<i>${h}</i>`).join('')}</span>`); };
  // Lisbon + Zulu clock, every second
  const lis = top.querySelector('.cx-clock .lis'), zul = top.querySelector('.cx-clock .z');
  const tick = () => { const d = new Date(); lis.textContent = lisHMS.format(d); zul.textContent = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z`; };
  tick(); setInterval(tick, 1000);
  // phones: the clock opens the timeline (it folds away otherwise)
  top.querySelector('.cx-clock').addEventListener('click', () => { if (phone.matches) root.classList.toggle('cx-timeopen'); });

  function start({ marks, alf, coords, camera, canvas, controls, ground }) {
    hours();
    const alerts = createAlerts();
    const ctx = { alerts, marks, alf, coords, camera, canvas, controls, ground, phone, open, close, refresh: () => paint(), flyTo, setLayer };
    function flyTo(lat, lon, range = 1200) {
      if (!isFinite(lat)) return;
      const [x, y] = geo.toLocal(lat, lon);
      if (isFinite(x) && Math.hypot(x, y) < 120000) marks?.flyTo?.(x, y, range, { orbit: true });
    }
    const dossier = createDossier(ctx); ctx.dossier = dossier;
    const stages = createStages(ctx); ctx.stages = stages;
    const palette = createPalette(ctx); ctx.palette = palette;

    // ── stage routing ──
    let current = null;
    const head = ws.querySelector('header'), body = ws.querySelector('.cx-ws-body');
    function open(id, opts = {}) {
      const s = STAGES.find((x) => x.id === id); if (!s) return;
      setMore(false);
      if (current === id && opts.toggle) return close();
      current = id; ws.hidden = false; ws.dataset.s = id;
      head.querySelector('.cx-cap').textContent = `${s.n} · ${s.label.toUpperCase()}`;
      head.querySelector('h2').textContent = s.label; head.querySelector('p').textContent = s.sub;
      root.classList.add('cx-wsopen');
      for (const b of rail.querySelectorAll('.cx-stage')) b.setAttribute('aria-current', String(b.dataset.s === id));
      body.scrollTop = 0; paint(opts);
      if (!phone.matches) store('corvo.stage', id);
    }
    function close() {
      current = null; ws.hidden = true; delete ws.dataset.s; root.classList.remove('cx-wsopen');
      for (const b of rail.querySelectorAll('.cx-stage')) b.setAttribute('aria-current', 'false');
      if (!phone.matches) store('corvo.stage', '');
    }
    function paint(opts = {}) { if (current) stages.render(current, body, opts); paintRail(); }
    rail.addEventListener('click', (e) => { const b = e.target.closest('.cx-stage'); if (b) open(b.dataset.s, { toggle: true }); });
    head.querySelector('.x').onclick = close;
    // phones: drag the sheet's handle down to close it; a tap on the map folds it
    { let y0 = null; const g = ws.querySelector('.cx-grab');
      g.addEventListener('pointerdown', (e) => { y0 = e.clientY; });
      addEventListener('pointerup', (e) => { if (y0 != null && e.clientY - y0 > 40) close(); y0 = null; }); }
    canvas.addEventListener('pointerdown', () => { if (phone.matches && current) close(); root.classList.remove('cx-timeopen'); setMore(false); });

    // ── top bar ──
    const threat = top.querySelector('.cx-threat');
    // on the globe the state is the world's (src/globe/world.js): a click opens the globe's overview stage
    threat.onclick = () => (root.classList.contains('cx-globe') ? dispatchEvent(new CustomEvent('corvo:globe-tab', { detail: 1 })) : open('alerts', { toggle: current === 'alerts' }));
    top.querySelector('.cx-search').onclick = () => palette.open();
    top.querySelector('.cx-feeds').onclick = () => open('watch', { focus: 'feeds' });
    const mute = top.querySelector('.cx-mute');
    const paintMute = () => { mute.innerHTML = svg(alerts.muted ? I.mute : I.sound); mute.title = alerts.muted ? $t('Alert sound off') : $t('Alert sound on'); mute.setAttribute('aria-pressed', String(!alerts.muted)); };
    mute.onclick = () => { alerts.setMuted(!alerts.muted); paintMute(); }; paintMute();
    const vista = top.querySelector('.cx-vista');
    const paintVista = () => { for (const b of vista.children) b.setAttribute('aria-pressed', String(b.dataset.v === (view.tactical ? '1' : '0'))); };
    vista.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) view.set(b.dataset.v === '1'); });
    view.on(paintVista); paintVista();
    // language: English by default, Portuguese on request; the choice is kept and the page reloads in it (src/i18n)
    top.querySelector('.cx-lang').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLang(b.dataset.l); });
    // the look stays a mode too (palette, key V), as before
    const vAct = registerAction({ id: 'vista', label: $t('Tactical view'), key: 'V', icon: I.eye, run: () => view.toggle() });
    vAct.setActive(view.tactical); view.on((v) => vAct.setActive(v));
    const ask = top.querySelector('.cx-ask');
    ask.onclick = () => (alf?.isOpen ? alf.close() : alf?.open());
    // the analyst docks on the right: cards and the right edge make room for it
    const alfRoot = document.querySelector('.alf');
    if (alfRoot) {
      const sync = () => { const o = alfRoot.classList.contains('open'); root.classList.toggle('cx-alfopen', o); ask.setAttribute('aria-pressed', String(o)); if (o && phone.matches) close(); if (o && compact.matches) setMore(false); };
      new MutationObserver(sync).observe(alfRoot, { attributes: true, attributeFilter: ['class'] }); sync();
    }

    // ── threat state + feeds ──
    function paintThreat() {
      const wd = globalThis.__world;
      if (root.classList.contains('cx-globe')) {   // the globe is up: the bar speaks for the world
        const L = wd?.level ?? 0;
        threat.className = `cx-threat s${L}`; root.dataset.threat = L; threat.title = $t('World state · open the overview');
        threat.querySelector('b').textContent = STATE[L];
        threat.querySelector('.cx-say').textContent = wd?.say || $t('Reading the world…');
        threat.title = `${threat.querySelector('.cx-say').textContent} · ${threat.title}`;   // (the sentence whole, when the bar cuts it)
        return;
      }
      threat.title = $t('City state · open alerts');
      const L = alerts.level, live = alerts.list.filter((a) => !a.ack);
      threat.className = `cx-threat s${L}`; root.dataset.threat = L;
      threat.querySelector('b').textContent = STATE[L];
      const r = live.filter((a) => a.sev >= 2).length, w = live.filter((a) => a.sev === 1).length;
      // the answer first: one plain sentence on the state of the city
      threat.querySelector('.cx-say').textContent = r ? $t`${r} ${r > 1 ? $t('alerts') : $t('alert')} to triage${w ? $t` · ${w} on watch` : ''}` : w ? $t`${w} ${w > 1 ? $t('signals') : $t('signal')} on watch, no alert` : $t('The city is within normal');
      threat.title = `${threat.querySelector('.cx-say').textContent} · ${threat.title}`;
    }
    const feedsBtn = top.querySelector('.cx-feeds');
    function paintFeeds(rows, age) {
      const ok = rows.filter((r) => r.s === 2).length;
      feedsBtn.querySelector('.bars').innerHTML = rows.map((r) => `<i class="f${r.s < 0 ? 0 : r.s}" title="${esc(r.k)}"></i>`).join('');
      feedsBtn.querySelector('small').textContent = `${ok}/${rows.length}`;
      feedsBtn.title = $t`Sources: ${rows.map((r) => `${r.k} ${['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}`).join(' · ')}${age != null ? $t` · cycle ${age < 120 ? age + ' s' : Math.round(age / 60) + ' min'} ago` : ''}`;
    }
    alerts.on('feeds', (rows, age) => { paintFeeds(rows, age); if (current === 'watch') paint(); });
    alerts.on('change', () => { paintThreat(); if (current === 'alerts' || current === 'brief' || current === 'dossier') paint(); else paintRail(); });
    alerts.on('strike', (a) => strike(a));
    addEventListener('corvo:world', () => paintThreat());
    new MutationObserver(() => paintThreat()).observe(root, { attributes: true, attributeFilter: ['class'] });

    function paintRail() {
      const live = alerts.list.filter((a) => !a.ack && a.sev >= 1), hi = Math.max(0, ...live.map((a) => a.sev));
      const ab = rail.querySelector('[data-s="alerts"] .badge'); ab.hidden = !live.length; ab.textContent = live.length; ab.className = `badge s${hi}`;
      const db = rail.querySelector('[data-s="dossier"] .badge'), n = dossier.caseSize(); db.hidden = !n; db.textContent = n; db.className = 'badge';
      const on = listLayers().filter((l) => l.on && l.group !== 'analise').length, wb = rail.querySelector('[data-s="watch"] .badge');
      wb.hidden = !on; wb.textContent = on; wb.className = 'badge dim';
      const tools = listLayers().filter((l) => l.on && l.group === 'analise').length, tb = rail.querySelector('[data-s="analysis"] .badge');
      tb.hidden = !tools; tb.textContent = tools; tb.className = 'badge acc';
    }

    // ── strike: a new red alert hits hard ──
    function strike(a) {
      for (const el of [edge, threat]) { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
      alerts.chime();
      if (!a) return;
      const t = document.createElement('div'); t.className = 'cx-toast'; t.setAttribute('role', 'alert');
      t.innerHTML = $t`<div class="hd"><b>ALERT</b><span>${esc(kindLabel(a.kind))}</span><em>${new Intl.DateTimeFormat(LOC, { timeZone: CITY.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())} {code}</em></div>
        <p class="ti">${esc(a.title)}</p>${a.where ? `<p class="wh">${esc(a.where)}</p>` : ''}${a.why ? `<p class="wy">${esc(a.why)}</p>` : ''}
        <div class="acts"><button type="button" class="go">${svg(I.dossier)}Investigate</button><button type="button" class="ack">${svg(I.check)}Seen</button></div>`;
      t.querySelector('.go').onclick = () => { dossier.openAlert(a); t.remove(); };
      t.querySelector('.ack').onclick = () => { alerts.ack(a.id); t.remove(); };
      t.querySelector('.hd').onclick = () => { if (phone.matches && root.matches('.cx-wsopen, .cx-moreopen')) { dossier.openAlert(a); t.remove(); } };   // folded strip (shell.css)
      toasts.prepend(t); while (toasts.children.length > 3) toasts.lastChild.remove();
    }

    // ── modes (photo, drive, …) on the rail ──
    const modes = document.querySelector('.cx-modes');
    function paintModes() {
      for (const a of listActions()) {
        if (a.id === 'vista') continue;   // the look has its own switch in the top bar
        let b = modes.querySelector(`[data-a="${a.id}"]`);
        if (!b) {
          b = document.createElement('button'); b.type = 'button'; b.dataset.a = a.id; b.className = 'cx-mode';
          b.innerHTML = svg(a.icon); b.title = a.key ? `${a.label} (${a.key})` : a.label; b.setAttribute('aria-label', a.label);
          b.onclick = () => { if (phone.matches) close(); a.run(); };
          modes.appendChild(b);
        }
        b.setAttribute('aria-pressed', String(!!a.active));
      }
    }

    // ── legends of the layers that are on, bottom left of the map ──
    const legendEls = new Map();
    function paintLegends() {
      for (const l of listLayers()) {
        if (!l.legend) continue;
        let lg = legendEls.get(l.id);
        if (!lg) {
          lg = typeof l.legend === 'string' ? Object.assign(document.createElement('div'), { innerHTML: l.legend }) : l.legend;
          lg.classList.add('legend'); lg.dataset.layer = l.id; legendEls.set(l.id, lg); legends.appendChild(lg);
          // every legend says what it is: the layer's name on top, unless it already carries a heading
          if (!lg.querySelector('h4, .lg-t')) lg.insertAdjacentHTML('afterbegin', `<b class="lg-t">${esc(l.label)}</b>`);
        }
        lg.hidden = !l.on;
      }
    }
    let raf = 0;
    onLayersChange(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paintModes(); paintLegends(); if (current === 'watch' || current === 'analysis') paint(); else paintRail(); }); });

    // ── the inspector: an entity card from a layer becomes the dossier's "in focus" (and can be pinned to the case) ──
    let focusEl = null;
    const seen = new WeakSet();
    const watchCard = (el) => { if (seen.has(el)) return; seen.add(el); new MutationObserver(() => cardChanged(el)).observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] }); cardChanged(el); };
    function cardChanged(el) {
      const vis = !el.hidden && el.isConnected && getComputedStyle(el).display !== 'none';
      if (vis) focusEl = el; else if (focusEl === el) focusEl = null;
      root.classList.toggle('cx-card', !!document.querySelector(`:is(${CARDS}):not([hidden])`));
      dossier.setFocus(focusEl);
    }
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.matches?.(CARDS)) watchCard(n); }).observe(document.body, { childList: true });
    document.querySelectorAll(CARDS).forEach(watchCard);

    const drag = initDrag();   // move by the title bar, resize by any edge (src/corvo/drag.js)

    // ── minimise: a big tool panel folds to a slim bar and its layer stays on the map (✕ still closes = layer off) ──
    const BIG = '.smt-panel, .inf-sim', ICO_MIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 12.5h10"/></svg>', ICO_MAX = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5h9v9h-9z"/></svg>';
    const minSeen = new WeakSet();
    let minRaf = 0;
    const minScan = () => { if (!minRaf) minRaf = requestAnimationFrame(minSync); };
    const paintMinB = (p) => {
      const b = p.querySelector('.cx-min-b'), on = p.classList.contains('cx-min'); if (!b) return;
      b.innerHTML = on ? ICO_MAX : ICO_MIN; b.title = on ? $t('Open the panel') : $t('Minimise: the layer stays on the map'); b.setAttribute('aria-label', on ? $t('Open the panel') : $t('Minimise'));
    };
    // one panel open at a time: opening one folds the others into the bar stack above it
    const foldOthers = (p) => { for (const q of document.querySelectorAll(BIG)) if (q !== p && !q.hidden && !q.classList.contains('cx-min')) { q.classList.add('cx-min'); paintMinB(q); } };
    function setMin(p, on) { p.classList.toggle('cx-min', on); if (!on) foldOthers(p); paintMinB(p); minSync(); }
    const shown = new WeakMap();
    function minSync() {
      minRaf = 0; let i = 0;
      for (const p of document.querySelectorAll(BIG)) {
        if (!minSeen.has(p)) { minSeen.add(p); new MutationObserver(minScan).observe(p, { childList: true, attributes: true, attributeFilter: ['hidden'] }); }
        const h = p.querySelector(':scope > header');
        if (h && !h.querySelector('.cx-min-b')) {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'cx-min-b';
          b.onclick = (e) => { e.stopPropagation(); setMin(p, !p.classList.contains('cx-min')); };
          h.insertBefore(b, h.querySelector('.smt-x, .x'));
          // a folded bar opens again from anywhere on it, except its own buttons
          h.addEventListener('click', (e) => { if (p.classList.contains('cx-min') && !e.target.closest('button')) setMin(p, false); });
          const x = h.querySelector('.smt-x, .x'); if (x) x.title = $t('Close and turn the layer off');
        }
        if (p.hidden && p.classList.contains('cx-min')) p.classList.remove('cx-min');   // closed: it opens whole next time
        const vis = !p.hidden && p.isConnected;
        if (vis && !shown.get(p) && !p.classList.contains('cx-min')) foldOthers(p);         // a panel that just opened takes the stage
        shown.set(p, vis);
        paintMinB(p);
      }
      for (const p of document.querySelectorAll(BIG)) if (p.classList.contains('cx-min')) p.style.setProperty('--mi', i++);
      root.style.setProperty('--cx-minh', `${i * 58}px`);
    }
    new MutationObserver((ms) => { for (const m of ms) for (const n of [...m.addedNodes, ...m.removedNodes]) if (n.nodeType === 1 && n.matches?.(BIG)) return minScan(); }).observe(document.body, { childList: true });
    minScan();

    // ── the timeline's right side: the view's position (the coords readout) + MGRS + north ──
    if (coords?.el) bot.querySelector('.cx-coordslot').appendChild(coords.el);
    bot.querySelector('.cx-north').onclick = () => coords?.faceNorth?.();
    const mg = bot.querySelector('.cx-mgrs');
    let mgLast = '';
    setInterval(() => { const T = controls.target; const [lat, lon] = geo.toLatLon(T.x, -T.z); const s = mgrs(lat, lon); if (s !== mgLast) { mgLast = s; mg.textContent = s; } }, 500);

    // ── a deliberate right-click (a still long-press on phones) on the city: a dossier of that place ──
    // Right-drag rotates the view, so the dossier opens only for a click that neither moved (< 5 px) nor was held (< 400 ms),
    // decided on release. Browsers fire 'contextmenu' on press (macOS/Linux) or release (Windows), so it is never the trigger.
    let rp = null;
    const openAt = (x, y) => { const p = dossier.pickPlace(x, y); if (p) dossier.openPlace(p.lat, p.lon, { alt: p.alt, roof: p.roof }); };
    canvas.addEventListener('pointerdown', (e) => { rp = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), b: e.button, touch: e.pointerType !== 'mouse', moved: 0 }; }, true);
    addEventListener('pointermove', (e) => { if (rp && e.pointerId === rp.id) rp.moved = Math.max(rp.moved, Math.hypot(e.clientX - rp.x, e.clientY - rp.y)); }, true);
    addEventListener('pointerup', (e) => {
      const r = rp; if (!r || e.pointerId !== r.id) return; rp = null;
      if (!r.touch && r.b === 2 && r.moved < 5 && performance.now() - r.t < 400) openAt(e.clientX, e.clientY);
    }, true);
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (rp?.touch && rp.moved < 10) { const r = rp; rp = null; openAt(r.x, r.y); }   // phones: long-press without sliding
    });

    // ── keys ──
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing() || document.body.classList.contains('photo')) return;
      const k = e.key.toLowerCase();
      if (/^[1-5]$/.test(k)) { open(STAGES[+k - 1].id, { toggle: true }); e.preventDefault(); }
      else if (k === 'v') view.toggle();
      else if (k === '/') { e.preventDefault(); open('watch', { focus: 'search' }); }
      else if (k === 'escape' && !more.hidden) setMore(false);
      else if (k === 'escape' && current) close();
    });
    addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.open(); } });

    // ── compact screens: the "more" sheet holds the controls the top bar, rail and time bar drop ──
    // The SAME elements move in (handlers, state and the layers' own hooks travel with them) and move back when the screen
    // grows, so a control added on the desktop shows up here without any phone code.
    const MOVES = [['vista', top.querySelector('.cx-vista:not(.cx-lang)')], ['lang', top.querySelector('.cx-lang')], ['mute', top.querySelector('.cx-mute')],
      ['env', slots.env], ['feeds', top.querySelector('.cx-feeds')], ['modes', modes], ['pos', bot.querySelector('.cx-pos')]]
      .filter(([, el]) => el).map(([k, el]) => ({ el, mark: el.parentNode.insertBefore(document.createComment(k), el), slot: more.querySelector(`[data-m="${k}"] .v`) }));
    function relocate() {
      const c = compact.matches;
      for (const m of MOVES) { if (c && m.el.parentNode !== m.slot) m.slot.appendChild(m.el); else if (!c && m.el.parentNode === m.slot) m.mark.after(m.el); }
      root.classList.toggle('cx-compact', c);
      if (!c) setMore(false);
    }
    compact.addEventListener('change', relocate); relocate();
    addEventListener('corvo:more', () => { if (phone.matches) close(); if (alf?.isOpen) alf.close(); });
    moreB.onclick = () => setMore(more.hidden);
    more.querySelector('.x').onclick = () => setMore(false);
    more.querySelector('[data-m="time"] button').onclick = () => { setMore(false); root.classList.add('cx-timeopen'); };
    // a mode (globe, photo…) takes the screen: the sheet steps aside
    more.addEventListener('click', (e) => { if (e.target.closest('.cx-mode')) setMore(false); });
    { let y0 = null; const g = more.querySelector('.cx-grab');
      g.addEventListener('pointerdown', (e) => { y0 = e.clientY; });
      addEventListener('pointerup', (e) => { if (y0 != null && e.clientY - y0 > 40) setMore(false); y0 = null; }); }

    paintModes(); paintLegends(); paintThreat(); paintRail();
    // desktop opens on the last stage used (Vigiar the first time); phones start on the map
    const last = read('corvo.stage');
    if (!compact.matches) { if (last !== '') open(last || 'watch'); }
    window.__ops = { poll: alerts.poll, get alerts() { return alerts.list; }, get level() { return alerts.level; }, openPalette: () => palette.open(), openList: () => open('alerts'), strike: (a) => (a ? strike(a) : alerts.test()), view, open, close, dossier, engine: alerts,
      minimise: (sel, on = true) => { const p = document.querySelector(sel); if (p) setMin(p, on); }, resetPanels: () => drag.reset() };
    return ctx;
  }
  return { slots, start };
}
