// The five stages' panels (the dossier has its own module). Each render() redraws the stage from the live state; the shell
// calls it when the stage opens and whenever its data changes.
import { listLayers, listActions, setLayer } from '../layers/registry.js';
import { svg, I } from './icons.js';
import { STATE, kindLabel, kindCode } from './alerts.js';
import { mgrs, dtg, ago, esc, fold, lisHM } from './geo.js';

const SEV = ['INFO', 'VIGIA', 'ALERTA'];
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
// what each analysis tool is for, in one line (the layers' own `about` is written for the analyst model, in English)
const TOOL = {
  'linha-vista': ['O que se vê daqui?', 'Alvo visível ou bacia visual de um ponto, sobre o LiDAR da cidade'],
  alcance: ['Até onde se chega?', 'Minutos de um ponto a toda a cidade, a pé, de transportes ou de carro'],
  replay: ['O que aconteceu aqui?', 'Um dia arquivado, quarto de hora a quarto de hora, no 3D'],
  infra: ['O que depende disto?', 'A rede elétrica em 3D e o que cai com cada subestação'],
  resiliencia: ['Onde a rede é frágil?', 'Varrimento N-1 / N-2 da rede e plano de proteção'],
  emergencia: ['Quanto tarda o socorro?', 'Tempos de resposta de bombeiros, INEM e polícia'],
  cenario: ['E se a terra tremer?', 'Sismo histórico ou à medida: intensidade e danos prováveis'],
  mudanca: ['O que mudou no terreno?', 'Diferenças no solo desde 2017 (Sentinel-2)'],
  medir: ['Que distância, que altura?', 'Distâncias, áreas, alturas e perfis sobre a cidade'],
};
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
// the lenses of Vigiar: each one a question, holding the layers that answer it (any layer left over goes to "Outros")
const LENSES = [
  { id: 'mov', name: 'Movimento', q: 'O que se move agora', ids: ['traffic', 'transit', 'planes', 'cams'] },
  { id: 'anom', name: 'Anomalia', q: 'O que foge ao normal', ids: ['padroes', 'engano', 'gnss', 'intencao', 'atividade', 'pessoas'] },
  { id: 'rede', name: 'Rede', q: 'O que está a falhar', ids: ['cascata', 'apagoes', 'solo'] },
  { id: 'vem', name: 'Horizonte', q: 'O que vem a seguir', ids: ['horizonte', 'orbitas', 'sismos', 'events'] },
  { id: 'amb', name: 'Ambiente', q: 'O tempo sobre a cidade', ids: ['temperatura', 'vento', 'chuva', 'ar', 'humidade', 'calor', 'vegetacao', 'ndvi'], fold: true },
  { id: 'mapa', name: 'Mapa', q: 'Referências', ids: ['nomes', 'freguesias', 'densidade', 'stops', 'rapido'], fold: true },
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
    const L = A.level, say = red ? `${red} ${red > 1 ? 'alertas' : 'alerta'} por triar` : amb ? `${amb} ${amb > 1 ? 'sinais' : 'sinal'} em vigia, nenhum alerta` : 'Dentro do normal';
    const on = all.filter((l) => l.on), readings = on.map((l) => [l, status(l)]).filter(([, st]) => st);
    let html = `<section class="cx-plate s${L}">
        <button type="button" class="st" data-go="alerts"><span class="cx-cap">ESTADO · LISBOA</span><b>${STATE[L]}</b><em>${esc(say)}</em></button>
        <div class="nums">
          <button type="button" class="${red ? 's2' : ''}" data-go="alerts"><b>${red}</b><span>alertas</span></button>
          <button type="button" class="${amb ? 's1' : ''}" data-go="alerts"><b>${amb}</b><span>em vigia</span></button>
          <button type="button" data-go="feeds"><b>${F.length ? `${ok}<small>/${F.length}</small>` : '—'}</b><span>fontes</span></button>
          <button type="button" data-go="feeds"><b>${age == null ? '—' : age < 120 ? `${age}<small>s</small>` : `${Math.round(age / 60)}<small>m</small>`}</b><span>ciclo</span></button>
        </div></section>`;
    html += `<section class="cx-sec cx-readings"><h6 class="cx-cap">LEITURAS · AGORA <b>${on.length}</b></h6>${readings.length
      ? readings.map(([l, st]) => `<button type="button" class="cx-read" data-l="${l.id}" title="Desligar ${esc(l.label)}"><b>${esc(l.label)}</b><span>${esc(st)}</span></button>`).join('')
      : `<p class="cx-muted">${on.length ? 'As camadas ligadas ainda não reportaram.' : 'Nenhum sensor ligado. Escolha uma lente abaixo.'}</p>`}</section>`;
    html += `<section class="cx-sec cx-lenshead"><h6 class="cx-cap">LENTES</h6><label class="cx-searchin">${svg(I.search)}<input type="search" placeholder="Procurar camada ( / )" value="${esc(q)}" spellcheck="false" autocomplete="off"></label></section>`;
    const used = new Set();
    const lenses = LENSES.map((x) => ({ ...x, ls: x.ids.map((id) => all.find((l) => l.id === id)).filter(Boolean) }));
    for (const x of lenses) for (const l of x.ls) used.add(l.id);
    const rest = all.filter((l) => !used.has(l.id));
    if (rest.length) lenses.push({ id: 'outros', name: 'Outros', q: 'Camadas sem lente', ls: rest });
    html += '<div class="cx-lenses">';
    for (const x of lenses) {
      const ls = x.ls.filter((l) => !qq || fold(`${l.label} ${l.id} ${l.about || ''} ${x.name}`).includes(qq));
      if (!ls.length) continue;
      const n = x.ls.filter((l) => l.on).length, f = !qq && (folded[x.id] ?? x.fold ?? false);
      html += `<section class="cx-lens ${n ? 'lit' : ''} ${f ? 'folded' : ''}" data-x="${x.id}">
        <header><button type="button" class="cx-lh" data-fold title="${f ? 'Abrir' : 'Fechar'}"><b>${esc(x.name)}</b><em>${esc(x.q)}</em></button>
          <button type="button" class="cx-lall" data-all title="${n ? 'Desligar a lente' : 'Ligar a lente'}">${n ? `${n}<small>/${x.ls.length}</small>` : `0<small>/${x.ls.length}</small>`}</button></header>
        <div class="cx-chips2">${(f ? ls.filter((l) => l.on) : ls).map((l) => `<button type="button" class="cx-lay ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}" title="${esc(l.about || l.label)}">${svg(l.icon)}<span>${esc(l.label)}</span></button>`).join('')}</div></section>`;
    }
    html += '</div>';
    html += `<section class="cx-sec" id="cx-feeds"><h6 class="cx-cap">FONTES <b>${ok}/${F.length}</b>${age != null ? `<span class="cx-mono dim">ciclo há ${age < 120 ? age + ' s' : Math.round(age / 60) + ' min'}</span>` : ''}</h6>
      ${F.map((r) => `<div class="cx-feed f${Math.max(0, r.s)}"><i></i><b>${r.k}</b><span>${esc(r.about)}</span><em>${r.v != null ? Math.round(r.v * 100) + '%' : ['sem dados', 'parcial', 'ok'][Math.max(0, r.s)]}</em></div>`).join('') || '<p class="cx-muted">a contactar os coletores…</p>'}
      <p class="cx-foot">Cada fonte mostra a fração das amostras esperadas que chegaram no último ciclo. Nada no ecrã finge estar ao vivo quando não está.</p></section>`;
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

  // ── IV ANÁLISE: instruments. Each one is named by the question it answers; the one in use is a marble slab and its own
  // panel opens on the map. The modes (photo, drive) follow.
  function analysis(body) {
    const tools = listLayers().filter((l) => l.group === 'analise');
    const acts = listActions().filter((a) => a.id !== 'vista');
    body.innerHTML = `<section class="cx-sec"><h6 class="cx-cap">INSTRUMENTOS <b>${tools.filter((t) => t.on).length}/${tools.length}</b></h6><div class="cx-tools">${tools.map((l, i) => { const st = status(l), d = TOOL[l.id] || [l.label, l.about || '']; return `<button type="button" class="cx-tool ${l.on ? 'on' : ''}" data-l="${l.id}" aria-pressed="${l.on}" title="${esc(d[1])}"><span class="n">${ROMAN[i] || i + 1}</span><b>${esc(l.label)}</b><em>${esc(d[0])}</em>${st ? `<small>${esc(st)}</small>` : ''}</button>`; }).join('')}</div></section>
      <section class="cx-sec"><h6 class="cx-cap">MODOS</h6><div class="cx-modes2">${acts.map((a) => `<button type="button" class="cx-btn ${a.active ? 'on' : ''}" data-a="${a.id}">${svg(a.icon)}${esc(a.label)}${a.key ? `<kbd>${a.key}</kbd>` : ''}</button>`).join('')}</div></section>
      <p class="cx-foot">Um clique direito parado num ponto da cidade abre o dossiê desse local, com linha de vista, alcance e replay a partir dali.</p>`;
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
      <section class="cx-sec"><article class="cx-tablet"><header><b>SITREP</b><span>${esc(dtg())}</span></header><pre>${esc(text.split('\n').slice(1).join('\n').trim())}</pre></article></section>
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
