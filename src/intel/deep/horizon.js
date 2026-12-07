// HORIZONTE — what the next 30 to 120 minutes hold, fused from every engine and the scheduled world:
//   landings at Humberto Delgado (Intenção ETAs) · ships reaching terminals · satellite passes that can image the city ·
//   crowds arriving at / leaving events (CML + venue calendars, /api/events) and the traffic they push out · rain onset in
//   15-minute steps (Open-Meteo) and its drag on traffic · planned power cuts (E-Redes open data) · today's traffic
//   anomalies decaying toward normal.
// Honesty: every item says where its time comes from (a schedule, a measured trajectory, a forecast, or a decay model).
// The ETA engine is scored against reality: each LPPT landing's predicted touchdown is compared with the moment it
// touched down, next to a naive straight-line ETA — the running error is in the footer, kept across sessions.
import { registerLayer, geo } from '../../layers/registry.js';
import { createLabels } from '../../layers/labels.js';
import { theatre } from './panel.js';
import { report, esc, hm, kmBetween, LIS } from './bus.js';
import { planes } from './tracks.js';
import { $t, CITY, KILO } from '../../i18n/index.js';

const KC = { air: '#7FE7FF', sea: '#6fa8b8', orb: '#c9a2ff', event: '#ffb020', rain: '#7fb8da', power: '#ff7a59', traffic: '#e8553f' };
const KN = { air: $t('Landing'), sea: $t('Ship'), orb: $t('Satellite'), event: $t('Event'), rain: $t('Rain'), power: $t('Power cut'), traffic: $t('Traffic') };
const SCORE = 'corvo.eta.v1';
const MUNI = ['Lisboa', 'Oeiras', 'Amadora', 'Loures', 'Odivelas', 'Almada', 'Seixal', 'Barreiro', 'Cascais', 'Sintra'];

export function initHorizon({ camera, canvas, invalidate = () => {}, engines }) {
  let on = false, panel = null, H = 60, items = [], wx = null, wxAt = 0, ev = null, evAt = 0, pw = null, pwAt = 0, pat = null, patAt = 0, sel = null;
  const labels = createLabels(camera, canvas, 'hor');
  const eta = new Map();   // hex → { first prediction, naive, t0 }
  let score; try { score = JSON.parse(localStorage.getItem(SCORE) || 'null') || { n: 0, ours: 0, naive: 0, rows: [] }; } catch { score = { n: 0, ours: 0, naive: 0, rows: [] }; }

  async function feeds() {
    const now = Date.now();
    const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (now - wxAt > 10 * 60e3) { wxAt = now; wx = await get('https://api.open-meteo.com/v1/forecast?latitude=38.72&longitude=-9.14&minutely_15=precipitation,rain&forecast_minutely_15=12&timezone=UTC') || wx; }
    if (now - evAt > 10 * 60e3) { evAt = now; ev = await get('/api/events') || ev; }
    if (now - patAt > 5 * 60e3) { patAt = now; pat = await get('/api/events?pattern=now') || pat; }
    if (now - pwAt > 30 * 60e3) {
      pwAt = now;
      const day = new Date(now).toISOString().slice(0, 10), next = new Date(now + 86400e3).toISOString().slice(0, 10);
      const w = encodeURIComponent(`(municipality in (${MUNI.map((m) => `"${m}"`).join(',')})) and data >= "${day}" and data <= "${next}"`);
      pw = await get(`https://e-redes.opendatasoft.com/api/explore/v2.1/catalog/datasets/network-scheduling-work/records?limit=100&where=${w}`) || pw;
    }
  }

  function build() {
    const now = Date.now() / 1000, end = now + 120 * 60, L = [];
    // landings and ships (Intenção)
    for (const i of engines.intent?.intents?.values() || []) {
      if (!i.eta || i.eta < now || i.eta > end) continue;
      if (i.dom === 'air') L.push({ k: 'air', t: i.eta, title: `${i.subj}${i.type ? ` (${i.type})` : ''} aterra${i.cls === 'final' ? ` · ${i.what.split('·')[0].replace($t('Final approach '), '')}` : ''}`, where: i.what, lat: i.lat, lon: i.lon, src: i.cls === 'final' ? $t('measured trajectory, on final') : $t('measured trajectory (descending)'), conf: i.cls === 'final' ? 0.85 : 0.55 });
      else L.push({ k: 'sea', t: i.eta, title: `${i.subj} chega`, where: i.what, lat: i.lat, lon: i.lon, src: $t('AIS heading + speed, likely terminal by type'), conf: 0.45 });
    }
    // satellites
    for (const p of window.__orbits?.passes || []) if (p.ok && p.a > now * 1000 && p.a < end * 1000 && (/0,[2-8]|< 0,/.test(p.s.res) || p.s.kind === 'sar' || p.s.kind === 'mil'))
      L.push({ k: 'orb', t: p.a / 1000, t2: p.b / 1000, title: $t`${p.name} over {city}`, where: `${p.s.res} · ${p.s.own}`, lat: LIS.lat, lon: LIS.lon, src: $t('SGP4 orbit (NORAD elements)'), conf: 0.95 });
    // events: arrival and egress pulses
    for (const e of ev?.ev || []) {
      if (!e.n || e.n < 1000 || e.b - e.a > 18 * 3600) continue;
      const [lat, lon] = geo.toLatLon(e.x, e.y), r = e.imp?.r || 600;
      if (e.a > now && e.a - 3600 < end) L.push({ k: 'event', t: e.a - 3600, t2: e.a, title: $t`Arrival of ~${e.n >= 10000 ? Math.round(e.n / 1000) + KILO : e.n} people · ${e.t}`, where: $t`${e.s || ''} · heavy traffic within ${r} m in the hour before`, lat, lon, src: e.src || $t('calendar'), conf: 0.7, n: e.n });
      if (e.b > now && e.b < end) L.push({ k: 'event', t: e.b, t2: e.b + 2700, title: $t`Departure of ~${e.n >= 10000 ? Math.round(e.n / 1000) + KILO : e.n} people · ${e.t}`, where: $t`${e.s || ''} · egress peak 45 min, transport and roads within ${r} m`, lat, lon, src: e.src || $t('calendar'), conf: 0.65, n: e.n, sev: e.n >= 20000 ? 1 : 0 });
    }
    // rain (15-minute forecast)
    const T = wx?.minutely_15?.time || [], P = wx?.minutely_15?.precipitation || [];
    const k0 = T.findIndex((s, i) => Date.parse(s + 'Z') / 1000 >= now - 900 && P[i] >= 0.2);
    if (k0 >= 0) {
      const t = Math.max(now, Date.parse(T[k0] + 'Z') / 1000), peak = Math.max(...P.slice(k0)), mmh = peak * 4;
      if (t < end) L.push({ k: 'rain', t, title: $t`${t <= now + 60 ? $t('Raining now') : $t('Rain starts')} · up to ${mmh.toFixed(1)} mm/h`, where: $t`traffic ${mmh >= 4 ? '15–20 %' : '5–10 %'} slower in rain (effect measured in urban traffic studies)`, lat: LIS.lat, lon: LIS.lon, src: $t('Open-Meteo (15-min forecast)'), conf: 0.6, sev: mmh >= 10 ? 1 : 0 });
    }
    // planned power cuts (E-Redes): grouped by parish and window
    const G = new Map();
    for (const r of pw?.results || []) { const k = `${r.parish}|${r.startdatetime}|${r.enddatetime}`; const g = G.get(k) || { ...r, zips: 0 }; g.zips++; G.set(k, g); }
    for (const g of G.values()) {
      const t = Date.parse(g.startdatetime + (g.startdatetime.endsWith('Z') ? '' : 'Z')) / 1000 - lisOffset(), t2 = Date.parse(g.enddatetime + 'Z') / 1000 - lisOffset();
      if (t2 < now || t > now + 24 * 3600) continue;
      const c = window.__deepParishes?.[norm(g.parish)];
      L.push({ k: 'power', t, t2, parish: g.parish, muni: g.municipality, zips: g.zips, title: $t`Planned power cut · ${g.parish}`, where: $t`${g.municipality} · ${g.zips} postcodes · ${hm(t)}–${hm(t2)}`, lat: c?.[0] ?? LIS.lat, lon: c?.[1] ?? LIS.lon, src: $t('E-Redes (open data, planned works)'), conf: 0.9, far: t > end });
    }
    // traffic anomalies now → decay toward normal (no learned normal yet: say so)
    for (const e of (pat?.events || []).filter((x) => x.kind === 'tr' && !x.learning).slice(0, 6)) {
      const z = e.sigs?.[0]?.z ?? -3, back = now + 45 * 60 * Math.log(Math.max(1.5, Math.abs(z)) / 1);
      L.push({ k: 'traffic', t: Math.min(end, back), title: $t`${e.title} should return to normal`, where: $t`${e.where} · now ${z.toFixed(1)} σ; decaying with a ~30 min half-life (model)`, lat: e.lat, lon: e.lon, src: $t('Patterns + decay model'), conf: 0.35 });
    }
    items = L.sort((a, b) => a.t - b.t);
    // the ops bar: what is coming within the hour that matters
    report('horizon', items.filter((i) => i.t < now + 3600 && !i.far && (i.sev || i.k === 'power')).map((i) => ({ id: `h:${i.k}:${Math.round(i.t)}:${i.title}`, sev: i.sev || 0, kind: $t('FORECAST'), title: `${hm(i.t)} · ${i.title}`, where: i.where, lat: i.lat, lon: i.lon, t: now, layer: 'horizonte' })));
  }
  const lisOffset = () => { const d = new Date(); const l = new Date(d.toLocaleString('en-US', { timeZone: CITY.tz })); const u = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' })); return (l - u) / 1000; };
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

  // ── ETA scoring against touchdown ──
  function scoreEtas() {
    const now = Date.now() / 1000;
    for (const i of engines.intent?.intents?.values() || []) {
      if (i.dom !== 'air' || !i.eta || !/Humberto|LPPT|pista/.test(i.what)) continue;
      const hex = i.id.slice(2);
      if (!eta.has(hex) && i.eta - now > 240) { const p = planes.get(hex), f = p?.h[p.h.length - 1]; if (!f?.gs) continue; eta.set(hex, { ours: i.eta, naive: now + (kmBetween(f.lat, f.lon, 38.7742, -9.1342) * 1000) / (f.gs * 0.5144), t0: now, cs: i.subj }); }
    }
    for (const [hex, e] of eta) {
      const p = planes.get(hex), f = p?.h[p.h.length - 1];
      const landed = f && (f.alt < 0 || (f.alt < 300 && kmBetween(f.lat, f.lon, 38.7792, -9.1366) < 2.5));
      if (landed) {
        const real = f.t, lead = Math.round((real - e.t0) / 60);
        score.n++; score.ours += Math.abs(e.ours - real); score.naive += Math.abs(e.naive - real);
        score.rows.unshift([e.cs, lead, Math.round(e.ours - real), Math.round(e.naive - real)]); score.rows = score.rows.slice(0, 30);
        try { localStorage.setItem(SCORE, JSON.stringify(score)); } catch { /* quota */ }
        eta.delete(hex);
      } else if (!p || now - e.t0 > 3600) eta.delete(hex);
    }
  }

  async function tick() { await feeds(); build(); scoreEtas(); paint(); }

  function paint() {
    if (!on) return;
    const now = Date.now() / 1000, end = now + H * 60, S = items.filter((i) => i.t <= end || (i.t2 && i.t < end));
    labels.set(S.filter((i) => i.k !== 'orb' && i.k !== 'rain').map((i) => { const [x, y] = geo.toLocal(i.lat, i.lon); return { x, y, z: 60, maxD: 80000, cls: `int-pin${i.sev ? ' s1' : ''}`, html: `<i style="background:${KC[i.k]}"></i><b>${Math.max(0, Math.round((i.t - now) / 60))} min</b><span>${esc(KN[i.k])}</span>`, onClick: () => { sel = i; paintSide(); } }; }));
    labels.show(true); invalidate();
    paintSide();
  }
  function paintSide() {
    if (!panel) return;
    const now = Date.now() / 1000, end = now + H * 60, S = items.filter((i) => (i.t <= end || (i.t2 && i.t < end)) && !i.far), later = items.filter((i) => i.far);
    const cnt = (k) => S.filter((i) => i.k === k).length;
    const W = 288, X = (t) => Math.max(0, Math.min(W, ((t - now) / (H * 60)) * W));
    const kinds = Object.keys(KC).filter((k) => cnt(k));
    const strip = `<svg class="orb-gantt" viewBox="0 0 ${W} ${kinds.length * 12 + 12}">${[0, 0.25, 0.5, 0.75, 1].map((f) => `<line class="g" x1="${f * W}" x2="${f * W}" y1="0" y2="${kinds.length * 12}"/><text x="${Math.min(W - 10, Math.max(8, f * W))}" y="${kinds.length * 12 + 9}">+${Math.round(f * H)}</text>`).join('')}`
      + kinds.map((k, r) => S.filter((i) => i.k === k).map((i) => `<rect x="${X(i.t)}" y="${r * 12 + 2}" width="${Math.max(2, (i.t2 ? X(i.t2) : X(i.t) + 2) - X(i.t))}" height="8" fill="${KC[k]}" opacity=".85"><title>${esc(i.title)}</title></rect>`).join('')).join('') + '</svg>';
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b>${cnt('air')}</b><span>landings</span></div><div><b>${cnt('event')}</b><span>crowd waves</span></div><div><b>${cnt('orb')}</b><span>satellite passes</span></div></div>`
      + $t`<h4>Next ${H} min · ${kinds.map((k) => `<span style="color:${KC[k]}">${KN[k]}</span>`).join(' · ')}</h4>${strip}`
      + `<div class="dp-list">${S.map((i, n) => `<button data-n="${n}" class="${sel === i ? 'sel' : ''}"><i style="background:${KC[i.k]}"></i><span><b>${esc(i.title)}</b><small>${esc(i.where)}</small></span><em>${hm(i.t)}<small>${i.t <= now ? 'agora' : '+' + Math.round((i.t - now) / 60) + ' min'}</small></em></button>${sel === i ? $t`<ul class="dp-why"><li>source: ${esc(i.src)}</li><li>confidence ${Math.round(i.conf * 100)} %</li></ul>` : ''}`).join('') || $t('<p class="muted">Nothing expected in this window.</p>')}</div>`
      + (later.length ? $t`<h4>Later (24 h)</h4><div class="dp-list">${later.slice(0, 8).map((i) => `<button><i style="background:${KC[i.k]}"></i><span><b>${esc(i.title)}</b><small>${esc(i.where)}</small></span><em>${hm(i.t)}</em></button>`).join('')}</div>` : '');
    panel.foot.textContent = score.n ? $t`Tested against reality — mean landing-time error: CORVO ${Math.round(score.ours / score.n / 6) / 10} min vs straight line ${Math.round(score.naive / score.n / 6) / 10} min (${score.n} landings)` : $t('Tested against reality: each predicted landing is compared with the real touchdown (and with a naive straight-line ETA); the error shows here after the first landings.');
    panel.aside.querySelectorAll('.dp-list button[data-n]').forEach((b) => (b.onclick = () => { const i = S[+b.dataset.n]; sel = sel === i ? null : i; if (sel) Object.assign(panel.view, { cx: i.lon, cy: i.lat }); paintSide(); }));
  }
  function drawMap(ctx, proj, dpr, t) {
    const now = Date.now() / 1000, end = now + H * 60;
    for (const i of items) {
      if (i.far || (i.t > end && !(i.t2 && i.t < end))) continue;
      const [x, y] = proj(i.lat, i.lon), f = 1 - Math.max(0, i.t - now) / (H * 60);
      ctx.globalAlpha = 0.35 + 0.65 * f; ctx.strokeStyle = KC[i.k]; ctx.lineWidth = (sel === i ? 2 : 1) * dpr;
      ctx.beginPath(); ctx.arc(x, y, (4 + 10 * (1 - f)) * dpr, 0, 7); ctx.stroke();
      ctx.fillStyle = '#eaf6fa'; ctx.font = `${10 * dpr}px ui-monospace, monospace`; if (i.k !== 'orb' && i.k !== 'rain') ctx.fillText(`${hm(i.t)} ${KN[i.k]}`, x + 8 * dpr, y - 4 * dpr);
    }
    ctx.globalAlpha = 1;
  }

  // parish centroids for E-Redes rows (freguesias layer from the backend)
  fetch('/layers/freguesias.json').then((r) => r.json()).then((j) => {
    const out = {};
    for (const f of j) { const p = f.rings?.find((r) => !r.hole)?.p; if (!f.name || !p) continue; let x = 0, y = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } out[norm(f.name)] = geo.toLatLon((2 * x) / p.length, (2 * y) / p.length); }
    window.__deepParishes = out;
  }).catch(() => {});
  setTimeout(() => { tick(); setInterval(tick, 30000); }, 5000);

  const handle = registerLayer({
    id: 'horizonte', label: $t('Horizon'), group: 'intel',
    icon: '<path d="M3 17h18"/><path d="M6 17a6 6 0 0 1 12 0"/><path d="M12 5v3M5.6 7.6l2 2M18.4 7.6l-2 2"/>',
    status: () => { const now = Date.now() / 1000; return $t`${items.filter((i) => i.t < now + 3600 && !i.far).length} things in the next hour`; },
    about: 'Predictive horizon (next 30–120 min): LPPT landings with touchdown times from measured trajectories, ships reaching terminals, imaging-satellite passes, crowd arrival/egress pulses at events and their traffic radius, rain onset (15-min forecast) and its traffic drag, planned E-Redes power cuts, current traffic anomalies decaying to normal. Each item names its source and confidence; landing ETAs are scored against real touchdowns.',
    ask: [{ name: 'horizon_next', label: [$t('What is coming'), 'What is coming'], description: 'Everything expected around Lisbon in the next N minutes (landings, ships, satellite passes, event crowds, rain, planned power cuts, traffic returning to normal), with time, place, source and confidence; plus the measured ETA accuracy.',
      input_schema: { type: 'object', properties: { minutes: { type: 'number', description: '30–240, default 120' } } },
      run: async ({ minutes = 120 } = {}) => { if (!items.length) await tick(); const now = Date.now() / 1000; return { now: new Date().toISOString(), items: items.filter((i) => i.t < now + minutes * 60).slice(0, 30).map((i) => ({ at: new Date(i.t * 1000).toISOString(), kind: i.k, what: i.title, detail: i.where, lat: +(+i.lat).toFixed(4), lon: +(+i.lon).toFixed(4), source: i.src, confidence: i.conf })), eta_accuracy: score.n ? { landings: score.n, corvo_mae_min: +(score.ours / score.n / 60).toFixed(1), naive_mae_min: +(score.naive / score.n / 60).toFixed(1) } : null }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: $t('CORVO · HORIZON'), title: $t('The next two hours'), cls: 'hor', view: { cx: -9.15, cy: 38.73, span: 0.8 }, segs: [['30', '+30'], ['60', '+60'], ['120', '+120']], seg: String(H), onSeg: (w) => { H = +w; paint(); }, onClose: () => handle.setOn(false), draw: drawMap }); tick(); }
      else { panel?.close(); panel = null; labels.show(false); invalidate(); }
    },
  });
  return { update() { if (on) labels.update(); }, get items() { return items; } };
}
