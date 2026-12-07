// ATIVIDADE — the "pizza index": is something going on at the places where decisions are made?
// The Pentagon legend was late-night pizza deliveries; ours are the signals CORVO can honestly measure around each site:
// road congestion in the surrounding 1 km cells and bus slow-downs (pattern collector: today vs this slot's normal),
// airport movements, ships on the nearby Tagus reach, and — live — helicopters and low aircraft overhead, aircraft
// orbiting the site, vessels alongside the naval base. Activity counts double out of hours (20:00–07:00, weekends):
// a busy parliament at 15:00 on a Tuesday is normal; at 02:00 on a Sunday it is a signal.
// Sites are public institutions; nothing here concerns any individual. Until the collector has ≥ 3 days of the same
// day type, the index is shown but never raises an alert (the normal is still a prior).
import { registerLayer, geo } from '../../layers/registry.js';
import { createLabels } from '../../layers/labels.js';
import { theatre } from './panel.js';
import { report, esc, hm, kmBetween } from './bus.js';
import { archiveToday, sigXY } from './archive.js';
import { planes, ships } from './tracks.js';
import { $t } from '../../i18n/index.js';

export const SITES = [
  { id: 'sbento', name: 'São Bento', what: $t('Parliament and Prime Minister\'s residence'), lat: 38.7136, lon: -9.1561 },
  { id: 'belem', name: $t('Belém Palace'), what: $t('Presidency of the Republic'), lat: 38.6976, lon: -9.2004 },
  { id: 'restelo', name: 'Restelo', what: $t('Ministry of National Defence / EMGFA'), lat: 38.7045, lon: -9.2115 },
  { id: 'tpaco', name: 'Terreiro do Paço', what: $t('Ministries (Internal Affairs, Finance…)'), lat: 38.7076, lon: -9.1365 },
  { id: 'alfeite', name: 'Alfeite', what: $t('Lisbon Naval Base'), lat: 38.6710, lon: -9.1530, sea: 1 },
  { id: 'figo', name: 'Figo Maduro', what: $t('Transit Airfield No. 1 (military, Portela)'), lat: 38.7813, lon: -9.1240, air: 1 },
  { id: 'montijo', name: 'Montijo', what: $t('Air Base No. 6'), lat: 38.7039, lon: -9.0359, air: 1 },
  { id: 'sintra', name: 'Sintra', what: $t('Air Base No. 1'), lat: 38.8311, lon: -9.3394, air: 1 },
  { id: 'smaria', name: 'Santa Maria', what: $t('Santa Maria Hospital (central A&E)'), lat: 38.7491, lon: -9.1610 },
];
const SIGN = { tr: -1, bs: -1, ap: 1, sh: 1 };   // slower roads / buses = busier; more movements / ships = busier
const offHours = (d) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value])); return +p.hour >= 20 || +p.hour < 7 || p.weekday === 'Sat' || p.weekday === 'Sun'; };

export function initActivity({ camera, canvas, invalidate = () => {}, marks, engines }) {
  let on = false, panel = null, sel = null, res = [], today = null, learn = 0, at = 0;
  const labels = createLabels(camera, canvas, 'act');

  async function compute() {
    today = await archiveToday(on ? 5 * 60e3 : 15 * 60e3);
    try { const n = await (await fetch('/api/events?pattern=now')).json(); learn = Math.max(n?.learn?.tr || 0, n?.learn?.bs || 0); } catch { /* keep */ }
    const sig = today?.sig || {}, now = Date.now() / 1000, off = offHours(new Date());
    res = SITES.map((s) => {
      const [sx, sy] = geo.toLocal(s.lat, s.lon), used = [];
      for (const [k, v] of Object.entries(sig)) {
        const kind = k.split(':')[0]; if (!SIGN[kind]) continue;
        let near = false;
        if (kind === 'ap') near = !!s.air && s.id === 'figo';
        else if (kind === 'sh') near = !!s.sea && v.x != null && Math.hypot(v.x - sx, v.y - sy) < 3500;
        else { const c = sigXY(k); near = c && Math.hypot(c[0] - sx, c[1] - sy) < 1300; }
        if (near) used.push([kind, v]);
      }
      // per-slot combined z over the day (the curve on the card) and now
      const Z = new Array(96).fill(null);
      for (let i = 0; i < 96; i++) { let sum = 0, n = 0; for (const [kind, v] of used) { const o = v.o?.[i], e = v.e?.[i], sd = v.sd?.[i]; if (o == null || e == null) continue; sum += SIGN[kind] * (o - e) / Math.max(sd || 0, kind === 'tr' ? 0.04 : 0.5); n++; } if (n) Z[i] = sum / Math.sqrt(n); }
      let li = -1; for (let i = 95; i >= 0; i--) if (Z[i] != null) { li = i; break; }
      const zNow = li >= 0 ? Z[li] : 0;
      // live: aircraft low overhead / orbiting, vessels alongside
      const drv = [];
      let live = 0;
      for (const p of planes.values()) { const f = p.h[p.h.length - 1]; if (!f || now - f.t > 90 || f.alt < 0) continue; const d = kmBetween(f.lat, f.lon, s.lat, s.lon); if (d < 3 && f.alt < 2000) { live += /A7/.test(p.cat) ? 1.5 : s.air ? 0.4 : 1; drv.push(`${p.cs || p.hex} a ${Math.round(f.alt)} ft, ${d.toFixed(1)} km`); } }
      for (const i of engines.intent?.intents?.values() || []) if ((i.cls === 'orbit' || i.cls === 'loiter') && kmBetween(i.lat, i.lon, s.lat, s.lon) < 3) { live += 2; drv.push(`${i.subj}: ${i.what}`); }
      if (s.sea) for (const v of ships.values()) { const f = v.h[v.h.length - 1]; if (f && now - f.t < 900 && kmBetween(f.lat, f.lon, s.lat, s.lon) < 1.5) { live += 0.5; drv.push($t`${v.name || v.mmsi} near the base`); } }
      const z = zNow + live, k = z > 0 && off ? 1.5 : 1, idx = Math.max(0, Math.min(100, Math.round(50 + 14 * z * k)));
      const sigTxt = used.length ? $t`${used.length} signals (${[...new Set(used.map((u) => u[0]))].join(', ')}) · now ${zNow >= 0 ? '+' : ''}${zNow.toFixed(1)} σ` : 'sem sinal do coletor perto deste local';
      return { ...s, idx, z, zNow, live, Z, li, drv, sigTxt, off, used: used.length };
    }).sort((a, b) => b.idx - a.idx);
    at = now;
    report('activity', res.filter((r) => r.idx >= 75 && learn >= 3).map((r) => ({ id: `act:${r.id}:${Math.floor(now / 3600)}`, sev: r.idx >= 88 ? 2 : 1, kind: $t('ACTIVITY'), title: $t`${r.name}: unusual activity (${r.idx}/100)${r.off ? ' fora de horas' : ''}`, where: `${r.what} · ${r.drv[0] || r.sigTxt}`, lat: r.lat, lon: r.lon, t: now, layer: 'atividade' })));
    paint();
  }
  const col = (i) => (i >= 75 ? '#ff3b3b' : i >= 62 ? '#ffb020' : '#7FE7FF');
  function spark(Z) {
    const W = 270, Hh = 40, X = (i) => (i / 95) * W, Y = (z) => Hh / 2 - Math.max(-3, Math.min(3, z)) * (Hh / 6.4);
    let d = '', pen = false; Z.forEach((z, i) => { if (z == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(z).toFixed(1)}`; pen = true; });
    return `<svg class="orb-gantt" viewBox="0 0 ${W} ${Hh + 10}"><rect x="0" y="${Y(1)}" width="${W}" height="${Y(-1) - Y(1)}" class="n"/><line class="g" x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}"/><path d="${d}" fill="none" stroke="#7FE7FF" stroke-width="1.2"/>${[0, 6, 12, 18, 24].map((h) => `<text x="${Math.min(W - 6, Math.max(6, (h / 24) * W))}" y="${Hh + 8}">${h}h</text>`).join('')}</svg>`;
  }
  function paint() {
    if (!on) return;
    labels.set(res.map((r) => { const [x, y] = geo.toLocal(r.lat, r.lon); return { x, y, z: 70, maxD: 70000, cls: `int-pin${r.idx >= 62 ? ' s1' : ''}${sel === r.id ? ' sel' : ''}`, html: `<i style="background:${col(r.idx)}"></i><b>${r.idx}</b><span>${esc(r.name)}</span>`, onClick: () => select(r.id) }; }));
    labels.show(true); invalidate();
    if (!panel) return;
    panel.aside.innerHTML = $t`<div class="gn-stats"><div><b class="${res[0]?.idx >= 75 ? 'red' : res[0]?.idx >= 62 ? 'amb' : ''}">${res[0]?.idx ?? '—'}</b><span>highest index</span></div><div><b>${res.filter((r) => r.idx >= 62).length}</b><span>sites above normal</span></div><div><b>${learn >= 3 ? learn : '<3'}</b><span>days of learned normal</span></div></div>`
      + `<p class="orb-next">${offHours(new Date()) ? $t('Out of hours: activity above normal counts double.') : $t('Office hours: only large deviations count.')}${learn < 3 ? $t(' The normal is still an estimate (collector with little history): no alerts until there are ≥ 3 days.') : ''}</p>`
      + `<div class="dp-list">${res.map((r) => `<button data-id="${r.id}" class="${sel === r.id ? 'sel' : ''}"><i style="background:${col(r.idx)}"></i><span><b>${esc(r.name)}</b><small>${esc(r.what)}</small><span class="dp-bar"><i style="width:${r.idx}%;background:${col(r.idx)}"></i></span></span><em>${r.idx}<small>${r.zNow >= 0 ? '+' : ''}${r.zNow.toFixed(1)}σ${r.live ? ` +${r.live.toFixed(1)}` : ''}</small></em></button>${sel === r.id ? $t`<div class="dp-card"><span class="k">today vs normal (σ, per quarter-hour)</span>${spark(r.Z)}<ul class="dp-why"><li>${esc(r.sigTxt)}</li>${r.drv.slice(0, 5).map((d) => `<li>${esc(d)}</li>`).join('')}</ul></div>` : ''}`).join('')}</div>`;
    panel.foot.textContent = $t`signals: Patterns collector (TomTom, Carris/CM GPS, ADS-B, AIS) ${today ? $t`of ${hm(today.t)}` : $t('unavailable')} + live ADS-B/AIS · public institutional sites · nothing about people`;
    panel.aside.querySelectorAll('.dp-list button').forEach((b) => (b.onclick = () => select(b.dataset.id)));
  }
  function select(id) { sel = sel === id ? null : id; const r = res.find((x) => x.id === id); if (r && sel) { const [x, y] = geo.toLocal(r.lat, r.lon); marks?.flyTo?.(x, y, 1600, { orbit: true }); if (panel) Object.assign(panel.view, { cx: r.lon, cy: r.lat }); } paint(); }
  function drawMap(ctx, proj, dpr, now) {
    const pulse = 0.5 + 0.5 * Math.sin((now / 1250) * Math.PI * 2);
    for (const r of res) { const [x, y] = proj(r.lat, r.lon), c = col(r.idx), rad = (4 + r.idx / 9) * dpr; ctx.strokeStyle = c; ctx.lineWidth = (sel === r.id ? 2 : 1) * dpr; ctx.globalAlpha = r.idx >= 62 ? 0.5 + 0.5 * pulse : 0.8; ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; ctx.fillStyle = '#eaf6fa'; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(`${r.name} ${r.idx}`, x + rad + 3 * dpr, y + 3 * dpr); }
  }
  setTimeout(() => { compute(); setInterval(() => { if (on || Date.now() / 1000 - at > 600) compute(); }, 60000); }, 9000);

  const handle = registerLayer({
    id: 'atividade', label: $t('Activity (pizza index)'), group: 'intel',
    icon: '<path d="M12 3 21 20H3z"/><circle cx="10" cy="13" r="1"/><circle cx="14" cy="15" r="1"/><circle cx="12" cy="9.5" r="1"/>',
    status: () => (res.length ? `${res[0].name} ${res[0].idx}/100${learn < 3 ? ' · a aprender' : ''}` : ''),
    about: 'Activity signatures ("pizza index") at key public institutions — parliament/PM (São Bento), presidency (Belém), defence ministry (Restelo), ministries (Terreiro do Paço), naval base (Alfeite), military airfields (Figo Maduro, Montijo, Sintra), central hospital: surrounding road congestion and bus slow-downs vs their normal for this quarter-hour, airport movements, ships nearby, plus live helicopters/low aircraft and orbits overhead. Out-of-hours activity counts double. 0–100, 50 = normal.',
    ask: [{ name: 'activity_sites', label: ['Índice de atividade', 'Activity index'], description: 'Activity index (0–100, 50 = normal for this time) at key public institutions around Lisbon, with what drives it (traffic/bus deviation in σ, aircraft/helicopters/ships live) and whether the normal is learned yet.',
      input_schema: { type: 'object', properties: {} }, run: async () => { if (!res.length) await compute(); return { off_hours: offHours(new Date()), normal_days_learned: learn, sites: res.map((r) => ({ site: r.name, what: r.what, index: r.idx, deviation_sigma: +r.zNow.toFixed(2), live_points: +r.live.toFixed(1), drivers: r.drv.slice(0, 4), signals: r.sigTxt, lat: r.lat, lon: r.lon })), note: 'proxies (traffic, transport, air, sea), not deliveries; public institutions only' }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: $t('CORVO · ACTIVITY'), title: $t('Pizza index: is there movement where decisions are made?'), cls: 'act', view: { cx: -9.17, cy: 38.74, span: 0.5 }, onClose: () => handle.setOn(false), draw: drawMap }); compute(); }
      else { panel?.close(); panel = null; labels.show(false); invalidate(); }
    },
  });
  return { update() { if (on) labels.update(); }, get sites() { return res; } };
}
