// III DOSSIÊ: the subject under investigation and the case it belongs to.
//   subject  an alert (from the queue or a strike card), a place (right-click / long-press on the city, a search result),
//            or the entity card a layer has open (a vehicle, a station, a camera…), shown as "em foco"
//   place    everything CORVO knows around a point: MGRS + decimal + DMS, ground and roof height, the nearest named place,
//            alerts within 2 km, and today's observed-vs-normal curves of the signals near it (the pattern collector)
//   case     pinned subjects with the analyst's notes, kept in this browser (localStorage corvo.case); the briefing reads it
import { listLayers, setLayer, geo } from '../layers/registry.js';
import { svg, I } from './icons.js';
import { mgrs, dec, dms, ago, esc, lisHM } from './geo.js';
import { km, kindLabel } from './alerts.js';
import { $t, CITY, DP } from '../i18n/index.js';

const KEY = 'corvo.case';
const sevWord = ['INFO', $t('WATCH'), $t('ALERT')];

export function createDossier(ctx) {
  let subject = null, focus = null, near = null, nearFor = '', places = null;
  let kase = { name: $t('Unnamed case'), notes: '', items: [] };
  try { kase = { ...kase, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(kase)); } catch { /* private mode */ } };
  const loadPlaces = () => (places ??= fetch('/landmarks.json').then((r) => r.json()).then((j) => j.items.map((it) => ({ name: it[1], x: it[6], y: it[7], kind: it[5] }))).catch(() => []));
  loadPlaces();

  // ── a point on the city under a screen position: march the ray over the ground + roof heights ──
  function pickPlace(cx, cy) {
    const { camera, canvas, ground } = ctx;
    if (!camera || !ground) return null;
    const r = canvas.getBoundingClientRect(), nx = ((cx - r.left) / r.width) * 2 - 1, ny = -((cy - r.top) / r.height) * 2 + 1;
    const o = camera.position.clone(), d = camera.position.clone().set(nx, ny, 0.5).unproject(camera).sub(o).normalize();
    // start where the ray comes within ~1 km of the ground (views from very high up), then march over ground + roofs
    let t = o.y > 1500 && d.y < 0 ? (o.y - 1500) / -d.y : 0;
    for (let n = 0; n < 6000 && t < 400000; n++) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      const g = ground.at(x, -z) || 0, rf = ground.roofAt?.(x, -z) ?? -1e9;
      if (y <= Math.max(g, rf)) { const [lat, lon] = geo.toLatLon(x, -z); return { lat, lon, x, y: -z, alt: Math.round(Math.max(g, rf)), roof: rf > g + 1 ? Math.round(rf - g) : 0 }; }
      t += Math.min(Math.max(10, t * 0.002), Math.max(0.6, t * 0.003));
    }
    return null;
  }
  async function nearestPlace(lat, lon) {
    const [x, y] = geo.toLocal(lat, lon), P = await loadPlaces();
    let best = null, bd = Infinity;
    for (const p of P) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
    return best && bd < 1500 ? { name: best.name, d: Math.round(bd) } : null;
  }

  // ── subjects ──
  function openAlert(a, { fly = true } = {}) {
    subject = { type: 'alert', id: a.id, a };
    ctx.open('dossier');
    try { if (a.layer) setLayer(a.layer, true); } catch (e) { console.error('dossier layer', e); }
    try { if (fly) ctx.flyTo(a.lat, a.lon, a.kind === 'SISMO' ? 30000 : 1200); } catch (e) { console.error('dossier fly', e); }
  }
  async function openPlace(lat, lon, { name = '', alt = null, roof = 0, fly = false } = {}) {
    subject = { type: 'place', id: `pl:${lat.toFixed(5)},${lon.toFixed(5)}`, lat, lon, name, alt, roof, t: Date.now() / 1000 };
    if (fly) ctx.flyTo(lat, lon, 800);
    ctx.open('dossier');
    if (!name) { const n = await nearestPlace(lat, lon); if (n && subject?.lat === lat) { subject.near = n; ctx.refresh(); } }
  }
  function setFocus(el) { focus = el; ctx.refresh?.(); }
  const focusInfo = () => {
    if (!focus || focus.hidden) return null;
    const t = focus.querySelector('.ti, b, h3, h2, strong')?.textContent?.trim() || $t('Entity');
    const sub = focus.querySelector('small, .s, p')?.textContent?.trim() || '';
    return { title: t.slice(0, 90), sub: sub.slice(0, 140), kind: (focus.className.match(/(\w+)-card/) || [, $t('entity')])[1].toUpperCase() };
  };

  // ── the case ──
  const camNow = () => { const { camera, controls } = ctx; return camera && controls ? [...camera.position.toArray(), ...controls.target.toArray()].map((n) => Math.round(n)) : null; };
  function pin(item) {
    if (kase.items.some((x) => x.id === item.id)) return;
    kase.items.unshift({ ...item, at: Date.now() / 1000, cam: camNow() }); save(); ctx.refresh();
  }
  function unpin(id) { kase.items = kase.items.filter((x) => x.id !== id); save(); ctx.refresh(); }
  const pinned = (id) => kase.items.some((x) => x.id === id);
  function subjectItem() {
    if (!subject) return null;
    if (subject.type === 'alert') { const a = subject.a; return { id: a.id, type: 'alert', kind: a.kind, sev: a.sev, title: a.title, where: a.where || '', why: a.why || '', lat: a.lat, lon: a.lon, t: a.t }; }
    return { id: subject.id, type: 'place', kind: $t('PLACE'), title: subject.name || subject.near?.name ? $t`Near ${subject.name || subject.near.name}` : $t('Marked place'), where: mgrs(subject.lat, subject.lon), lat: subject.lat, lon: subject.lon, t: subject.t };
  }

  // ── today's signals near the point (observed vs normal, 96 quarter-hours) ──
  async function loadNear(lat, lon) {
    const k = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (nearFor === k) return; nearFor = k; near = 'loading';
    try { const r = await fetch(`/api/events?pattern=near&lat=${lat}&lon=${lon}&r=1500`); near = r.ok ? await r.json() : null; } catch { near = null; }
    if (nearFor === k) ctx.refresh();
  }
  const SIG = { tr: $t('Traffic · speed / free-flow'), bs: $t('Buses · speed'), ln: $t('Line'), ap: $t('Airport'), sh: $t('Ships'), lo: $t('Cargo') };
  function spark(s, slot) {
    const W = 280, H = 44, n = 96, xs = (i) => (i / (n - 1)) * W;
    const vals = [...s.o, ...s.e].filter((v) => v != null), hi = Math.max(1e-6, ...vals) * 1.08, ys = (v) => H - 2 - (v / hi) * (H - 6);
    const line = (arr) => { let d = '', pen = false; arr.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`; pen = true; }); return d; };
    let band = '';
    if (s.sd) { const up = s.e.map((v, i) => (v == null ? null : v + (s.sd[i] || 0))), dn = s.e.map((v, i) => (v == null ? null : Math.max(0, v - (s.sd[i] || 0)))); const pts = up.map((v, i) => (v == null ? null : `${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`)).filter(Boolean), pb = dn.map((v, i) => (v == null ? null : `${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`)).filter(Boolean).reverse(); if (pts.length) band = `<path class="band" d="M${pts.join('L')}L${pb.join('L')}Z"/>`; }
    return `<svg class="cx-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${band}<path class="e" d="${line(s.e)}"/><path class="o" d="${line(s.o)}"/><line class="now" x1="${xs(slot)}" x2="${xs(slot)}" y1="0" y2="${H}"/></svg>`;
  }
  function sigRows() {
    if (near === 'loading') return $t('<p class="cx-muted">reading the signals around…</p>');
    const sigs = near?.sigs || [];
    if (!sigs.length) return $t('<p class="cx-muted">No collector signals within 1.5 km.</p>');
    const now = new Date(), parts = new Intl.DateTimeFormat('en-GB', { timeZone: CITY.tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
    const slot = Math.min(95, (+parts.find((p) => p.type === 'hour').value * 4) + Math.floor(+parts.find((p) => p.type === 'minute').value / 15));
    // the freshest observed slot, compared with normal ± spread
    const pick = sigs.filter((s) => s.o?.some((v) => v != null)).slice(0, 6);
    return pick.map((s) => {
      let i = slot; while (i > 0 && s.o[i] == null) i--;
      const o = s.o[i], e = s.e[i], sd = s.sd?.[i] || 0, z = sd > 0 && o != null && e != null ? (o - e) / sd : 0;
      const cls = Math.abs(z) >= 3 ? 's2' : Math.abs(z) >= 2 ? 's1' : 's0';
      const kind = s.key.split(':')[0], name = s.label || $t`${SIG[kind] || kind} · cell ${s.key.split(':')[1]}`;
      const val = (v) => (v == null ? '—' : kind === 'tr' || kind === 'bs' ? `${Math.round(v * 100)}%` : (+v).toFixed(1).replace(/\.0$/, ''));
      return `<div class="cx-sig ${cls}"><div class="l"><span>${esc(name)}</span><small>${s.d} m</small></div>${spark(s, slot)}<div class="v"><b>${val(o)}</b><small>normal ${val(e)}${sd ? ` · ${z >= 0 ? '+' : ''}${z.toFixed(1)}σ` : ''}</small></div></div>`;
    }).join('');
  }

  // ── render the stage ──
  function render(body) {
    const f = focusInfo();
    let html = '';
    if (f) {
      const id = `fc:${f.title}`;
      html += $t`<section class="cx-sec"><h6 class="cx-cap">IN FOCUS · ${esc(f.kind)}</h6><div class="cx-focus"><div><b>${esc(f.title)}</b>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</div>
        <button type="button" class="cx-btn ${pinned(id) ? 'on' : ''}" data-pinfocus="${esc(id)}">${svg(I.pin)}${pinned(id) ? $t('In case') : $t('Pin')}</button></div></section>`;
    }
    if (subject) {
      const it = subjectItem(), lat = it.lat, lon = it.lon, hasPos = isFinite(lat);
      if (hasPos && km(38.72, -9.14, lat, lon) < 60) loadNear(lat, lon);
      const a = subject.type === 'alert' ? subject.a : null;
      html += $t`<section class="cx-sec cx-subject ${a ? 's' + a.sev : ''}">
        <div class="cx-tagrow"><span class="cx-tag ${a ? 's' + a.sev : 'acc'}">${a ? `${sevWord[a.sev]} · ${esc(kindLabel(a.kind))}` : $t('PLACE')}</span>${a?.t ? `<span class="cx-mono dim">${ago(a.t)}</span>` : ''}${a?.src ? `<span class="cx-mono dim">${esc(a.src)}</span>` : ''}</div>
        <h3 class="${a ? '' : 'place'}">${esc(it.title)}</h3>${a?.where ? `<p class="wh">${esc(a.where)}</p>` : ''}${a?.why ? `<p class="wy">${esc(a.why)}</p>` : ''}
        ${subject.near ? $t`<p class="wh">${subject.near.d} m from ${esc(subject.near.name)}</p>` : ''}
        ${hasPos ? $t`<dl class="cx-kv">
          <div><dt>MGRS</dt><dd>${mgrs(lat, lon)}</dd></div>
          <div><dt>WGS-84</dt><dd>${dec(lat, lon)}</dd></div>
          <div><dt>DMS</dt><dd>${dms(lat, 'N', 'S')} ${dms(lon, 'E', 'O')}</dd></div>
          ${subject.alt != null ? $t`<div><dt>ELEV</dt><dd>${subject.alt} m${subject.roof ? $t` · building ${subject.roof} m` : ''}</dd></div>` : ''}
          <div><dt>FROM {CITY}</dt><dd>${km(38.7223, -9.1393, lat, lon).toFixed(1).replace('.', DP)} km</dd></div>
        </dl>` : ''}
        <div class="cx-acts">
          ${hasPos ? $t`<button type="button" class="cx-btn" data-act="fly">${svg(I.fly)}View</button>` : ''}
          ${hasPos ? $t`<button type="button" class="cx-btn" data-act="sight">${svg(I.sight)}Line of sight</button><button type="button" class="cx-btn" data-act="reach">${svg(I.reach)}Reach</button>` : ''}
          <button type="button" class="cx-btn" data-act="replay">${svg(I.replay)}Replay</button>
          <button type="button" class="cx-btn" data-act="ask">${svg(I.ask)}Ask</button>
          <button type="button" class="cx-btn pri ${pinned(it.id) ? 'on' : ''}" data-act="pin">${svg(I.pin)}${pinned(it.id) ? $t('In case') : $t('Pin to case')}</button>
          ${a ? `<button type="button" class="cx-btn" data-act="ack">${svg(I.check)}${a.ack ? $t('Reopen') : $t('Seen')}</button>` : ''}
        </div></section>`;
      if (hasPos) {
        const around = ctx.alerts.near(lat, lon, 2).filter((x) => x.a.id !== it.id).slice(0, 6);
        html += $t`<section class="cx-sec"><h6 class="cx-cap">AROUND · 2 KM <b>${around.length}</b></h6>${around.length ? around.map(({ a: x, d }) => `<button type="button" class="cx-row s${x.sev}" data-alert="${esc(x.id)}"><i class="sv"></i><span class="t"><b>${esc(x.title)}</b><small>${esc(kindLabel(x.kind))} · ${d < 1 ? Math.round(d * 1000) + ' m' : d.toFixed(1).replace('.', DP) + ' km'}</small></span></button>`).join('') : $t('<p class="cx-muted">No alerts within 2 km.</p>')}</section>`;
        if (km(38.72, -9.14, lat, lon) < 60) html += $t`<section class="cx-sec"><h6 class="cx-cap">PATTERN OF LIFE · TODAY VS NORMAL</h6><div class="cx-legendline"><i class="o"></i>observed<i class="e"></i>normal<i class="b"></i>±1σ</div>${sigRows()}</section>`;
      }
    } else if (!f) {
      html += $t`<section class="cx-sec cx-empty">${svg(I.dossier)}<p><b>No subject.</b> Open an alert, search for a place (⌘K) or right-click the city (long-press on a phone) to open that spot's dossier.</p></section>`;
    }
    // the case
    html += $t`<section class="cx-sec cx-case"><h6 class="cx-cap">CASE <b>${kase.items.length}</b><button type="button" class="cx-lnk" data-act="clear" ${kase.items.length ? '' : 'hidden'}>clear</button></h6>
      <input class="cx-in cx-casename" value="${esc(kase.name)}" maxlength="60" aria-label="Case name" spellcheck="false">
      ${kase.items.map((x) => $t`<div class="cx-row cx-item s${x.sev ?? -1}" data-item="${esc(x.id)}"><i class="sv"></i><span class="t"><b>${esc(x.title)}</b><small>${esc(kindLabel(x.kind))} · ${esc(x.where || '')} · pinned ${lisHM.format(new Date(x.at * 1000))}</small></span><button type="button" class="cx-ic" data-unpin="${esc(x.id)}" aria-label="Remove from case">${svg(I.close)}</button></div>`).join('') || $t('<p class="cx-muted">Pin subjects here to follow them and take them to the briefing.</p>')}
      <textarea class="cx-in cx-notes" rows="4" placeholder="Analyst notes: hypotheses, what to confirm, next steps…" spellcheck="false">${esc(kase.notes)}</textarea></section>`;
    body.innerHTML = html;
    const it = subjectItem();
    body.onclick = (e) => {
      const b = e.target.closest('[data-act],[data-alert],[data-unpin],[data-item],[data-pinfocus]'); if (!b) return;
      if (b.dataset.unpin) { e.stopPropagation(); return unpin(b.dataset.unpin); }
      if (b.dataset.pinfocus) { const fi = focusInfo(); if (fi) pinned(b.dataset.pinfocus) ? unpin(b.dataset.pinfocus) : pin({ id: b.dataset.pinfocus, type: 'entity', kind: fi.kind, title: fi.title, where: fi.sub, t: Date.now() / 1000 }); return; }
      if (b.dataset.alert) { const x = ctx.alerts.find(b.dataset.alert); if (x) openAlert(x); return; }
      if (b.dataset.item) { const x = kase.items.find((y) => y.id === b.dataset.item); if (!x) return; const live = x.type === 'alert' && ctx.alerts.find(x.id); if (live) openAlert(live); else if (isFinite(x.lat)) openPlace(x.lat, x.lon, { fly: true }); else if (x.cam) ctx.marks?.flyTo?.(x.cam[3], -x.cam[5], 600, { orbit: true }); return; }
      const act = b.dataset.act;
      if (act === 'clear') { kase.items = []; save(); ctx.refresh(); return; }
      if (!it) return;
      if (act === 'fly') ctx.flyTo(it.lat, it.lon, subject.a?.kind === 'SISMO' ? 30000 : 900);
      else if (act === 'pin') (pinned(it.id) ? unpin(it.id) : pin(it));
      else if (act === 'ack') { ctx.alerts.ack(it.id, !subject.a.ack); subject.a = ctx.alerts.find(it.id) || subject.a; ctx.refresh(); }
      else if (act === 'sight') { const [x, y] = geo.toLocal(it.lat, it.lon); setLayer('linha-vista', true); setTimeout(() => window.__sight?.place?.(x, y), 50); ctx.flyTo(it.lat, it.lon, 1400); }
      else if (act === 'reach') { const [x, y] = geo.toLocal(it.lat, it.lon); setLayer('alcance', true); setTimeout(() => window.__reach?.setOrigin?.(x, y), 50); ctx.flyTo(it.lat, it.lon, 4000); }
      else if (act === 'replay') { setLayer('replay', true); if (isFinite(it.lat)) ctx.flyTo(it.lat, it.lon, 3000); }
      else if (act === 'ask') ctx.alf?.ask?.(isFinite(it.lat) ? $t`Analyse what is happening at ${it.lat.toFixed(5)}, ${it.lon.toFixed(5)} (${it.title}). What is abnormal right now, and why?` : $t`Analyse: ${it.title}`);
    };
    body.querySelector('.cx-notes').oninput = (e) => { kase.notes = e.target.value; save(); };
    body.querySelector('.cx-casename').oninput = (e) => { kase.name = e.target.value || $t('Unnamed case'); save(); };
  }

  return {
    pickPlace, openAlert, openPlace, setFocus, render, pin, unpin,
    caseSize: () => kase.items.length, get case() { return kase; }, get subject() { return subject; }, focusInfo,
  };
}
