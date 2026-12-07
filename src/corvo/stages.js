// The five stages' panels (the dossier has its own module). Each render() redraws the stage from the live state; the shell
// calls it when the stage opens and whenever its data changes.
import { listLayers, listActions, setLayer } from '../layers/registry.js';
import { svg, I } from './icons.js';
import { STATE, kindLabel, kindCode } from './alerts.js';
import { mgrs, dtg, ago, esc, fold, lisHM } from './geo.js';
import { $t } from '../i18n/index.js';

const SEV = ['INFO', $t('WATCH'), $t('ALERT')];
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
// what each analysis tool is for, in one line (the layers' own `about` is written for the analyst model, in English)
const TOOL = {
  'linha-vista': [$t('What can be seen from here?'), $t('Visible target or viewshed of a point, on the city\'s LiDAR')],
  alcance: [$t('How far can you get?'), $t('Minutes from one point to the whole city, on foot, by transit or by car')],
  replay: [$t('What happened here?'), $t('An archived day, quarter-hour by quarter-hour, in 3D')],
  infra: [$t('What depends on this?'), $t('The power grid in 3D and what falls with each substation')],
  resiliencia: [$t('Where is the grid fragile?'), $t('N-1 / N-2 sweep of the grid and protection plan')],
  emergencia: [$t('How long until help arrives?'), $t('Response times for fire crews, ambulances and police')],
  cenario: [$t('What if the ground shakes?'), $t('Historic or custom earthquake: intensity and likely damage')],
  mudanca: [$t('What changed on the ground?'), $t('Changes on the ground since 2017 (Sentinel-2)')],
  medir: [$t('What distance, what height?'), $t('Distances, areas, heights and profiles over the city')],
};
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
// the lenses of Vigiar: each one a question, holding the layers that answer it (any layer left over goes to "Outros")
const LENSES = [
  { id: 'mov', name: $t('Movement'), q: $t('What is moving now'), ids: ['traffic', 'transit', 'planes', 'cams'] },
  { id: 'anom', name: $t('Anomaly'), q: $t('What is out of the ordinary'), ids: ['padroes', 'engano', 'gnss', 'intencao', 'atividade', 'pessoas'] },
  { id: 'rede', name: $t('Network'), q: $t('What is failing'), ids: ['cascata', 'apagoes', 'solo'] },
  { id: 'vem', name: $t('Horizon'), q: $t('What comes next'), ids: ['horizonte', 'orbitas', 'sismos', 'events'] },
  { id: 'amb', name: $t('Environment'), q: $t('The weather over the city'), ids: ['temperatura', 'vento', 'chuva', 'ar', 'humidade', 'calor', 'vegetacao', 'ndvi'], fold: true },
  { id: 'mapa', name: $t('Map'), q: $t('References'), ids: ['nomes', 'freguesias', 'densidade', 'stops', 'rapido'], fold: true },
];
const status = (l) => { try { return l.on ? l.status?.() || '' : ''; } catch { return ''; } };

export function createStages(ctx) {
  let q = '', kindF = null, showAck = false;
  const folded = load('corvo.lenses', {});

  // ── I VIGIAR: answer first. The state of the city in one plate, then what each sensor that is on is reading now, then
  // the layers as lenses: each lens is a question an analyst asks of the city ("what is moving?", "what is off-normal?")
  // and holds the layers that answer it. A lens switches its layers together; each layer stays a chip of its own.
  function watch(body, opts) {
    const A = ctx.alerts, live = A.list.filter((a) => !a.ack), red = live.filter((a) => a.sev >= 2).length, amb = live.filter((a) => a.sev === 1).length;
    const F = A.feeds, ok = F.filter((r) => r.s === 2).length, age = A.cycleAge;
    const all = listLayers().filter((l) => l.group !== 'analise'), qq = fold(q);
    const L = A.level, say = red ? $t`${red} ${red > 1 ? $t('alerts') : $t('alert')} to triage` : amb ? $t`${amb} ${amb > 1 ? $t('signals') : $t('signal')} on watch, no alert` : $t('Within normal');
    const on = all.filter((l) => l.on), readings = on.map((l) => [l, status(l)]).filter(([, st]) => st);
    let html = $t`<section class="cx-plate s${L}">
        <button type="button" class="st" data-go="alerts"><span class="cx-cap">STATE · {CITY}</span><b>${STATE[L]}</b><em>${esc(say)}</em></button>
        <div class="nums">
          <button type="button" class="${red ? 's2' : ''}" data-go="alerts"><b>${red}</b><span>alerts</span></button>
          <button type="button" class="${amb ? 's1' : ''}" data-go="alerts"><b>${amb}</b><span>on watch</span></button>
          <button type="button" data-go="feeds"><b>${F.length ? `${ok}<small>/${F.length}</small>` : '—'}</b><span>sources</span></button>
          <button type="button" data-go="feeds"><b>${age == null ? '—' : age < 120 ? `${age}<small>s</small>` : `${Math.round(age / 60)}<small>m</small>`}</b><span>cycle</span></button>
        </div></section>`;
    html += $t`<section class="cx-sec cx-readings"><h6 class="cx-cap">READINGS · NOW <b>${on.length}</b></h6>${readings.length
      ? readings.map(([l, st]) => $t`<button type="button" class="cx-read" data-l="${l.id}" title="Turn off ${esc(l.label)}"><b>${esc(l.label)}</b><span>${esc(st)}</span></button>`).join('')
      : `<p class="cx-muted">${on.length ? $t('The layers that are on haven\'t reported yet.') : $t('No sensor on. Choose a lens below.')}</p>`}</section>`;
    html += $t`<section class="cx-sec cx-lenshead"><h6 class="cx-cap">LENSES</h6><label class="cx-searchin">${svg(I.search)}<input type="search" placeholder="Search layers ( / )" value="${esc(q)}" spellcheck="false" autocomplete="off"></label></section>`;
    const used = new Set();
    const lenses = LENSES.map((x) => ({ ...x, ls: x.ids.map((id) => all.find((l) => l.id === id)).filter(Boolean) }));
    for (const x of lenses) for (const l of x.ls) used.add(l.id);
    const rest = all.filter((l) => !used.has(l.id));
    if (rest.length) lenses.push({ id: 'outros', name: $t('Other'), q: $t('Layers without a lens'), ls: rest });
    html += '<div class="cx-lenses">';
    for (const x of lenses) {
      const ls = x.ls.filter((l) => !qq || fold(`${l.label} ${l.id} ${l.about || ''} ${x.name}`).includes(qq));
      if (!ls.length) continue;
      const n = x.ls.filter((l) => l.on).length, f = !qq && (folded[x.id] ?? x.fold ?? false);
      html += `<section class="cx-lens ${n ? 'lit' : ''} ${f ? 'folded' : ''}" data-x="${x.id}">
        <header><button type="button" class="cx-lh" data-fold title="${f ? $t('Open') : $t('Close')}"><b>${esc(x.name)}</b><em>${esc(x.q)}</em></button>
          <button type="button" class="cx-lall" data-all title="${n ? $t('Turn the lens off') : $t('Turn the lens on')}">${n ? `${n}<small>/${x.ls.length}</small>` : `0<small>/${x.ls.length}</small>`}</button></header>
        <div class="cx-chips2">${(f ? ls.filter((l) => l.on) : ls).map((l) => `<button type="button" class="cx-lay ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}" title="${esc(l.about || l.label)}">${svg(l.icon)}<span>${esc(l.label)}</span></button>`).join('')}</div></section>`;
    }
    html += '</div>';
    html += $t`<section class="cx-sec" id="cx-feeds"><h6 class="cx-cap">SOURCES <b>${ok}/${F.length}</b>${age != null ? $t`<span class="cx-mono dim">cycle ${age < 120 ? age + ' s' : Math.round(age / 60) + ' min'} ago</span>` : ''}</h6>
      ${F.map((r) => `<div class="cx-feed f${Math.max(0, r.s)}"><i></i><b>${r.k}</b><span>${esc(r.about)}</span><em>${r.v != null ? Math.round(r.v * 100) + '%' : ['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}</em></div>`).join('') || $t('<p class="cx-muted">contacting the collectors…</p>')}
      <p class="cx-foot">Each source shows the share of expected samples that arrived in the last cycle. Nothing on screen pretends to be live when it isn't.</p></section>`;
    const keep = body.querySelector('.cx-searchin input') === document.activeElement;
    body.innerHTML = html;
    const inp = body.querySelector('.cx-searchin input');
    inp.oninput = () => { q = inp.value; watch(body); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') body.querySelector('.cx-lay')?.click(); if (e.key === 'Escape') { q = ''; watch(body); } };
    if (keep || opts?.focus === 'search') { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    if (opts?.focus === 'feeds') body.querySelector('#cx-feeds')?.scrollIntoView({ block: 'start' });
    body.onclick = (e) => {
      const l = e.target.closest('[data-l]'); if (l) return setLayer(l.dataset.l);
      const lens = e.target.closest('.cx-lens'), x = lens && lenses.find((y) => y.id === lens.dataset.x);
      if (x && e.target.closest('[data-fold]')) { folded[x.id] = !lens.classList.contains('folded'); store('corvo.lenses', folded); return watch(body); }
      if (x && e.target.closest('[data-all]')) {
        // a lens on: every plain layer of it, plus its first map (map layers replace each other); off: all of it
        if (x.ls.some((y) => y.on)) for (const y of x.ls) setLayer(y.id, false);
        else { let map = false; for (const y of x.ls) { if (!y.exclusive) setLayer(y.id, true); else if (!map) { map = true; setLayer(y.id, true); } } }
        return;
      }
      const go = e.target.closest('[data-go]'); if (go) go.dataset.go === 'feeds' ? body.querySelector('#cx-feeds')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) : ctx.open('alerts');
    };
  }

  // ── 02 ALERTAS: the triage queue ──
  function alerts(body) {
    const A = ctx.alerts, all = A.list, kinds = [...new Set(all.map((a) => a.kind))];
    const live = all.filter((a) => !a.ack), acked = all.filter((a) => a.ack);
    const shown = (kindF ? live.filter((a) => a.kind === kindF) : live);
    const row = (a) => $t`<div class="cx-al s${a.sev} ${a.ack ? 'ack' : ''}" data-id="${esc(a.id)}"><i class="sv"></i>
      <button type="button" class="main" data-open><span class="k"><b>${SEV[a.sev]}</b>${esc(kindCode(a.kind))}<em>${a.t ? ago(a.t) : ''}</em></span><span class="ti">${esc(a.title)}</span>${a.where ? `<span class="wh">${esc(a.where)}</span>` : ''}${a.why ? `<span class="wy">${esc(a.why)}</span>` : ''}</button>
      <span class="ops"><button type="button" class="cx-ic" data-fly title="View on map">${svg(I.fly)}</button><button type="button" class="cx-ic" data-pin title="Pin to case">${svg(I.pin)}</button><button type="button" class="cx-ic" data-ack title="${a.ack ? $t('Reopen') : $t('Seen')}">${svg(a.ack ? I.replay : I.check)}</button></span></div>`;
    body.innerHTML = $t`<section class="cx-sec cx-chips"><button type="button" class="cx-chip ${kindF ? '' : 'on'}" data-k="">ALL <b>${live.length}</b></button>${kinds.map((k) => { const n = live.filter((a) => a.kind === k), hi = Math.max(-1, ...n.map((a) => a.sev)); return `<button type="button" class="cx-chip s${hi} ${kindF === k ? 'on' : ''}" data-k="${esc(k)}" title="${esc(kindLabel(k))}">${esc(kindCode(k))} <b>${n.length}</b></button>`; }).join('')}</section>
      <section class="cx-sec cx-queue">${shown.map(row).join('') || $t`<div class="cx-empty">${svg(I.check)}<p><b>Queue clear.</b> ${kindF ? $t('Nothing of this kind to triage.') : $t('The city is within normal.')}</p></div>`}</section>
      ${acked.length ? $t`<section class="cx-sec"><button type="button" class="cx-gh" data-acked><i class="chev ${showAck ? 'open' : ''}">${svg(I.chev)}</i><h6 class="cx-cap">SEEN</h6><b>${acked.length}</b></button>${showAck ? `<div class="cx-queue">${acked.map(row).join('')}</div>` : ''}</section>` : ''}
      <p class="cx-foot">${A.learning ? $t`${A.learning} detections still learning (not counted). ` : ''}Watch = amber · alert = red. An alert only turns red when its detector confirms it (patterns: sev 2 and score ≥ 40).</p>`;
    body.onclick = (e) => {
      const chip = e.target.closest('.cx-chip'); if (chip) { kindF = chip.dataset.k || null; return alerts(body); }
      if (e.target.closest('[data-acked]')) { showAck = !showAck; return alerts(body); }
      const r = e.target.closest('.cx-al'); if (!r) return;
      const a = A.find(r.dataset.id); if (!a) return;
      if (e.target.closest('[data-ack]')) return A.ack(a.id, !a.ack);
      if (e.target.closest('[data-pin]')) { ctx.dossier.pin({ id: a.id, type: 'alert', kind: a.kind, sev: a.sev, title: a.title, where: a.where || '', why: a.why || '', lat: a.lat, lon: a.lon, t: a.t }); return; }
      if (e.target.closest('[data-fly]')) { if (a.layer) setLayer(a.layer, true); return ctx.flyTo(a.lat, a.lon, a.kind === 'SISMO' ? 30000 : 1200); }
      ctx.dossier.openAlert(a);
    };
  }

  // ── IV ANÁLISE: instruments. Each one is named by the question it answers; the one in use is a marble slab and its own
  // panel opens on the map. The modes (photo, drive) follow.
  function analysis(body) {
    const tools = listLayers().filter((l) => l.group === 'analise');
    const acts = listActions().filter((a) => a.id !== 'vista');
    body.innerHTML = $t`<section class="cx-sec"><h6 class="cx-cap">INSTRUMENTS <b>${tools.filter((t) => t.on).length}/${tools.length}</b></h6><div class="cx-tools">${tools.map((l, i) => { const st = status(l), d = TOOL[l.id] || [l.label, l.about || '']; return `<button type="button" class="cx-tool ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}" title="${esc(d[1])}"><span class="n">${ROMAN[i] || i + 1}</span><b>${esc(l.label)}</b><em>${esc(d[0])}</em>${st ? `<small>${esc(st)}</small>` : ''}</button>`; }).join('')}</div></section>
      <section class="cx-sec"><h6 class="cx-cap">MODES</h6><div class="cx-modes2">${acts.map((a) => `<button type="button" class="cx-btn ${a.active ? 'on' : ''}" data-a="${a.id}">${svg(a.icon)}${esc(a.label)}${a.key ? `<kbd>${a.key}</kbd>` : ''}</button>`).join('')}</div></section>
      <p class="cx-foot">A still right-click on a point in the city opens that spot's dossier, with line of sight, reach and replay from there.</p>`;
    body.onclick = (e) => {
      const t = e.target.closest('[data-l]'); if (t) return setLayer(t.dataset.l);
      const a = e.target.closest('[data-a]'); if (a) { const x = listActions().find((y) => y.id === a.dataset.a); if (ctx.phone.matches) ctx.close(); x?.run(); }
    };
  }

  // ── 05 BRIEFING: a situation report written from the live state + the case ──
  function sitrep() {
    const A = ctx.alerts, now = new Date(), live = A.list.filter((a) => !a.ack && a.sev >= 1), k = ctx.dossier.case;
    const lines = [];
    lines.push($t`SITREP CORVO · {CITY} · ${dtg(now)}`);
    lines.push($t`State: ${STATE[A.level]} · ${live.filter((a) => a.sev >= 2).length} alerts · ${live.filter((a) => a.sev === 1).length} on watch · ${A.list.filter((a) => a.ack).length} seen`);
    lines.push('');
    lines.push($t('1. SITUATION'));
    const byKind = {}; for (const a of live) byKind[a.kind] = (byKind[a.kind] || 0) + 1;
    lines.push(Object.keys(byKind).length ? Object.entries(byKind).map(([kk, n]) => `- ${kindLabel(kk)}: ${n}`).join('\n') : $t('- No active alerts. The city is within normal.'));
    lines.push('');
    lines.push($t('2. ACTIVE ALERTS'));
    if (!live.length) lines.push($t('- None.'));
    for (const a of live.slice(0, 10)) lines.push(`- [${SEV[a.sev]}] ${a.title}${a.where ? ` — ${a.where}` : ''}${isFinite(a.lat) ? ` (${mgrs(a.lat, a.lon)})` : ''}${a.t ? $t`, since ${lisHM.format(new Date(a.t * 1000))}` : ''}${a.why ? `. ${a.why}` : ''}`);
    lines.push('');
    lines.push($t`3. CASE: ${k.name}`);
    if (!k.items.length) lines.push($t('- No pinned subjects.'));
    for (const x of k.items) lines.push(`- ${kindLabel(x.kind)}: ${x.title}${x.where ? ` — ${x.where}` : ''}${isFinite(x.lat) ? ` (${mgrs(x.lat, x.lon)})` : ''}`);
    if (k.notes.trim()) { lines.push(''); lines.push($t('Analyst notes:')); lines.push(k.notes.trim()); }
    lines.push('');
    lines.push($t('4. SOURCES'));
    lines.push(A.feeds.length ? A.feeds.map((r) => `${r.k} ${['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}`).join(' · ') : $t('contacting the collectors'));
    if (A.learning) lines.push($t`${A.learning} detections still in the learning phase, not counted.`);
    lines.push('');
    lines.push($t('Aggregate, public data. No person is identified or followed.'));
    return lines.join('\n');
  }
  function brief(body) {
    const text = sitrep(), A = ctx.alerts;
    const live = A.list.filter((a) => !a.ack && a.sev >= 1);
    body.innerHTML = $t`<section class="cx-sec cx-dtg"><div><span class="cx-cap">DTG</span><b>${dtg()}</b></div><div><span class="cx-cap">STATE</span><b class="s${A.level}">${STATE[A.level]}</b></div><div><span class="cx-cap">ACTIVE</span><b>${live.length}</b></div><div><span class="cx-cap">CASE</span><b>${ctx.dossier.caseSize()}</b></div></section>
      <section class="cx-sec"><article class="cx-tablet"><header><b>SITREP</b><span>${esc(dtg())}</span></header><pre>${esc(text.split('\n').slice(1).join('\n').trim())}</pre></article></section>
      <section class="cx-sec cx-acts">
        <button type="button" class="cx-btn" data-b="copy">${svg(I.copy)}Copy</button>
        <button type="button" class="cx-btn" data-b="md">${svg(I.download)}Markdown</button>
        <button type="button" class="cx-btn" data-b="print">${svg(I.print)}Print / PDF</button>
        <button type="button" class="cx-btn" data-b="photo">${svg('<rect x="3" y="6.5" width="18" height="13"/><circle cx="12" cy="13" r="3.6"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/>')}Image</button>
        <button type="button" class="cx-btn pri" data-b="ask">${svg(I.ask)}Draft with the analyst</button>
      </section>
      <p class="cx-foot">The report is written from the live state and the case (notes included). "Draft with the analyst" asks for a prose assessment from the same sources.</p>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-b]'); if (!b) return;
      const t = sitrep(), k = b.dataset.b;
      if (k === 'copy') { try { await navigator.clipboard.writeText(t); b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); } catch { /* blocked */ } }
      else if (k === 'md') { const md = t.replace(/^(SITREP.*)$/m, '# $1').replace(/^(\d\. .*)$/gm, '## $1'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })); a.download = `corvo-sitrep-${dtg().replace(/\s/g, '')}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
      else if (k === 'print') { const w = window.open('', '_blank'); if (!w) return; w.document.write(`<!doctype html><title>SITREP CORVO</title><style>body{font:12px/1.55 ui-monospace,Menlo,monospace;margin:18mm;color:#000}pre{white-space:pre-wrap}</style><pre>${esc(t)}</pre>`); w.document.close(); w.focus(); w.print(); }
      else if (k === 'photo') listActions().find((a) => a.id === 'photo')?.run();
      else if (k === 'ask') ctx.alf?.ask?.($t`Draft a short intelligence assessment (BLUF first, then the key points and what to watch over the next 2 hours) from this SITREP. Check the data with your tools.

${t}`);
    };
  }

  function render(id, body, opts = {}) {
    const a = document.activeElement;
    if (!opts.force && a && body.contains(a) && /TEXTAREA|INPUT/.test(a.tagName) && a.type !== 'search') return;   // never under the analyst's typing
    if (id === 'watch') watch(body, opts);
    else if (id === 'alerts') alerts(body);
    else if (id === 'dossier') ctx.dossier.render(body);
    else if (id === 'analysis') analysis(body);
    else if (id === 'brief') brief(body);
  }
  return { render, sitrep };
}
