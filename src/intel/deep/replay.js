// REPLAY 4D — scrub any archived day of the city back, quarter-hour by quarter-hour, in the 3D city.
// Source: the pattern collector's archive (archive.js): every 1 km road cell (TomTom relative speed), bus speeds per cell,
// airport arrivals/departures, ships per Tagus reach, the weather and the event calendar of that day. Today also has the
// learned normal, so "Desvio" paints today against its own expectation; archived days paint the measured congestion.
// The ground takes the colour (the shared overlay), pills carry the airport, river and events; a bar at the bottom holds
// the day, the clock, play (×900: a day in ~96 s) and the view. Aggregates only: no individual track is kept or replayed.
import { registerLayer, geo } from '../../layers/registry.js';
import { createOverlay } from '../../layers/overlay.js';
import { createLabels } from '../../layers/labels.js';
import { ramp } from '../../layers/palette.js';
import { archiveDays, archiveDay, archiveToday, sigXY } from './archive.js';
import { esc } from './bus.js';
import { $t, LOC, KILO } from '../../i18n/index.js';

const SLOW = ['#fde39a', '#f98e52', '#e8553f', '#b8234f', '#7a1260'], FAST = ['#cfe8f3', '#7fb8da', '#3d85c6', '#1f4e9c'];
const BOX = [-17000, -11000, 15000, 15000], CELL = 1000, W = (BOX[2] - BOX[0]) / CELL, H = (BOX[3] - BOX[1]) / CELL;
const hhmm = (s) => `${String(Math.floor(s / 4)).padStart(2, '0')}:${String((s % 4) * 15).padStart(2, '0')}`;
const dLabel = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString(LOC, { weekday: 'short', day: 'numeric', month: 'short' });

export function initReplay({ camera, canvas, invalidate = () => {} }) {
  let on = false, dates = [], date = '', day = null, slot = 0, playing = false, mode = 'cong', timer = 0, err = '';
  const ov = createOverlay(BOX, W, H), labels = createLabels(camera, canvas, 'rep');
  const bar = document.createElement('div'); bar.className = 'dp-replay'; bar.hidden = true; document.body.appendChild(bar);
  const me = {};

  async function load(d) {
    date = d; err = ''; day = null; paintBar();
    try {
      if (d === 'hoje') {
        const t = await archiveToday(60e3); if (!t) throw new Error($t('today unavailable'));
        day = { date: t.date, dtype: t.dtype, sig: Object.fromEntries(Object.entries(t.sig).map(([k, v]) => [k, v.o])), exp: Object.fromEntries(Object.entries(t.sig).map(([k, v]) => [k, [v.e, v.sd]])), meta: Object.fromEntries(Object.entries(t.sig).filter(([, v]) => v.x != null).map(([k, v]) => [k, { x: v.x, y: v.y, label: v.label }])), ev: null, wx: null, today: true };
        let last = 0; for (const a of Object.values(day.sig)) for (let i = 95; i > last; i--) if (a?.[i] != null) { last = i; break; }
        slot = last;
      } else { day = await archiveDay(d); slot = Math.min(slot || 36, 95); }
    } catch (e) { err = String(e.message || e); }
    paint();
  }
  function paint() {
    ov.data.fill(0);
    const L = [], c = [0, 0, 0];
    if (day) {
      const m = mode === 'dev' && !day.exp ? 'cong' : mode;
      for (const [k, arr] of Object.entries(day.sig)) {
        const kind = k.slice(0, 2), v = arr?.[slot];
        if (v == null) continue;
        if ((kind === 'tr' && m !== 'bus') || (kind === 'bs' && m === 'bus')) {
          const xy = sigXY(k, day.meta); if (!xy) continue;
          const i = Math.floor((xy[0] - BOX[0]) / CELL), j = Math.floor((xy[1] - BOX[1]) / CELL); if (i < 0 || j < 0 || i >= W || j >= H) continue;
          let a = 0;
          if (m === 'dev') { const [e, sd] = day.exp[k] || []; const z = e?.[slot] != null ? (v - e[slot]) / Math.max(sd?.[slot] || 0, kind === 'tr' ? 0.04 : 0.5) : 0; a = Math.min(0.85, Math.max(0, (Math.abs(z) - 1) / 3)); ramp(z < 0 ? SLOW : FAST, Math.min(1, (Math.abs(z) - 1) / 4), c); }
          else if (m === 'bus') { const kmh = v * 3.6; a = Math.min(0.85, Math.max(0, (18 - kmh) / 14)); ramp(SLOW, Math.min(1, (18 - kmh) / 14), c); }
          else { const slowK = 1 - v; a = Math.min(0.85, Math.max(0, (slowK - 0.08) * 2.2)); ramp(SLOW, Math.min(1, slowK * 1.6), c); }
          if (!a) continue;
          const o = (j * W + i) * 4; ov.data[o] = c[0]; ov.data[o + 1] = c[1]; ov.data[o + 2] = c[2]; ov.data[o + 3] = Math.round(a * 255);
        }
        if (kind === 'sh' && day.meta?.[k]) L.push({ x: day.meta[k].x, y: day.meta[k].y, z: 30, maxD: 60000, cls: 'int-pin', html: $t`<i style="background:#6fa8b8"></i><b>${Math.round(v * 10) / 10}</b><span>ships · ${esc(day.meta[k].label || '')}</span>` });
      }
      const arr = day.sig['ap:arr']?.[slot], dep = day.sig['ap:dep']?.[slot];
      if (arr != null || dep != null) { const [x, y] = geo.toLocal(38.7742, -9.1342); L.push({ x, y, z: 60, maxD: 60000, cls: 'int-pin', html: `<i></i><b>${Math.round(arr ?? 0)}↓ ${Math.round(dep ?? 0)}↑</b><span>LPPT /15 min</span>` }); }
      const tS = Date.parse(`${day.date}T00:00:00Z`) / 1000 + slot * 900;   // (Lisbon = UTC in winter; events list in epoch s)
      for (const [id, e] of Object.entries(day.ev || {})) { const [kind, title, where, a, b, x, y, n] = e; if (!n || n < 1500 || b - a > 2 * 86400) continue; if (tS < a - 3600 || tS > b + 3600) continue; L.push({ x, y, z: 50, maxD: 50000, cls: 'int-pin s1', html: `<i></i><b>${n >= 1000 ? Math.round(n / 1000) + KILO : n}</b><span>${esc(title)}</span>` }); }
    }
    ov.upload(); labels.set(L);
    if (on) { ov.show(me, { k: 0.8, mode: 1 }); labels.show(true); }
    paintBar(); invalidate();
  }
  function paintBar() {
    if (!on) return;
    const wx = day?.wx?.[Math.floor(slot / 4) * 4] || day?.wx?.[slot];
    bar.innerHTML = $t`<span class="smt-tag">4D REPLAY</span><select>${['hoje', ...[...dates].reverse()].map((d) => `<option value="${d}" ${d === date ? 'selected' : ''}>${d === 'hoje' ? $t('Today') : dLabel(d)}</option>`).join('')}</select>`
      + $t`<button class="pl" aria-label="Play">${playing ? '❚❚' : '▶'}</button><b class="clk">${hhmm(slot)}</b><input type="range" min="0" max="95" value="${slot}">`
      + `<div class="smt-seg">${[['cong', $t('CONGESTION')], ['dev', $t('DEVIATION')], ['bus', $t('BUSES')]].map(([k, l]) => `<button data-m="${k}" class="${mode === k ? 'on' : ''}"${k === 'dev' && day && !day.exp ? $t(' disabled title="Only today has the learned normal"') : ''}>${l}</button>`).join('')}</div>`
      + $t`<small>${err ? '⚠ ' + esc(err) : !day ? $t('loading…') : $t`${Object.keys(day.sig).length} signals${wx ? ` · ${wx[0]} °C${wx[1] ? ` · ${wx[1]} mm` : ''}` : ''} · ${dates.length + 1} days in the archive`}</small><button class="smt-x" aria-label="Close">✕</button>`;
    bar.querySelector('select').onchange = (e) => load(e.target.value);
    bar.querySelector('.pl').onclick = () => { playing = !playing; clearInterval(timer); if (playing) timer = setInterval(() => { slot = (slot + 1) % 96; paint(); }, 1000); paintBar(); };
    bar.querySelector('input').oninput = (e) => { slot = +e.target.value; paint(); };
    bar.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { mode = b.dataset.m; paint(); }));
    bar.querySelector('.smt-x').onclick = () => handle.setOn(false);
  }

  const handle = registerLayer({
    id: 'replay', label: $t('4D replay'), group: 'intel',
    icon: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>',
    status: () => (on ? `${date === 'hoje' ? 'hoje' : date} · ${hhmm(slot)}` : $t`${dates.length + 1} days in the archive`),
    about: 'Replay any archived day (pattern collector, 15-min resolution) in the 3D city: congestion per 1 km road cell (TomTom), deviation from the learned normal (today), bus speeds, airport movements, ships per Tagus reach, events and weather of that day. Aggregates only.',
    ask: [{ name: 'replay_day', label: [$t('Replay a day'), 'Replay a day'], description: 'Open the 4D replay on a given archived day and time (YYYY-MM-DD or "hoje", HH:MM); returns the list of available days and the city summary at that moment (worst congested cells, airport movements).',
      input_schema: { type: 'object', properties: { date: { type: 'string' }, time: { type: 'string' } } },
      run: async ({ date: d = 'hoje', time = '' } = {}) => {
        dates = await archiveDays(); if (!on) handle.setOn(true);
        const m = /^(\d{1,2}):(\d{2})$/.exec(time); if (m) slot = Math.min(95, +m[1] * 4 + Math.floor(+m[2] / 15));
        await load(d === 'hoje' || dates.includes(d) ? d : 'hoje');
        const worst = Object.entries(day?.sig || {}).filter(([k, a]) => k.startsWith('tr:') && a?.[slot] != null).sort((a, b) => a[1][slot] - b[1][slot]).slice(0, 6).map(([k, a]) => { const [x, y] = sigXY(k, day.meta); const [lat, lon] = geo.toLatLon(x, y); return { lat: +lat.toFixed(4), lon: +lon.toFixed(4), speed_vs_free: +a[slot].toFixed(2) }; });
        return { days: ['hoje', ...dates], shown: date, time: hhmm(slot), worst_cells: worst, airport: { arrivals_15min: day?.sig?.['ap:arr']?.[slot] ?? null, departures_15min: day?.sig?.['ap:dep']?.[slot] ?? null }, note: 'archive grows one day per day the collector runs' };
      } }],
    async set(v) {
      on = v; bar.hidden = !v;
      if (v) { dates = await archiveDays(); await load(date || 'hoje'); }
      else { playing = false; clearInterval(timer); ov.hide(me); labels.show(false); invalidate(); }
    },
  });
  archiveDays().then((d) => { dates = d; handle.refresh(); });
  return { update() { if (on) labels.update(); } };
}
