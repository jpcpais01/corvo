// CASCATA — the second-order engine. Takes what the other engines see happening NOW (a dark patch on last night's VIIRS
// pass, an E-Redes cut in progress or starting soon) and runs it through the infrastructure model (src/infra/model.js:
// OSM grid, service areas × Censos residents, critical assets with typical backup hours) to say what fails next, and
// when: traffic lights at once, water pumps at once, mobile masts after ~3 h of battery, reservoirs after ~12 h,
// hospital generators after ~48–72 h. Every clock is "if the cut lasts", from typical backup values, not operator plans.
//
// RESILIÊNCIA — the red-cell view, done defensively: which single pieces of the grid would hurt most if they failed
// (N-1 sweep of every live substation through the same model: residents dark at once and after 4 h of feeder switching,
// hospitals / water / telecom / data on backup), which PAIRS hide a dependency (together they darken far more than
// apart: shared corridor, no independent back-feed), the road structures' detour cost (existing simulator), and a
// prioritised protection plan built from those numbers. Consequence analysis and mitigations only; no attack methods.
import { registerLayer, geo } from '../../layers/registry.js';
import { createOverlay } from '../../layers/overlay.js';
import { powerCascade, feeds, cellOf, BACKUP, LABEL, SUBKIND } from '../../infra/model.js';
import { BO_GRID } from './blackout.js';
import { theatre } from './panel.js';
import { report, esc, hm } from './bus.js';

const CRIT = { urg: 'Urgência', hosp: 'Hospital', eta: 'Água (tratamento)', pump: 'Água (elevatória)', epump: 'Esgotos (elevatória)', etar: 'ETAR', res: 'Reservatório', tower: 'Depósito elevado', mast: 'Antena móvel', exch: 'Central telefónica', dc: 'Centro de dados', ix: 'IXP', cls: 'Cabo submarino', fire: 'Bombeiros', amb: 'Ambulâncias', station: 'Posto de combustível', airport: 'Aeroporto' };
const GROUP = { saude: ['urg', 'hosp'], agua: ['eta', 'pump', 'epump', 'etar', 'res', 'tower'], tele: ['mast', 'exch', 'dc', 'ix', 'cls'], socorro: ['fire', 'amb'], comb: ['station'] };
const groupOf = (s) => Object.keys(GROUP).find((g) => GROUP[g].includes(s));
const fmt = (n) => (n >= 1e4 ? `${Math.round(n / 1000)} mil` : n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} mil` : String(Math.round(n)));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const pip = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };

// shared: the infra model + parish polygons, loaded once
let model = null, parishes = null;
function useModel(infra) { return (model ||= infra.load().then(() => ({ d: infra.data, M: infra.M, svc: infra.svc }))); }
function useParishes() { return (parishes ||= fetch('/layers/freguesias.json').then((r) => r.json()).then((j) => j.filter((f) => f.name).map((f) => ({ name: f.name, key: norm(f.name), rings: f.rings || [] }))).catch(() => [])); }
const inParish = (P, x, y) => { let inside = false; for (const r of P.rings) if (pip(r.p, x, y)) inside = !r.hole ? true : false; return inside; };

// the clock of a power loss starting at t0 (s) lasting until t1 (s, or null = unknown): one row per asset class
function chain(assets, d, t0, t1, signals) {
  const rows = [];
  if (signals) rows.push({ t: t0, what: `${signals} semáforos apagam`, s: 'signal', n: signals });
  const by = new Map();
  for (const i of assets) { const a = d.assets[i]; if (!CRIT[a.s]) continue; const L = by.get(a.s) || []; L.push(i); by.set(a.s, L); }
  for (const [s, L] of by) {
    const b = BACKUP[s] ?? 0, t = t0 + b * 3600;
    const hits = t1 == null || t < t1;
    rows.push({ t, s, n: L.length, hits, names: L.map((i) => d.assets[i].name).filter(Boolean).slice(0, 4), what: `${L.length} × ${CRIT[s]} ${b ? `esgota${L.length > 1 ? 'm' : ''} o apoio (${b} h)` : 'para de imediato (sem apoio)'}` });
  }
  return rows.sort((a, b) => a.t - b.t);
}

export function initCascade({ infra, engines, invalidate = () => {}, marks }) {
  if (!infra) return null;
  let on = false, panel = null, items = [], sel = 0, err = '', at = 0;
  const me = {};

  async function tick() {
    try {
      const { d, svc } = await useModel(infra), P = await useParishes();
      const now = Date.now() / 1000, out = [];
      // 1) dark patches from space (last night's pass): assets and residents inside the patch
      const bo = engines.blackout?.state;
      if (bo) {
        const { W, res, BB } = BO_GRID, t0 = Date.parse(bo.last.date + 'T02:00:00Z') / 1000;
        for (const p of bo.patches.filter((q) => q.f < 0)) {
          const px = new Set(p.px), hit = (x, y) => { const [la, lo] = geo.toLatLon(x, y), i = Math.floor((lo - BB.w) / res), j = Math.floor((BB.n - la) / res); return i >= 0 && i < W && px.has(j * W + i); };
          const assets = []; d.assets.forEach((a, i) => { if (hit(a.x, a.y)) assets.push(i); });
          let people = 0, signals = 0;
          const cnt = svc.count || (svc.count = (() => { const n = new Uint32Array(d.prim.length); for (const v of svc.a) if (v !== 0xffff) n[v]++; return n; })());
          // residents: svc cells whose centre falls in the patch (bounded scan around it)
          const [cx, cy] = geo.toLocal(p.lat, p.lon), R = Math.sqrt(p.area) * 1500 + 1000;
          for (let y = cy - R; y < cy + R; y += svc.cell) for (let x = cx - R; x < cx + R; x += svc.cell) { const c = cellOf(svc, x, y); if (c < 0 || svc.a[c] === 0xffff || !hit(x, y)) continue; people += d.subs[d.prim[svc.a[c]]].pop / (cnt[svc.a[c]] || 1); }
          for (let k = 0; k < d.signals.length; k += 2) if (Math.abs(d.signals[k] - cx) < R && Math.abs(d.signals[k + 1] - cy) < R && hit(d.signals[k], d.signals[k + 1])) signals++;
          out.push({ id: `bo:${bo.last.date}:${p.parish}`, src: 'blackout', title: `${p.planned ? 'Corte programado' : 'Zona às escuras'} vista do espaço · ${p.parish || ''}`, where: `${p.area.toFixed(1)} km² · ${Math.round((p.now / Math.max(0.1, p.base)) * 100)} % do brilho normal · passagem ${bo.last.date}`, lat: p.lat, lon: p.lon, t0, t1: null, people, assets, rows: chain(assets, d, t0, null, signals), planned: !!p.planned, note: 'Início ≈ hora da passagem (≈ 02:00); duração desconhecida: os relógios assumem que o corte persiste.' });
        }
      }
      // 2) E-Redes cuts in progress or starting in the next 6 h: critical assets in that parish whose backup ends before the cut does
      for (const h of engines.horizon?.items || []) {
        if (h.k !== 'power' || h.t > now + 6 * 3600 || h.t2 < now) continue;
        const F = P.find((f) => f.key === norm(h.parish)); if (!F) continue;
        const assets = []; d.assets.forEach((a, i) => { if (CRIT[a.s] && inParish(F, a.x, a.y)) assets.push(i); });
        const rows = chain(assets, d, h.t, h.t2, 0).filter((r) => r.hits);
        out.push({ id: `cut:${h.parish}:${h.t}`, src: 'cut', title: `Corte programado E-Redes · ${h.parish}`, where: `${h.muni || ''} · ${hm(h.t)}–${hm(h.t2)} · ${h.zips || '?'} códigos postais`, lat: h.lat, lon: h.lon, t0: h.t, t1: h.t2, people: null, assets, rows, planned: true, note: `O corte abrange ${h.zips || 'alguns'} códigos postais, não a freguesia toda: os ativos listados estão na freguesia e PODEM estar dentro. Só ficam os que esgotam o apoio antes do fim do corte (${hm(h.t2)}).` });
      }
      items = out.sort((a, b) => (a.planned - b.planned) || ((b.people || 0) - (a.people || 0)));
      at = now; err = '';
      report('cascade', items.filter((i) => i.rows.some((r) => r.hits !== false && r.t > now - 3600)).map((i) => {
        const nxt = i.rows.find((r) => r.t > now && r.hits !== false), hard = i.rows.some((r) => ['urg', 'hosp', 'eta', 'pump'].includes(r.s));
        return { id: `cas:${i.id}`, sev: !i.planned && hard ? 1 : 0, kind: 'CASCATA', title: `${i.title}${nxt ? ` · próximo: ${hm(nxt.t)} ${nxt.what}` : ''}`, where: i.where, lat: i.lat, lon: i.lon, t: now, layer: 'cascata' };
      }));
    } catch (e) { err = String(e.message || e); }
    paintSide(); paintGround();
  }

  // 3D: the patch's critical assets as pins on the ground overlay of the service raster
  let ov = null;
  function paintGround() {
    if (!model || !on) { ov?.hide(me); return; }
    model.then(({ d, svc }) => {
      ov ||= createOverlay([svc.x0, svc.y0, svc.x0 + svc.W * svc.cell, svc.y0 + svc.H * svc.cell], svc.W, svc.H);
      ov.data.fill(0);
      const it = items[sel];
      if (it) for (const i of it.assets) { const a = d.assets[i], c = cellOf(svc, a.x, a.y); if (c < 0) continue; const col = groupOf(a.s) === 'saude' ? [255, 59, 59] : groupOf(a.s) === 'agua' ? [90, 170, 255] : [255, 176, 32]; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const o = (c + dj * svc.W + di) * 4; if (o < 0 || o >= ov.data.length) continue; ov.data[o] = col[0]; ov.data[o + 1] = col[1]; ov.data[o + 2] = col[2]; ov.data[o + 3] = 230; } }
      ov.upload(); ov.show(me, { k: 1, mode: 1 }); invalidate();
    });
  }

  function paintSide() {
    if (!panel) return;
    const now = Date.now() / 1000;
    if (!items.length) { panel.aside.innerHTML = `<p class="muted">${err ? esc(err) : at ? 'Nada a propagar agora: nenhuma zona às escuras na última passagem do VIIRS e nenhum corte da E-Redes em curso ou nas próximas 6 h. O motor corre de 5 em 5 min sobre o que os outros motores veem.' : 'a carregar o modelo da rede…'}</p>`; panel.foot.textContent = 'Modelo de infraestrutura sobre OSM + Censos 2021; apoios (geradores, baterias) com valores típicos, não planos dos operadores.'; return; }
    const it = items[Math.min(sel, items.length - 1)];
    panel.aside.innerHTML = `<div class="dp-list">${items.map((x, i) => `<button data-i="${i}" class="${i === sel ? 'sel' : ''}"><i style="background:${x.planned ? '#ffb020' : '#ff3b3b'}"></i><span><b>${esc(x.title)}</b><small>${esc(x.where)}</small></span><em>${x.people != null ? fmt(x.people) : x.rows.length}</em></button>`).join('')}</div>`
      + `<div class="dp-card"><b>${esc(it.title)}</b>${it.people != null ? `<p>≈ <b>${fmt(it.people)}</b> residentes na zona (Censos 2021).</p>` : ''}<ol class="cas-chain">${it.rows.map((r) => `<li class="${r.t < now ? 'past' : ''}"><time>${hm(r.t)}</time><span>${esc(r.what)}${r.names?.length ? `<small>${r.names.map(esc).join(' · ')}</small>` : ''}</span></li>`).join('') || '<li><span>Nenhum ativo crítico esgota o apoio dentro da janela.</span></li>'}</ol><p class="dp-why">${esc(it.note)}</p></div>`;
    panel.foot.textContent = 'Cascata: VIIRS (zonas às escuras) + E-Redes (cortes programados) → modelo de infraestrutura (OSM, Censos 2021). Relógios = apoio típico por tipo de ativo; estimativas, não planos dos operadores.';
    panel.aside.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { sel = +b.dataset.i; const x = items[sel]; Object.assign(panel.view, { cx: x.lon, cy: x.lat, k: 6 }); const [lx, ly] = geo.toLocal(x.lat, x.lon); marks?.flyTo?.(lx, ly, 3500, { orbit: true }); paintSide(); paintGround(); }));
  }
  function drawMap(ctx, proj, dpr) {
    const d = infra.data; if (!d) return;
    items.forEach((it, n) => {
      const [x, y] = proj(it.lat, it.lon); ctx.strokeStyle = it.planned ? '#ffb020' : '#ff3b3b'; ctx.lineWidth = (n === sel ? 2 : 1) * dpr; ctx.beginPath(); ctx.arc(x, y, (n === sel ? 16 : 10) * dpr, 0, 7); ctx.stroke();
      if (n !== sel) return;
      for (const i of it.assets) { const a = d.assets[i]; if (!CRIT[a.s]) continue; const [la, lo] = geo.toLatLon(a.x, a.y), [px, py] = proj(la, lo), g = groupOf(a.s); ctx.fillStyle = g === 'saude' ? '#ff3b3b' : g === 'agua' ? '#5aaaff' : '#ffb020'; ctx.fillRect(px - 2.5 * dpr, py - 2.5 * dpr, 5 * dpr, 5 * dpr); }
    });
  }

  setTimeout(() => { tick(); setInterval(tick, 5 * 60e3); }, 40000);
  const handle = registerLayer({
    id: 'cascata', label: 'Cascata (2.ª ordem)', group: 'intel',
    icon: '<path d="M4 4h6v4H4zM14 10h6v4h-6zM4 16h6v4H4z"/><path d="M10 6h2v6h2M10 18h2v-6"/>',
    status: () => (items.length ? `${items.length} cadeia${items.length > 1 ? 's' : ''} ativa${items.length > 1 ? 's' : ''}` : at ? 'sem cadeias ativas' : ''),
    about: 'Second-order cascade engine: takes live triggers (dark patches seen by VIIRS last night, E-Redes planned cuts now or within 6 h) and runs them through the infrastructure model (OSM grid and critical assets, Censos 2021 residents, typical backup hours) to give the timeline of what stops next: traffic lights, water pumps, mobile masts, reservoirs, hospital generators.',
    ask: [{ name: 'cascade_now', label: ['Cascatas em curso', 'Live cascades'], description: 'Live second-order chains: for each current power trigger (VIIRS dark patch, E-Redes cut now/soon) the residents affected, and the timeline of critical assets (hospitals, water, telecom, fuel) running out of backup, with clock times (Lisbon).', input_schema: { type: 'object', properties: {} },
      run: async () => { if (!at) await tick(); const d = infra.data; return { triggers: items.map((i) => ({ what: i.title, detail: i.where, residents: i.people != null ? Math.round(i.people) : null, planned: i.planned, timeline: i.rows.map((r) => ({ at: new Date(r.t * 1000).toISOString(), what: r.what, examples: r.names })), caveat: i.note, critical_assets: i.assets.filter((k) => CRIT[d.assets[k].s]).length })), source: 'CORVO cascade engine on the iLisboa infrastructure model (OSM, Censos 2021), VIIRS DNB, E-Redes open data; typical backup durations' }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: 'CORVO · CASCATA', title: 'O que falha a seguir', cls: 'cas', view: { cx: -9.16, cy: 38.74, span: 0.4 }, onClose: () => handle.setOn(false), draw: drawMap }); paintSide(); tick(); }
      else { panel?.close(); panel = null; ov?.hide(me); }
      invalidate();
    },
  });
  return { get items() { return items; }, tick };
}

// ─────────────────────────────── RESILIÊNCIA ───────────────────────────────
const PLAN_KEY = 'corvo.res.v1', ROADS_KEY = 'corvo.res.roads.v1';
const STRUCT = ['Ponte 25 de Abril', 'Ponte Vasco da Gama', 'Túnel do Marquês', 'Viaduto Duarte Pacheco'];

export function initResilience({ infra, invalidate = () => {}, marks }) {
  if (!infra) return null;
  let on = false, panel = null, R = null, busy = false, prog = '', sel = 0, seg = 'rank', ov = null;
  let roads; try { roads = JSON.parse(localStorage.getItem(ROADS_KEY) || '{}'); } catch { roads = {}; }
  const me = {};
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));

  async function sweep() {
    if (busy) return; busy = true; prog = 'a carregar o modelo…'; paintSide();
    try {
      const { d, M, svc } = await useModel(infra);
      const ids = []; d.subs.forEach((s, i) => { if (M.baseOn[i] && 'TDS'.includes(s.k)) ids.push(i); });
      const rows = [];
      const measure = (set) => {
        const P0 = powerCascade(M, svc, { subs: set }, 0), P4 = powerCascade(M, svc, { subs: set }, 4);
        const g = { saude: 0, agua: 0, tele: 0, socorro: 0, comb: 0 }, names = { saude: [], agua: [], tele: [] };
        for (const a of P0.assets) { const A = d.assets[a.i], k = groupOf(A.s); if (!k) continue; g[k]++; if (names[k] && A.name && names[k].length < 3) names[k].push(A.name); }
        const masts4 = P4.assets.filter((a) => d.assets[a.i].s === 'mast' && a.state === 'down').length;
        return { p0: P0.peopleT0, p4: P4.people, dark: P0.darkSubs.length, sig: P0.signals, g, names, masts4, strained: P4.strainedPeople };
      };
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n], m = measure(new Set([i]));
        if (m.p0 > 0 || m.dark > 1 || Object.values(m.g).some(Boolean)) rows.push({ i, name: d.subs[i].n || `Subestação ${i}`, k: d.subs[i].k, kv: d.subs[i].kv, op: d.subs[i].op, feeds: feeds(M, i), ...m });
        if (n % 8 === 7) { prog = `varrimento N-1: ${n + 1}/${ids.length} subestações`; paintSide(); await yieldUI(); }
      }
      const score = (r) => r.p4 + 0.25 * r.p0 + 30000 * r.g.saude + 8000 * r.g.agua + 1500 * r.g.tele + 4000 * r.g.socorro + 150 * r.sig;
      rows.forEach((r) => { r.score = score(r); });
      rows.sort((a, b) => b.score - a.score);
      // hidden pair dependencies among the top 14: together they darken much more than the sum of each alone
      const top = rows.slice(0, 14), pairs = [];
      for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++) {
        const m = measure(new Set([top[a].i, top[b].i])), extra = m.p0 - top[a].p0 - top[b].p0;
        if (extra > 2000) pairs.push({ a: top[a], b: top[b], p0: m.p0, p4: m.p4, extra, dark: m.dark, g: m.g });
        prog = `pares: ${a + 1}/${top.length}`; if (b === top.length - 1) { paintSide(); await yieldUI(); }
      }
      pairs.sort((x, y) => y.extra - x.extra);
      prog = '';
      R = { rows, pairs: pairs.slice(0, 8), n: ids.length, at: Date.now(), built: d.built };
      try { localStorage.setItem(PLAN_KEY, JSON.stringify({ at: R.at })); } catch { /* */ }
      report('resilience', rows.slice(0, 3).filter((r) => r.feeds <= 1 && r.p4 > 20000).map((r) => { const [lat, lon] = geo.toLatLon(d.subs[r.i].x, d.subs[r.i].y); return { id: `res:${r.i}`, sev: 0, kind: 'RESILIÊNCIA', title: `Ponto único de falha · ${r.name}`, where: `${fmt(r.p4)} residentes às escuras após 4 h · ${r.g.saude} saúde · ${r.g.agua} água · 1 alimentação`, lat, lon, t: Date.now() / 1000, layer: 'resiliencia' }; }));
    } catch (e) { prog = String(e.message || e); console.error(e); }
    busy = false; paintSide(); paintGround();
  }

  // the protection plan: from the numbers, per critical node; mitigations only
  function plan() {
    if (!R) return [];
    const out = [];
    for (const r of R.rows.slice(0, 8)) {
      const m = [];
      if (r.feeds <= 1) m.push('Segunda alimentação independente (outro corredor de 60 kV ou interligação de MT) — hoje tem uma só.');
      if (r.p4 > 0.6 * r.p0 && r.p0 > 5000) m.push(`Manobra de MT recupera pouco em 4 h (${fmt(r.p0)} → ${fmt(r.p4)}): reforçar interligações MT com as subestações vizinhas e pré-posicionar subestação/gerador móvel.`);
      if (r.g.saude) m.push(`${r.g.saude} unidade(s) de saúde na área${r.names.saude.length ? ` (${r.names.saude.join(', ')})` : ''}: confirmar autonomia dos geradores ≥ 72 h e contrato de reabastecimento de gasóleo com prioridade.`);
      if (r.g.agua) m.push(`${r.g.agua} instalação(ões) de água/saneamento sem apoio típico: geradores móveis ou ligação dupla nas elevatórias${r.names.agua.length ? ` (${r.names.agua.join(', ')})` : ''}.`);
      if (r.masts4) m.push(`${r.masts4} antenas móveis sem bateria após 4 h: autonomia de 8 h nas antenas que cobrem hospitais e quartéis.`);
      if (r.sig > 20) m.push(`${r.sig} semáforos apagam: plano de agentes nos cruzamentos principais e semáforos com UPS nos eixos de socorro.`);
      if (r.k === 'T') m.push('Nó da rede de transporte (REN): proteção física e vigilância do perímetro, peças de reserva para transformadores.');
      if (!m.length) m.push('Impacto contido pela rede (N-1 cumprido); manter em monitorização.');
      out.push({ r, m });
    }
    for (const p of R.pairs.slice(0, 3)) out.push({ pair: p, m: [`${p.a.name} + ${p.b.name}: juntas apagam mais ${fmt(p.extra)} residentes do que em separado — dependência oculta (alimentam-se uma à outra ou partilham corredor). Separar fisicamente os circuitos ou criar uma terceira via de alimentação.`] });
    return out;
  }
  const planText = () => `CORVO · Plano de proteção da rede elétrica (modelo, ${new Date(R.at).toLocaleDateString('pt-PT')})\nVarrimento N-1 de ${R.n} subestações sobre OSM (${R.built}) + Censos 2021; estimativas, não estudo do operador.\n\n` + plan().map((x, n) => `${n + 1}. ${x.r ? `${x.r.name} (${SUBKIND[x.r.k] || ''}) — ${fmt(x.r.p0)} residentes de imediato, ${fmt(x.r.p4)} após 4 h` : `Par ${x.pair.a.name} + ${x.pair.b.name}`}\n${x.m.map((s) => `   - ${s}`).join('\n')}`).join('\n\n')
    + (Object.keys(roads).length ? `\n\nEstruturas rodoviárias (simulador):\n${Object.entries(roads).map(([k, v]) => `- ${k}: ${v.veh} veíc/h desviados, desvio mediano ${v.med} min, ${fmt(v.fire5)} residentes com socorro ≥5 min mais lento`).join('\n')}` : '');

  async function runRoad(name) {
    const tool = infra.sim.askTools().find((t) => t.name === 'infra_cascade');
    prog = `a simular ${name}…`; paintSide();
    try { const r = await tool.run({ targets: [name], hours: 0 }); if (r.traffic) { roads[name] = { veh: r.traffic.vehicles_per_hour_diverted, med: r.traffic.median_detour_min, max: r.traffic.max_detour_min, fire1: r.emergency?.residents_fire_response_1min_slower || 0, fire5: r.emergency?.residents_5min_slower || 0, ae: r.emergency?.residents_AE_drive_1min_longer || 0, rail: r.rail_stopped }; try { localStorage.setItem(ROADS_KEY, JSON.stringify(roads)); } catch { /* */ } } prog = ''; }
    catch (e) { prog = String(e.message || e); }
    paintSide();
  }

  function paintGround() {
    if (!on || !R) { ov?.hide(me); return; }
    const r = R.rows[sel]; if (!r) return;
    model.then(({ M, svc }) => {
      ov ||= createOverlay([svc.x0, svc.y0, svc.x0 + svc.W * svc.cell, svc.y0 + svc.H * svc.cell], svc.W, svc.H);
      const P = powerCascade(M, svc, { subs: new Set([r.i]) }, 0), P4 = powerCascade(M, svc, { subs: new Set([r.i]) }, 4);
      ov.data.fill(0);
      for (let c = 0; c < P.dark.length; c++) if (P.dark[c]) { const o = c * 4, still = P4.dark[c]; ov.data[o] = 255; ov.data[o + 1] = still ? 40 : 176; ov.data[o + 2] = still ? 40 : 32; ov.data[o + 3] = still ? 190 : 120; }
      ov.upload(); ov.show(me, { k: 1, mode: 1 }); invalidate();
    });
  }

  function paintSide() {
    if (!panel) return;
    if (!R) { panel.aside.innerHTML = `<p class="muted">${esc(prog || 'a preparar o varrimento…')}</p>`; return; }
    const d = infra.data;
    const head = `<div class="gn-stats"><div><b>${R.n}</b><span>subestações testadas</span></div><div><b class="${R.rows.filter((r) => r.feeds <= 1).length ? 'amb' : ''}">${R.rows.filter((r) => r.feeds <= 1).length}</b><span>com 1 só alimentação</span></div><div><b>${R.pairs.length}</b><span>pares com dependência oculta</span></div></div>${prog ? `<p class="muted">${esc(prog)}</p>` : ''}`;
    let body = '';
    if (seg === 'rank') body = `<div class="dp-list">${R.rows.slice(0, 25).map((r, i) => `<button data-i="${i}" class="${i === sel ? 'sel' : ''}"><i style="background:${r.feeds <= 1 ? '#ff3b3b' : r.p4 > 10000 ? '#ffb020' : '#7FE7FF'}"></i><span><b>${esc(r.name)}</b><small>${fmt(r.p0)} → ${fmt(r.p4)} res. (0 h → 4 h) · ${r.g.saude} saúde · ${r.g.agua} água · ${r.g.tele} telecom · ${r.feeds} alim.</small></span><em>${i + 1}</em></button>`).join('')}</div><p class="dp-why">Cada linha: a subestação falha sozinha (N-1). Vermelho no chão = às escuras ainda após 4 h de manobras; âmbar = recuperado pela rede de MT.</p>`;
    else if (seg === 'pairs') body = R.pairs.length ? `<div class="dp-list">${R.pairs.map((p) => `<button><i style="background:#ffb020"></i><span><b>${esc(p.a.name)} + ${esc(p.b.name)}</b><small>juntas: ${fmt(p.p0)} residentes · separadas: ${fmt(p.a.p0)} + ${fmt(p.b.p0)}</small></span><em>+${fmt(p.extra)}</em></button>`).join('')}</div><p class="dp-why">Pares cujo efeito conjunto excede a soma: cada uma é a alternativa da outra (N-1 cumprido, N-2 não).</p>` : '<p class="muted">Nenhum par entre as 14 mais críticas esconde dependência significativa.</p>';
    else if (seg === 'roads') body = `<div class="dp-list">${STRUCT.map((s) => { const r = roads[s]; return `<button data-road="${esc(s)}"><i style="background:${r ? '#ffb020' : '#2a3a44'}"></i><span><b>${esc(s)}</b><small>${r ? `${fmt(r.veh)} veíc/h desviados · desvio ${r.med}–${r.max} min · ${fmt(r.fire5)} res. socorro ≥5 min mais lento${r.rail?.length ? ' · para: ' + r.rail.join(', ') : ''}` : 'tocar para simular o fecho (simulador de infraestrutura)'}</small></span><em>${r ? '✓' : '▶'}</em></button>`; }).join('')}</div>`;
    else body = `<div class="res-plan">${plan().map((x, n) => `<div class="dp-card"><b>${n + 1}. ${esc(x.r ? x.r.name : `${x.pair.a.name} + ${x.pair.b.name}`)}</b>${x.r ? `<small>${esc(SUBKIND[x.r.k] || '')}${x.r.kv?.length ? ' · ' + x.r.kv.join('/') + ' kV' : ''}</small>` : ''}<ul>${x.m.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`).join('')}</div><button class="res-copy">Copiar plano</button>`;
    panel.aside.innerHTML = head + body;
    panel.foot.textContent = `Varrimento N-1/N-2 no modelo da rede (OSM ${R.built}, ligações inferidas onde faltam; conectividade, não fluxo de carga) × Censos 2021 · apoios típicos · análise defensiva de consequências, sem métodos de ataque`;
    panel.aside.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { sel = +b.dataset.i; const s = d.subs[R.rows[sel].i], [la, lo] = geo.toLatLon(s.x, s.y); Object.assign(panel.view, { cx: lo, cy: la, k: 5 }); marks?.flyTo?.(s.x, s.y, 5000, { orbit: true }); paintSide(); paintGround(); }));
    panel.aside.querySelectorAll('[data-road]').forEach((b) => (b.onclick = () => runRoad(b.dataset.road)));
    panel.aside.querySelector('.res-copy')?.addEventListener('click', (e) => { navigator.clipboard?.writeText(planText()); e.target.textContent = 'Copiado'; });
  }
  function drawMap(ctx, proj, dpr) {
    if (!R) return; const d = infra.data;
    const mx = R.rows[0]?.score || 1;
    R.rows.slice(0, 40).forEach((r, n) => { const s = d.subs[r.i], [la, lo] = geo.toLatLon(s.x, s.y), [x, y] = proj(la, lo), rr = (3 + 12 * Math.sqrt(r.score / mx)) * dpr; ctx.fillStyle = r.feeds <= 1 ? 'rgba(255,59,59,.55)' : 'rgba(255,176,32,.45)'; ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill(); if (n === sel) { ctx.strokeStyle = '#eaf6fa'; ctx.lineWidth = 1.5 * dpr; ctx.stroke(); } });
    ctx.strokeStyle = 'rgba(255,176,32,.8)'; ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.lineWidth = dpr;
    for (const p of R.pairs) { const a = d.subs[p.a.i], b = d.subs[p.b.i], A = proj(...geo.toLatLon(a.x, a.y)), B = proj(...geo.toLatLon(b.x, b.y)); ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...B); ctx.stroke(); }
    ctx.setLineDash([]);
  }

  const handle = registerLayer({
    id: 'resiliencia', label: 'Resiliência (célula vermelha)', group: 'intel',
    icon: '<path d="M12 3 4 6v6c0 4.4 3.4 8.3 8 9 4.6-.7 8-4.6 8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    status: () => (R ? `${R.rows.filter((r) => r.feeds <= 1).length} pontos únicos · ${R.pairs.length} pares` : busy ? prog : ''),
    about: 'Red-cell resilience analysis, defensive: N-1 sweep of every live substation through the infrastructure model (residents dark at once and after 4 h of feeder switching, hospitals/water/telecom/emergency/fuel on backup, traffic lights), hidden N-2 pair dependencies, road-structure closures via the cascade simulator, and a prioritised protection plan (second feeds, MV interconnection, mobile substations, generator autonomy, mast batteries). Consequences and mitigations only.',
    ask: [{ name: 'resilience_ranking', label: ['Pontos críticos da rede', 'Grid critical points'], description: 'Ranking of the substations whose single failure would hurt most (residents without power at 0 h and 4 h, critical assets affected, number of independent feeds), hidden pair dependencies, and the recommended protection plan. Defensive consequence analysis on open data.', input_schema: { type: 'object', properties: { top: { type: 'integer' } } },
      run: async ({ top = 10 } = {}) => { if (!R) await sweep(); if (!R) return { error: prog }; return { tested: R.n, ranking: R.rows.slice(0, top).map((r) => ({ substation: r.name, kind: SUBKIND[r.k], kv: r.kv, feeds: r.feeds, residents_dark_0h: Math.round(r.p0), residents_dark_4h: Math.round(r.p4), health: r.g.saude, water: r.g.agua, telecom: r.g.tele, emergency: r.g.socorro, traffic_lights: r.sig })), hidden_pairs: R.pairs.map((p) => ({ a: p.a.name, b: p.b.name, residents_together: Math.round(p.p0), extra_vs_apart: Math.round(p.extra) })), roads: roads, plan: plan().map((x) => ({ node: x.r ? x.r.name : `${x.pair.a.name} + ${x.pair.b.name}`, actions: x.m })), source: 'CORVO resilience sweep on the iLisboa infrastructure model (OSM grid, inferred links where missing, Censos 2021); connectivity not load flow; typical backups' }; } }],
    set(v) {
      on = v;
      if (v) { panel = theatre({ tag: 'CORVO · CÉLULA VERMELHA', title: 'Onde a cidade é frágil, e como a proteger', cls: 'res', segs: [['rank', 'N-1'], ['pairs', 'Pares'], ['roads', 'Pontes/túneis'], ['plan', 'Plano']], seg, onSeg: (s) => { seg = s; paintSide(); }, view: { cx: -9.16, cy: 38.75, span: 0.45 }, onClose: () => handle.setOn(false), draw: drawMap }); paintSide(); if (!R) sweep(); else paintGround(); }
      else { panel?.close(); panel = null; ov?.hide(me); }
      invalidate();
    },
  });
  return { get result() { return R; }, sweep };
}
