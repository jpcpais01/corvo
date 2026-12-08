// CORVO · Globo · Satellite watch: strategic sites (shared/sites.js) seen by free satellites.
// A marker per site; its card opens the newest Copernicus pictures (Sentinel-2 true colour and short-wave infrared,
// Sentinel-1 radar), a scene strip to step back in time, the change over a year drawn on the picture, and what the server
// measured on them (api/_lib/sites.js): ships on the water, hot pixels (flares), water area. Pictures load straight from
// Microsoft Planetary Computer's data API; nothing is stored. Readings are computed once per site and CDN-cached 6 h.
import { SITES, KINDS, siteBox } from '../../shared/sites.js';
import { $t } from '../i18n/index.js';

const VIEWS = { s2: $t('True colour'), s1: $t('Radar'), swir: $t('SWIR'), chg: $t('Change · 1 yr') };
const KIND_S = { oil: 'OIL', refinery: $t('REFINERY'), lng: 'LNG', port: $t('PORT'), naval: $t('NAVAL'), air: $t('AIR BASE'), nuclear: $t('NUCLEAR'), fab: $t('CHIPS'), mine: $t('MINE'), dam: $t('DAM'), space: $t('SPACE') };
const ORDER = ['oil', 'refinery', 'lng', 'port', 'naval', 'air', 'nuclear', 'fab', 'mine', 'dam', 'space'];

export function createSites({ esc, fmt, ago }) {
  const layers = { sites: { label: $t('Satellite watch'), src: $t('Copernicus Sentinel-1/2 · Planetary Computer'), fresh: 'pass', def: true, tab: 4 } };
  const FRESH = { pass: $t('EACH PASS · 2–6 DAYS') };
  const D = new Map();   // id → { state: 'load'|'ok'|'err', v, err }
  const V = { id: null, view: 's2', scene: null, then: false };   // what the card shows
  let host = null;   // { select, selected, flyTo, setState }

  async function load(s) {
    const cur = D.get(s.id); if (cur && (cur.state === 'load' || (cur.state === 'ok' && Date.now() - cur.at < 3600e3))) return;
    D.set(s.id, { state: 'load', at: Date.now() });
    try {
      const r = await fetch(`/api/globe?k=site&id=${encodeURIComponent(s.id)}`);
      const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
      if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
      D.set(s.id, { state: 'ok', v: j, at: Date.now() });
      host?.setState('sites', { state: 'ok', t: j.t, n: SITES.length, note: $t`${D.size} read` });
    } catch (e) { D.set(s.id, { state: 'err', err: e.message, at: Date.now() }); }
    const sel = host?.selected; if (sel?.layer === 'site' && sel.d.id === s.id) host.select(sel);
  }

  // ─── globe markers ───
  function labels(add, range, L) {
    if (!L.sites.on) return;
    for (const s of SITES) {
      const st = D.get(s.id), flag = st?.state === 'ok' && signal(s, st.v).lv;
      add('st' + s.id, 4.5e6 + (flag ? 1e6 : 0), s.lat, s.lon, 0, `gx-mk gs-m${flag === 'amb' ? ' amb' : ''}`,
        `<i></i>${range < 7e6 ? `<b>${esc(KIND_S[s.kind])}</b><span>${esc(s.name)}</span>` : ''}`, 'site', s, 0, 0);
    }
  }

  // ─── what stands out at a site (for the marker and the panel list) ───
  function signal(s, v) {
    const c = v.change, sh = shipStats(v), fl = flareStats(v), wa = waterStats(v);
    if (sh && sh.dev >= 2.5) return { lv: 'amb', txt: $t`ships ${sh.now} vs ${sh.med} usual` };
    if (fl && fl.prev > 0 && (fl.now === 0 || fl.now / fl.prev >= 2.5)) return { lv: 'amb', txt: fl.now ? $t`flaring ×${(fl.now / fl.prev).toFixed(1)}` : $t('flares out') };
    if (wa && Math.abs(wa.d) >= 15) return { lv: 'amb', txt: $t`water ${wa.d > 0 ? '+' : '−'}${Math.abs(wa.d).toFixed(0)}%` };
    if (c?.pct >= 8) return { lv: 'amb', txt: $t`${c.pct.toFixed(0)}% changed in a year` };
    return { lv: '', txt: '' };
  }
  const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  function shipStats(v) {
    const sc = (v.radar?.scenes || []).filter((x) => x.ships != null); if (sc.length < 3) return sc.length ? { now: sc[0].ships, med: null, dev: 0, sc } : null;
    const rest = sc.slice(1).map((x) => x.ships), med = median(rest), mad = median(rest.map((x) => Math.abs(x - med))) || 1;
    return { now: sc[0].ships, med, dev: (sc[0].ships - med) / (1.4826 * mad + 1), sc };
  }
  function flareStats(v) { const se = v.flare?.series || []; if (!se.length) return null; return { now: se[0].hot, prev: median(se.slice(1).map((x) => x.hot)), se }; }
  function waterStats(v) { const se = (v.radar?.scenes || []).filter((x) => x.waterKm2 != null); if (se.length < 2) return null; const old = se[se.length - 1].waterKm2; return { now: se[0].waterKm2, old, d: old ? ((se[0].waterKm2 - old) / old) * 100 : 0, se }; }

  // ─── the card ───
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const spark = (vals) => {
    const v = vals.filter((x) => x != null); if (v.length < 2) return '';
    const lo = Math.min(...v), hi = Math.max(...v), n = vals.length;
    return `<svg class="gx-spark gs-spark" viewBox="0 0 300 36" preserveAspectRatio="none"><polyline points="${vals.map((x, i) => `${((i / (n - 1)) * 300).toFixed(1)},${(33 - ((x - lo) / Math.max(1e-9, hi - lo)) * 30).toFixed(1)}`).join(' ')}"/></svg>`;
  };
  function card(sel, row, badge) {
    if (sel.layer !== 'site') return '';
    const s = sel.d, st = D.get(s.id);
    if (!st || (st.state !== 'ok' && Date.now() - st.at > 60e3)) load(s);
    if (V.id !== s.id) Object.assign(V, { id: s.id, view: 's2', scene: null, then: false });
    const head = `<header><span class="gx-cap">${$t('SATELLITE WATCH')} · ${esc(KIND_S[s.kind])}</span><h3>${esc(s.name)}</h3>${badge('sites')}</header>
      <p class="gs-why">${esc($t(s.why))}</p>`;
    if (!st || st.state === 'load') return head + `<div class="gs-fig gs-wait"><span>${$t('Reading Sentinel scenes… the first look at a site takes up to a minute, then it is cached for 6 h.')}</span></div>`;
    if (st.state === 'err') return head + `<p class="gx-alert amb">${$t('SATELLITE DATA UNAVAILABLE')}</p><p class="gx-note">${esc(st.err)}</p>`;
    const v = st.v, c = v.change;
    // the scene list of the current view
    const list = V.view === 's1' ? v.s1 : v.s2;
    let sc = V.view === 'chg' ? (V.then ? c?.then : c?.now) : list.find((x) => x.id === V.scene) || (V.view === 's1' ? list[0] : list.find((x) => x.id === c?.now?.id) || list[0]);
    if (V.view === 'chg' && !c?.then) { V.view = 's2'; sc = list.find((x) => x.id === c?.now?.id) || list[0]; }
    const tpl = V.view === 's1' ? v.img.s1 : V.view === 'swir' ? v.img.swir : v.img.s2;
    const src = sc ? tpl.replace('{item}', encodeURIComponent(sc.id)) : '';
    const tabs = Object.entries(VIEWS).filter(([k]) => (k === 's1' ? v.s1.length : k === 'chg' ? c?.then : v.s2.length)).map(([k, l]) => `<button type="button" data-gs="v:${k}" aria-pressed="${V.view === k}">${esc(l)}</button>`).join('');
    const strip = V.view === 'chg'
      ? `<div class="gs-strip"><button type="button" data-gs="then:0" aria-pressed="${!V.then}">${day(c.now.t)}</button><button type="button" data-gs="then:1" aria-pressed="${V.then}">${day(c.then.t)}</button></div>`
      : `<div class="gs-strip">${list.slice(0, 16).map((x) => `<button type="button" data-gs="s:${esc(x.id)}" aria-pressed="${sc && x.id === sc.id}" title="${x.cloud != null ? $t`scene cloud ${x.cloud}%` : esc(x.dir)}">${day(x.t).slice(5)}</button>`).join('')}</div>`;
    const fig = `<div class="gs-fig">${src ? `<img src="${esc(src)}" alt="" decoding="async" referrerpolicy="no-referrer">` : ''}<canvas></canvas>
      <span class="gs-stamp">${sc ? `${day(sc.t)} · ${V.view === 's1' ? 'SENTINEL-1 VV' : 'SENTINEL-2'}` : ''}</span><span class="gs-scale">${(2 * s.r).toFixed(0)} km</span></div>`;
    // readings
    let R = '';
    const newest = Math.max(v.s2[0]?.t || 0, v.s1[0]?.t || 0);
    R += row($t('Newest pass'), newest ? $t`${day(newest)} (${ago(newest)} ago)` : '—');
    if (c?.pct != null) R += row($t('Changed in a year'), $t`${c.pct.toFixed(1)}% of clear ground · ${fmt(c.km2, 2)} km²`);
    else if (c?.error) R += row($t('Changed in a year'), esc($t(c.error)));
    const sh = shipStats(v);
    if (sh) R += row($t('Ships on the water (radar)'), sh.med != null ? $t`${sh.now} now · ${sh.med} usual` : String(sh.now)) + spark(sh.sc.slice().reverse().map((x) => x.ships));
    else if (s.reads.includes('ships') && v.radar?.error) R += row($t('Ships on the water (radar)'), esc(v.radar.error));
    const fl = flareStats(v);
    if (fl) R += row($t('Hot pixels (flares, SWIR)'), $t`${fl.now} now · ${fl.prev} usual`) + spark(fl.se.slice().reverse().map((x) => x.hot));
    const wa = waterStats(v);
    if (wa) R += row($t('Open water (radar)'), $t`${fmt(wa.now, 1)} km² · ${wa.d >= 0 ? '+' : '−'}${Math.abs(wa.d).toFixed(1)}% in ${Math.round((wa.se[0].t - wa.se[wa.se.length - 1].t) / 86400)} d`) + spark(wa.se.slice().reverse().map((x) => x.waterKm2));
    const sig = signal(s, v);
    const notes = [];
    if (V.view === 'chg') notes.push($t('Amber: ground whose colour changed between the two dates, after matching each picture’s brightness; clouds, shadows and water are left out. New buildings, earthworks, ponds, burn scars, crops.'));
    if (V.view === 's1') notes.push($t('Radar sees through cloud and at night. Bright = metal and walls facing the satellite; calm water is black. Rings: vessels detected on this pass.'));
    if (V.view === 'swir') notes.push($t('Short-wave infrared (B12, B11, B8A): flares and furnaces glow orange-white. Rings: hot spots on the newest clear pass.'));
    if (s.kind === 'oil' || s.kind === 'refinery') notes.push($t('Tank fill levels are not measured: reading floating-roof shadows needs sub-metre imagery (commercial); Sentinel is 10 m.'));
    if (sh) notes.push($t`Ships: compact bright radar echoes on water, ≥ 3 dB above the sea around them; spots bright in half the passes (platforms, buoys, piers) are ignored; ships alongside a quay merge with it. ${v.radar.fixed} fixed structures excluded.`);
    return head + (sig.lv ? `<p class="gx-alert amb">${esc(sig.txt.toUpperCase())}</p>` : '') + `<div class="gs-tabs">${tabs}</div>${fig}${strip}${R}
      <p class="gx-note">${notes.map(esc).join(' ')} ${$t('Source: Copernicus Sentinel data (ESA), via Microsoft Planetary Computer. Measured by CORVO on the scenes shown.')}</p>`;
  }
  // after the card is in the page: draw the overlay (change mask, ships, flares) when the picture is in
  function after(el) {
    const sel = host?.selected; if (sel?.layer !== 'site') return;
    el.classList.add('gs-wide');
    const st = D.get(sel.d.id); if (st?.state !== 'ok') return;
    const v = st.v, img = el.querySelector('.gs-fig img'), cv = el.querySelector('.gs-fig canvas'); if (!cv) return;
    const draw = () => {
      const W = cv.clientWidth, H = cv.clientHeight, pr = Math.min(2, devicePixelRatio || 1);
      if (!W) return;
      cv.width = W * pr; cv.height = H * pr; const g = cv.getContext('2d'); g.scale(pr, pr);
      const [w, s, e, n] = v.box, X = (lon) => ((lon - w) / (e - w)) * W, Y = (lat) => ((n - lat) / (n - s)) * H;
      const shownId = img?.src ? decodeURIComponent(new URL(img.src).searchParams.get('item') || '') : '';
      if (V.view === 'chg' && v.change?.mask) {
        const M = v.change.M, bits = Uint8Array.from(atob(v.change.mask), (ch) => ch.charCodeAt(0)), cw = W / M, chh = H / M;
        g.fillStyle = 'rgba(232,169,58,0.62)';
        for (let j = 0; j < M * M; j++) if (bits[j >> 3] & (1 << (j & 7))) g.fillRect((j % M) * cw, Math.floor(j / M) * chh, Math.ceil(cw), Math.ceil(chh));
      }
      const ring = (p, col, r) => { g.strokeStyle = col; g.lineWidth = 1.25; g.beginPath(); g.arc(X(p[1]), Y(p[0]), r, 0, 7); g.stroke(); };
      if (V.view === 's1' && v.radar?.pts && v.radar.pts.id === shownId) for (const p of v.radar.pts.p) ring(p, 'rgba(244,244,235,0.9)', 3 + Math.min(5, Math.sqrt(p[2])));
      if (V.view === 'swir' && v.flare?.pts && v.flare.pts.id === shownId) for (const p of v.flare.pts.p) ring(p, 'rgba(232,169,58,0.95)', 5 + Math.min(6, Math.sqrt(p[2]) * 2));
    };
    if (img && !img.complete) { img.addEventListener('load', draw, { once: true }); img.addEventListener('error', () => { el.querySelector('.gs-fig')?.classList.add('gs-wait'); const sp = el.querySelector('.gs-stamp'); if (sp) sp.textContent = $t('picture service did not answer: try another date'); }, { once: true }); }
    else draw();
  }
  function onCard(e) {
    const b = e.target.closest('[data-gs]'); if (!b) return false;
    const [k, val] = b.dataset.gs.split(/:(.*)/s);
    if (k === 'v') { V.view = val; V.scene = null; V.then = false; }
    if (k === 's') V.scene = val;
    if (k === 'then') V.then = val === '1';
    const sel = host?.selected; if (sel) host.select(sel);
    return true;
  }

  // ─── the panel list (stage IV) ───
  function panel() {
    const rows = ORDER.flatMap((k) => SITES.filter((s) => s.kind === k)).map((s) => {
      const st = D.get(s.id), sg = st?.state === 'ok' ? signal(s, st.v) : null;
      return `<button type="button" data-st="${s.id}" class="${sg?.lv || ''}"><span>${esc(s.name)}</span><b>${esc(KIND_S[s.kind])}</b><i>${sg?.txt ? esc(sg.txt) : esc(s.cc)}</i></button>`;
    }).join('');
    return `<h4>${$t('Satellite watch')} <small>${$t`${SITES.length} strategic sites · Sentinel-1/2`}</small></h4><div class="gw-tb gs-list">${rows}</div>`;
  }
  function onPanel(e) {
    const b = e.target.closest('[data-st]'); if (!b) return false;
    const s = SITES.find((x) => x.id === b.dataset.st); if (!s) return true;
    host.flyTo(s.lat, s.lon, Math.max(6e4, s.r * 4.5e4)); host.select({ layer: 'site', d: s });
    return true;
  }
  return { layers, FRESH, labels, card, after, onCard, panel, onPanel, bind: (h) => { host = h; host.setState('sites', { state: 'ok', n: SITES.length, t: 0, note: $t('pictures on demand') }); }, sites: SITES, box: siteBox, kinds: KINDS };
}
