// The five stages' panels (the dossier has its own module). Each render() redraws the stage from the live state; the shell
// calls it when the stage opens and whenever its data changes.
import { listLayers, listActions, setLayer, GROUPS } from '../layers/registry.js';
import { svg, I } from './icons.js';
import { STATE, kindLabel, kindCode } from './alerts.js';
import { mgrs, dtg, ago, esc, fold, lisHM } from './geo.js';

const SEV = ['INFO', 'VIGIA', 'ALERTA'];
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
// what each analysis tool is for, in one line (the layers' own `about` is written for the analyst model, in English)
const TOOL = {
  'linha-vista': 'O que se vê de um ponto: alvo visível ou bacia visual, sobre o LiDAR da cidade',
  alcance: 'Minutos de um ponto a toda a cidade, a pé, de transportes ou de carro',
  replay: 'Rever um dia arquivado, quarto de hora a quarto de hora, no 3D',
  infra: 'Rede elétrica em 3D e o que depende de cada subestação',
  emergencia: 'Tempos de resposta de bombeiros, INEM e polícia',
  mudanca: 'O que mudou no terreno desde 2017 (Sentinel-2)',
  cenario: 'Sismo histórico ou à medida: intensidade e danos prováveis',
  medir: 'Distâncias, áreas, alturas e perfis sobre a cidade desenhada',
  resiliencia: 'Varrimento N-1 / N-2 da rede e plano de proteção',
};
const status = (l) => { try { return l.on ? l.status?.() || '' : ''; } catch { return ''; } };

export function createStages(ctx) {
  let q = '', kindF = null, showAck = false;
  const folded = load('corvo.folded', { mapa: true, ambiente: true });

  // ── 01 VIGIAR: what is switched on, what the sensors are saying, how healthy each feed is ──
  function watch(body, opts) {
    const A = ctx.alerts, live = A.list.filter((a) => !a.ack), red = live.filter((a) => a.sev >= 2).length, amb = live.filter((a) => a.sev === 1).length;
    const F = A.feeds, ok = F.filter((r) => r.s === 2).length, age = A.cycleAge;
    const layers = listLayers().filter((l) => l.group !== 'analise'), qq = fold(q);
    const groups = Object.keys(GROUPS).filter((g) => g !== 'analise');
    let html = `<section class="cx-sec cx-kpis">
      <button type="button" class="cx-kpi ${red ? 's2' : ''}" data-go="alerts"><b>${red}</b><span>alertas</span></button>
      <button type="button" class="cx-kpi ${amb ? 's1' : ''}" data-go="alerts"><b>${amb}</b><span>em vigia</span></button>
      <button type="button" class="cx-kpi" data-go="feeds"><b>${F.length ? `${ok}<small>/${F.length}</small>` : '—'}</b><span>fontes ok</span></button>
      <div class="cx-kpi"><b>${age == null ? '—' : age < 120 ? `${age}<small>s</small>` : `${Math.round(age / 60)}<small>min</small>`}</b><span>ciclo</span></div></section>
      <section class="cx-sec"><label class="cx-searchin">${svg(I.search)}<input type="search" placeholder="Procurar camada ( / )" value="${esc(q)}" spellcheck="false" autocomplete="off"></label></section>`;
    for (const g of groups) {
      const ls = layers.filter((l) => l.group === g && (!qq || fold(`${l.label} ${l.id} ${l.about || ''}`).includes(qq)));
      if (!ls.length) continue;
      const on = ls.filter((l) => l.on).length, f = !qq && (folded[g] ?? false) && !on;
      html += `<section class="cx-sec cx-grp ${f ? 'folded' : ''}" data-g="${g}"><button type="button" class="cx-gh"><i class="chev">${svg(I.chev)}</i><h6 class="cx-cap">${GROUPS[g].toUpperCase()}</h6><b class="${on ? 'lit' : ''}">${on}/${ls.length}</b></button>
        <div class="cx-list">${ls.map((l) => { const st = status(l); return `<button type="button" class="cx-layer ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}" title="${esc(l.about || l.label)}">${svg(l.icon)}<span class="t"><b>${esc(l.label)}</b>${st ? `<small>${esc(st)}</small>` : ''}</span><i class="sw"></i></button>`; }).join('')}</div></section>`;
    }
    html += `<section class="cx-sec" id="cx-feeds"><h6 class="cx-cap">FONTES <b>${ok}/${F.length}</b>${age != null ? `<span class="cx-mono dim">ciclo há ${age < 120 ? age + ' s' : Math.round(age / 60) + ' min'}</span>` : ''}</h6>
      ${F.map((r) => `<div class="cx-feed f${Math.max(0, r.s)}"><i></i><b>${r.k}</b><span>${esc(r.about)}</span><em>${r.v != null ? Math.round(r.v * 100) + '%' : ['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}</em></div>`).join('') || '<p class="cx-muted">a contactar os coletores…</p>'}
      <p class="cx-foot">Cada fonte mostra a fração das amostras esperadas que chegaram no último ciclo. Nada no ecrã finge estar ao vivo quando não está.</p></section>`;
    const keep = body.querySelector('.cx-searchin input') === document.activeElement;
    body.innerHTML = html;
    const inp = body.querySelector('.cx-searchin input');
    inp.oninput = () => { q = inp.value; watch(body); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') body.querySelector('.cx-layer')?.click(); if (e.key === 'Escape') { q = ''; watch(body); } };
    if (keep || opts?.focus === 'search') { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    if (opts?.focus === 'feeds') body.querySelector('#cx-feeds')?.scrollIntoView({ block: 'start' });
    body.onclick = (e) => {
      const l = e.target.closest('.cx-layer'); if (l) return setLayer(l.dataset.l);
      const gh = e.target.closest('.cx-gh'); if (gh) { const g = gh.parentElement.dataset.g; folded[g] = !gh.parentElement.classList.contains('folded'); store('corvo.folded', folded); return watch(body); }
      const go = e.target.closest('[data-go]'); if (go) go.dataset.go === 'feeds' ? body.querySelector('#cx-feeds')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) : ctx.open('alerts');
    };
  }

  // ── 02 ALERTAS: the triage queue ──
  function alerts(body) {
    const A = ctx.alerts, all = A.list, kinds = [...new Set(all.map((a) => a.kind))];
    const live = all.filter((a) => !a.ack), acked = all.filter((a) => a.ack);
    const shown = (kindF ? live.filter((a) => a.kind === kindF) : live);
    const row = (a) => `<div class="cx-al s${a.sev} ${a.ack ? 'ack' : ''}" data-id="${esc(a.id)}"><i class="sv"></i>
      <button type="button" class="main" data-open><span class="k"><b>${SEV[a.sev]}</b>${esc(kindCode(a.kind))}<em>${a.t ? ago(a.t) : ''}</em></span><span class="ti">${esc(a.title)}</span>${a.where ? `<span class="wh">${esc(a.where)}</span>` : ''}${a.why ? `<span class="wy">${esc(a.why)}</span>` : ''}</button>
      <span class="ops"><button type="button" class="cx-ic" data-fly title="Ver no mapa">${svg(I.fly)}</button><button type="button" class="cx-ic" data-pin title="Fixar no caso">${svg(I.pin)}</button><button type="button" class="cx-ic" data-ack title="${a.ack ? 'Reabrir' : 'Visto'}">${svg(a.ack ? I.replay : I.check)}</button></span></div>`;
    body.innerHTML = `<section class="cx-sec cx-chips"><button type="button" class="cx-chip ${kindF ? '' : 'on'}" data-k="">TODOS <b>${live.length}</b></button>${kinds.map((k) => { const n = live.filter((a) => a.kind === k), hi = Math.max(-1, ...n.map((a) => a.sev)); return `<button type="button" class="cx-chip s${hi} ${kindF === k ? 'on' : ''}" data-k="${esc(k)}" title="${esc(kindLabel(k))}">${esc(kindCode(k))} <b>${n.length}</b></button>`; }).join('')}</section>
      <section class="cx-sec cx-queue">${shown.map(row).join('') || `<div class="cx-empty">${svg(I.check)}<p><b>Fila limpa.</b> ${kindF ? 'Nada deste tipo por triar.' : 'A cidade está dentro do normal.'}</p></div>`}</section>
      ${acked.length ? `<section class="cx-sec"><button type="button" class="cx-gh" data-acked><i class="chev ${showAck ? 'open' : ''}">${svg(I.chev)}</i><h6 class="cx-cap">VISTOS</h6><b>${acked.length}</b></button>${showAck ? `<div class="cx-queue">${acked.map(row).join('')}</div>` : ''}</section>` : ''}
      <p class="cx-foot">${A.learning ? `${A.learning} deteções em aprendizagem (não contadas). ` : ''}Vigia = âmbar · alerta = vermelho. Um alerta só fica vermelho quando o detetor o confirma (padrões: sev 2 e score ≥ 40).</p>`;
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

  // ── 04 ANÁLISE: the tools an analyst points at a place or a time, and the modes ──
  function analysis(body) {
    const tools = listLayers().filter((l) => l.group === 'analise');
    const acts = listActions().filter((a) => a.id !== 'vista');
    body.innerHTML = `<section class="cx-sec"><h6 class="cx-cap">FERRAMENTAS <b>${tools.filter((t) => t.on).length}/${tools.length}</b></h6><div class="cx-tools">${tools.map((l) => { const st = status(l); return `<button type="button" class="cx-tool ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}">${svg(l.icon)}<span class="t"><b>${esc(l.label)}</b><small>${esc(st || TOOL[l.id] || '')}</small></span><i class="sw"></i></button>`; }).join('')}</div></section>
      <section class="cx-sec"><h6 class="cx-cap">MODOS</h6><div class="cx-tools">${acts.map((a) => `<button type="button" class="cx-tool ${a.active ? 'on' : ''}" data-a="${a.id}">${svg(a.icon)}<span class="t"><b>${esc(a.label)}</b>${a.key ? `<small>tecla ${a.key}</small>` : ''}</span></button>`).join('')}</div></section>
      <p class="cx-foot">Dica: clique direito num ponto da cidade abre o dossiê desse local, com linha de vista, alcance e replay a partir dali.</p>`;
    body.onclick = (e) => {
      const t = e.target.closest('[data-l]'); if (t) return setLayer(t.dataset.l);
      const a = e.target.closest('[data-a]'); if (a) { const x = listActions().find((y) => y.id === a.dataset.a); if (ctx.phone.matches) ctx.close(); x?.run(); }
    };
  }

  // ── 05 BRIEFING: a situation report written from the live state + the case ──
  function sitrep() {
    const A = ctx.alerts, now = new Date(), live = A.list.filter((a) => !a.ack && a.sev >= 1), k = ctx.dossier.case;
    const lines = [];
    lines.push(`SITREP CORVO · LISBOA · ${dtg(now)}`);
    lines.push(`Estado: ${STATE[A.level]} · ${live.filter((a) => a.sev >= 2).length} alertas · ${live.filter((a) => a.sev === 1).length} em vigia · ${A.list.filter((a) => a.ack).length} vistos`);
    lines.push('');
    lines.push('1. SITUAÇÃO');
    const byKind = {}; for (const a of live) byKind[a.kind] = (byKind[a.kind] || 0) + 1;
    lines.push(Object.keys(byKind).length ? Object.entries(byKind).map(([kk, n]) => `- ${kindLabel(kk)}: ${n}`).join('\n') : '- Sem alertas ativos. A cidade está dentro do normal.');
    lines.push('');
    lines.push('2. ALERTAS ATIVOS');
    if (!live.length) lines.push('- Nenhum.');
    for (const a of live.slice(0, 10)) lines.push(`- [${SEV[a.sev]}] ${a.title}${a.where ? ` — ${a.where}` : ''}${isFinite(a.lat) ? ` (${mgrs(a.lat, a.lon)})` : ''}${a.t ? `, desde ${lisHM.format(new Date(a.t * 1000))}` : ''}${a.why ? `. ${a.why}` : ''}`);
    lines.push('');
    lines.push(`3. CASO: ${k.name}`);
    if (!k.items.length) lines.push('- Sem sujeitos fixados.');
    for (const x of k.items) lines.push(`- ${x.kind}: ${x.title}${x.where ? ` — ${x.where}` : ''}${isFinite(x.lat) ? ` (${mgrs(x.lat, x.lon)})` : ''}`);
    if (k.notes.trim()) { lines.push(''); lines.push('Notas do analista:'); lines.push(k.notes.trim()); }
    lines.push('');
    lines.push('4. FONTES');
    lines.push(A.feeds.length ? A.feeds.map((r) => `${r.k} ${['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}`).join(' · ') : 'a contactar os coletores');
    if (A.learning) lines.push(`${A.learning} deteções em fase de aprendizagem não contadas.`);
    lines.push('');
    lines.push('Dados agregados e públicos. Nenhuma pessoa é identificada ou seguida.');
    return lines.join('\n');
  }
  function brief(body) {
    const text = sitrep(), A = ctx.alerts;
    const live = A.list.filter((a) => !a.ack && a.sev >= 1);
    body.innerHTML = `<section class="cx-sec cx-dtg"><div><span class="cx-cap">GDH</span><b>${dtg()}</b></div><div><span class="cx-cap">ESTADO</span><b class="s${A.level}">${STATE[A.level]}</b></div><div><span class="cx-cap">ATIVOS</span><b>${live.length}</b></div><div><span class="cx-cap">CASO</span><b>${ctx.dossier.caseSize()}</b></div></section>
      <section class="cx-sec"><h6 class="cx-cap">RELATÓRIO DE SITUAÇÃO</h6><pre class="cx-doc">${esc(text)}</pre></section>
      <section class="cx-sec cx-acts">
        <button type="button" class="cx-btn" data-b="copy">${svg(I.copy)}Copiar</button>
        <button type="button" class="cx-btn" data-b="md">${svg(I.download)}Markdown</button>
        <button type="button" class="cx-btn" data-b="print">${svg(I.print)}Imprimir / PDF</button>
        <button type="button" class="cx-btn" data-b="photo">${svg('<rect x="3" y="6.5" width="18" height="13"/><circle cx="12" cy="13" r="3.6"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/>')}Imagem</button>
        <button type="button" class="cx-btn pri" data-b="ask">${svg(I.ask)}Redigir com o analista</button>
      </section>
      <p class="cx-foot">O relatório é escrito a partir do estado ao vivo e do caso (notas incluídas). "Redigir com o analista" pede uma avaliação em prosa com as mesmas fontes.</p>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-b]'); if (!b) return;
      const t = sitrep(), k = b.dataset.b;
      if (k === 'copy') { try { await navigator.clipboard.writeText(t); b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); } catch { /* blocked */ } }
      else if (k === 'md') { const md = t.replace(/^(SITREP.*)$/m, '# $1').replace(/^(\d\. .*)$/gm, '## $1'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })); a.download = `corvo-sitrep-${dtg().replace(/\s/g, '')}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
      else if (k === 'print') { const w = window.open('', '_blank'); if (!w) return; w.document.write(`<!doctype html><title>SITREP CORVO</title><style>body{font:12px/1.55 ui-monospace,Menlo,monospace;margin:18mm;color:#000}pre{white-space:pre-wrap}</style><pre>${esc(t)}</pre>`); w.document.close(); w.focus(); w.print(); }
      else if (k === 'photo') listActions().find((a) => a.id === 'photo')?.run();
      else if (k === 'ask') ctx.alf?.ask?.(`Redige uma avaliação de inteligência curta (BLUF primeiro, depois os pontos-chave e o que vigiar nas próximas 2 horas) a partir deste SITREP. Verifica os dados com as tuas ferramentas.\n\n${t}`);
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
