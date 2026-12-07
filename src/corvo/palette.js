// Command palette (⌘K / Ctrl+K, or the search field in the top bar): one box for everything.
// Results, in order: stages, alerts, places (→ dossier of that place), layers, tools, modes, coordinates typed in
// ("38.71 -9.14" or MGRS is not parsed: decimal only), and "ask the analyst" for anything that reads like a question.
import { listLayers, listActions, setLayer, geo } from '../layers/registry.js';
import { logo } from './raven.js';
import { kindCode } from './alerts.js';
import { esc, fold } from './geo.js';

export function createPalette(ctx) {
  let pal = null, places = null;
  const loadPlaces = () => (places ??= fetch('/landmarks.json').then((r) => r.json()).then((j) => j.items.map((it) => ({ name: it[1], x: it[6], y: it[7], kind: it[5] }))).catch(() => []));
  const STG = [['watch', '01', 'Vigiar'], ['alerts', '02', 'Alertas'], ['dossier', '03', 'Dossiê'], ['analysis', '04', 'Análise'], ['brief', '05', 'Briefing']];
  function open() {
    if (pal) { pal.querySelector('input').focus(); return; }
    loadPlaces();
    pal = document.createElement('div'); pal.className = 'cx-pal';
    pal.innerHTML = `<div class="box" role="dialog" aria-label="Comandos"><div class="in">${logo('cx-pal-mark')}<input type="text" placeholder="Local, alerta, camada, ferramenta, coordenadas… ou uma pergunta" autocomplete="off" spellcheck="false" enterkeyhint="go"/><kbd>ESC</kbd></div><div class="res"></div>
      <footer><span><kbd>↑</kbd><kbd>↓</kbd> escolher</span><span><kbd>↵</kbd> executar</span><span><kbd>1</kbd>–<kbd>5</kbd> etapas</span><span><kbd>V</kbd> vista</span></footer></div>`;
    document.body.appendChild(pal);
    const inp = pal.querySelector('input'), res = pal.querySelector('.res');
    let items = [], sel = 0, seq = 0;
    const close = () => { pal?.remove(); pal = null; };
    async function search() {
      const my = ++seq, raw = inp.value.trim(), q = fold(raw), m = (s) => !q || fold(s).includes(q);
      const S = q ? STG.filter(([, , l]) => m(l)).map(([id, n, l]) => ({ g: 'ETAPAS', k: n, t: l, run: () => ctx.open(id) })) : [];
      const A = ctx.alerts.list.filter((a) => !a.ack && (q ? m(a.title) || m(a.kind) || m(a.where) : a.sev >= 1)).slice(0, 5).map((a) => ({ g: 'ALERTAS', k: kindCode(a.kind), s: a.sev, t: a.title, d: a.where, run: () => ctx.dossier.openAlert(a) }));
      const co = /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/.exec(raw);
      const C = co ? [{ g: 'COORDENADAS', k: 'DOSSIÊ', t: `${co[1]}, ${co[2]}`, run: () => ctx.dossier.openPlace(+co[1].replace(',', '.'), +co[2].replace(',', '.'), { fly: true }) }] : [];
      const P = q.length >= 2 ? [...new Map((await loadPlaces()).filter((p) => m(p.name)).map((p) => [p.name, p])).values()].slice(0, 6).map((p) => ({ g: 'LOCAIS', k: 'DOSSIÊ', t: p.name, run: () => { const [lat, lon] = geo.toLatLon(p.x, p.y); ctx.dossier.openPlace(lat, lon, { name: p.name, fly: true }); } })) : [];
      const all = listLayers();
      const L = all.filter((l) => l.group !== 'analise' && (m(l.label) || m(l.about || ''))).slice(0, q ? 8 : 5).map((l) => ({ g: 'CAMADAS', k: l.on ? 'LIGADA' : 'CAMADA', t: l.label, d: l.on ? 'desligar' : '', on: l.on, run: () => setLayer(l.id, !l.on) }));
      const T = all.filter((l) => l.group === 'analise' && (m(l.label) || m(l.about || ''))).slice(0, q ? 6 : 3).map((l) => ({ g: 'FERRAMENTAS', k: l.on ? 'ATIVA' : 'FERRAMENTA', t: l.label, on: l.on, run: () => setLayer(l.id, !l.on) }));
      const M = listActions().filter((a) => m(a.label)).map((a) => ({ g: 'MODOS', k: a.active ? 'ATIVO' : 'MODO', t: a.label, d: a.key ? `tecla ${a.key}` : '', on: a.active, run: () => a.run() }));
      const Q = raw.length >= 3 && ctx.alf ? [{ g: 'ANALISTA', k: 'PERGUNTAR', t: `“${raw}”`, run: () => ctx.alf.ask(raw) }] : [];
      if (pal == null || my !== seq) return;
      items = [...S, ...A, ...C, ...P, ...L, ...T, ...M, ...Q]; sel = Math.min(sel, Math.max(0, items.length - 1));
      let g = '';
      res.innerHTML = items.length ? items.map((it, i) => (it.g !== g ? `<h6>${(g = it.g)}</h6>` : '') + `<button type="button" class="${i === sel ? 'sel' : ''}${it.on ? ' on' : ''}${it.s != null ? ' s' + it.s : ''}" data-i="${i}"><span class="k">${it.k}</span><span class="t">${esc(it.t)}</span>${it.d ? `<small>${esc(it.d)}</small>` : ''}</button>`).join('') : '<p class="cx-muted">Nada encontrado.</p>';
      res.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
    }
    inp.addEventListener('input', () => { sel = 0; search(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); search(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); search(); e.preventDefault(); }
      else if (e.key === 'Enter' && items[sel]) { const it = items[sel]; close(); it.run(); }
    });
    res.addEventListener('click', (e) => { const b = e.target.closest('button'); const it = b && items[+b.dataset.i]; if (it) { close(); it.run(); } });
    pal.addEventListener('pointerdown', (e) => { if (e.target === pal) close(); });
    search(); inp.focus();
  }
  return { open, get isOpen() { return !!pal; } };
}
