// CORVO ops bar (top centre) + command palette (⌘K / Ctrl+K).
// The bar is the city's pulse in one line: live state, anomalies from the pattern-of-life detector, GNSS interference,
// earthquakes, big crowds on now. Calm and grey while nothing happens; a new high-severity alert flashes red once.
// Tap the bar for the alert list; tap an alert to fly there. The palette finds layers, modes, places and questions.
import { listLayers, listActions, setLayer, geo } from '../layers/registry.js';
import { raven } from './raven.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.round(m / 60)} h`; };
const km = (a, b, c, d) => { const R = 6371, p = Math.PI / 180, x = Math.sin(((c - a) * p) / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(((d - b) * p) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const LIS = [38.7223, -9.1393];

export function initOps({ marks, alf }) {
  // ── the bar ──
  const bar = document.createElement('div'); bar.className = 'cv-ops';
  bar.innerHTML = `<button class="cv-live" type="button" aria-label="Alertas"><i class="cv-dot"></i><b>AO VIVO</b><span class="cv-clock"></span></button>
    <div class="cv-segs"></div><button class="cv-k" type="button" aria-label="Comandos">⌘K</button>`;
  const list = document.createElement('div'); list.className = 'cv-alerts'; list.hidden = true;
  document.body.append(bar, list);
  const segs = bar.querySelector('.cv-segs'), clock = bar.querySelector('.cv-clock');
  let alerts = [], seenHigh = new Set(), first = true;

  const tickClock = () => { clock.textContent = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()) + ' LIS'; };
  tickClock(); setInterval(tickClock, 1000);

  async function poll() {
    const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [pat, qk, gn] = await Promise.all([get('/api/events?pattern=now'), get('/api/quakes?days=1&min=2'), get('/api/planes?kind=gnss')]);
    const A = [];
    for (const e of pat?.events || []) A.push({ id: 'p:' + e.id, sev: e.sev ?? 0, kind: 'ANOMALIA', title: e.title, where: e.where, lat: e.lat, lon: e.lon, t: e.since, learning: e.learning });
    for (const q of qk?.quakes || []) { const d = km(LIS[0], LIS[1], q.lat, q.lon); if (d < 400 && (q.mag ?? 0) >= 2.5) A.push({ id: 'q:' + (q.id || q.t), sev: q.mag >= 4.5 ? 2 : q.mag >= 3.5 ? 1 : 0, kind: 'SISMO', title: `M${(q.mag ?? 0).toFixed(1)} · ${Math.round(d)} km de Lisboa`, where: q.place || '', lat: q.lat, lon: q.lon, t: q.t / 1000 }); }
    const deg = (gn?.live || []).filter((a) => a[4] < 8 || a[5]);
    if (deg.length) A.push({ id: 'g:now', sev: deg.length >= 5 ? 2 : deg.length >= 2 ? 1 : 0, kind: 'GNSS', title: `${deg.length} aeronave(s) com GPS degradado`, where: deg.slice(0, 3).map((a) => a[6] || a[0]).join(' · '), lat: deg[0][1], lon: deg[0][2], t: gn.t, layer: 'gnss' });
    for (const s of gn?.hist?.sources || []) A.push({ id: `g:src:${s.lat},${s.lon}`, sev: s.conf === 'alta' ? 2 : 1, kind: 'INTERFERÊNCIA', title: `Fonte provável de interferência GNSS ±${s.rmsKm} km`, where: `${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}° · confiança ${s.conf}`, lat: s.lat, lon: s.lon, t: gn.hist.t, layer: 'gnss' });
    const now = Date.now() / 1000;
    for (const e of window.__events?.data?.ev || []) if (e.n >= 5000 && e.a - 7200 <= now && e.b + 3600 >= now) { const [lat, lon] = geo.toLatLon(e.x, e.y); A.push({ id: 'e:' + e.id, sev: e.n >= 30000 ? 1 : 0, kind: 'MULTIDÃO', title: `${e.t} · ~${Math.round(e.n / 1000)} mil pessoas`, where: e.s, lat, lon, t: e.a, layer: 'pessoas' }); }
    A.sort((a, b) => b.sev - a.sev || (b.t || 0) - (a.t || 0));
    const fresh = A.filter((a) => a.sev >= 2 && !seenHigh.has(a.id));
    fresh.forEach((a) => seenHigh.add(a.id));
    alerts = A; render(!first && fresh.length > 0); first = false;
  }
  function render(flash) {
    const n = (k) => alerts.filter((a) => a.kind === k);
    const seg = (label, arr, extra = '') => { const hi = Math.max(-1, ...arr.map((a) => a.sev)); return `<span class="seg s${hi}"><b>${arr.length}</b>${label}${extra}</span>`; };
    segs.innerHTML = seg('ANOMALIAS', n('ANOMALIA')) + seg('GNSS', [...n('GNSS'), ...n('INTERFERÊNCIA')]) + seg('SISMOS', n('SISMO')) + seg('MULTIDÕES', n('MULTIDÃO'));
    bar.classList.toggle('hot', alerts.some((a) => a.sev >= 2));
    if (flash) { bar.classList.remove('cv-alert-flash'); void bar.offsetWidth; bar.classList.add('cv-alert-flash'); }
    if (!list.hidden) paintList();
  }
  function paintList() {
    list.innerHTML = `<header><span class="smt-tag">ALERTAS</span><b>${alerts.length}</b><button class="smt-x" aria-label="Fechar">✕</button></header>` +
      (alerts.length ? alerts.map((a, i) => `<button class="al s${a.sev}" data-i="${i}"><i></i><span class="k">${a.kind}</span><span class="t"><b>${esc(a.title)}</b><small>${esc(a.where || '')}${a.t ? ` · ${ago(a.t)}` : ''}${a.learning ? ' · a aprender' : ''}</small></span></button>`).join('')
        : '<p class="muted">Sem alertas. A cidade está dentro do normal.</p>');
    list.querySelector('.smt-x').onclick = () => (list.hidden = true);
  }
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button.al'); if (!b) return;
    const a = alerts[+b.dataset.i]; if (!a) return;
    if (a.layer) setLayer(a.layer, true);
    if (isFinite(a.lat) && km(LIS[0], LIS[1], a.lat, a.lon) < 120) { const [x, y] = geo.toLocal(a.lat, a.lon); marks?.flyTo?.(x, y, a.kind === 'SISMO' ? 30000 : 1200, { orbit: true }); }
    list.hidden = true;
  });
  bar.querySelector('.cv-live').onclick = () => { list.hidden = !list.hidden; if (!list.hidden) paintList(); };
  bar.querySelector('.cv-k').onclick = () => openPalette();
  poll(); setInterval(poll, 60000);

  // ── command palette ──
  let pal = null, places = null;
  const loadPlaces = () => (places ??= fetch('/landmarks.json').then((r) => r.json()).then((j) => j.items.map((it) => ({ name: it[1], x: it[6], y: it[7], kind: it[5] }))).catch(() => []));
  function openPalette() {
    if (pal) { pal.querySelector('input').focus(); return; }
    loadPlaces();
    pal = document.createElement('div'); pal.className = 'cv-pal';
    pal.innerHTML = `<div class="box"><div class="in">${raven()}<input type="text" placeholder="Camadas, modos, locais… ou pergunte ao analista" autocomplete="off" spellcheck="false"/><kbd>ESC</kbd></div><div class="res"></div></div>`;
    document.body.appendChild(pal);
    const inp = pal.querySelector('input'), res = pal.querySelector('.res');
    let items = [], sel = 0;
    const close = () => { pal?.remove(); pal = null; };
    async function search() {
      const q = inp.value.trim().toLowerCase(), m = (s) => !q || String(s).toLowerCase().includes(q);
      const L = listLayers().filter((l) => m(l.label) || m(l.about || '') || m(l.group)).slice(0, 8).map((l) => ({ k: l.on ? 'DESLIGAR' : 'CAMADA', t: l.label, run: () => setLayer(l.id, !l.on), on: l.on }));
      const Ac = listActions().filter((a) => m(a.label)).map((a) => ({ k: 'MODO', t: a.label, run: () => a.run() }));
      const P = q.length >= 2 ? [...new Map((await loadPlaces()).filter((p) => m(p.name)).map((p) => [p.name, p])).values()].slice(0, 6).map((p) => ({ k: 'LOCAL', t: p.name, run: () => marks?.flyTo?.(p.x, p.y, 700, { orbit: true }) })) : [];
      const Al = alerts.filter((a) => q && (m(a.title) || m(a.kind))).slice(0, 4).map((a) => ({ k: a.kind, t: a.title, run: () => { list.hidden = false; paintList(); } }));
      const Q = q.length >= 3 && alf ? [{ k: 'ANALISTA', t: `Perguntar: “${inp.value.trim()}”`, run: () => alf.ask(inp.value.trim()) }] : [];
      items = [...Al, ...L, ...Ac, ...P, ...Q]; sel = Math.min(sel, Math.max(0, items.length - 1));
      res.innerHTML = items.length ? items.map((it, i) => `<button class="${i === sel ? 'sel' : ''}${it.on ? ' on' : ''}" data-i="${i}"><span class="k">${it.k}</span>${esc(it.t)}</button>`).join('') : '<p class="muted">Nada encontrado.</p>';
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
  window.__ops = { poll, get alerts() { return alerts; }, openPalette };
}
