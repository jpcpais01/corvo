// A CORVO theatre panel (the .smt-panel look of the GNSS map): header with tag + title + segment buttons, a canvas
// with pan/zoom in lat/lon, a side column, a footer. Engines draw into it through draw(ctx, proj, dpr, now).
import '../intel.css';
import './deep.css';
import { $t } from '../../i18n/index.js';
const D2R = Math.PI / 180;

export function theatre({ tag, title, cls = '', segs = null, seg = null, onSeg, view, side = '', onClose, draw, onPick }) {
  const el = document.createElement('div'); el.className = `smt-panel dp ${cls}`;
  el.innerHTML = $t`<header><span class="smt-tag">${tag}</span><b>${title}</b>${segs ? `<div class="smt-seg">${segs.map(([k, l]) => `<button data-w="${k}" class="${k === seg ? 'on' : ''}">${l}</button>`).join('')}</div>` : '<span style="margin-left:auto"></span>'}<button class="smt-x" aria-label="Close">✕</button></header>
    <div class="gn-body"><canvas></canvas><aside>${side}</aside></div><footer></footer>`;
  document.body.appendChild(el);
  const cv = el.querySelector('canvas'), ctx = cv.getContext('2d'), aside = el.querySelector('aside'), foot = el.querySelector('footer');
  const v = { cx: -9.14, cy: 38.72, k: 1, span: 30, ...view };   // span: degrees of latitude visible at k = 1
  let raf = 0, land = null, dead = false;
  const scale = () => (cv.height / v.span) * v.k;
  const proj = (lat, lon) => { const s = scale(), c = Math.cos(v.cy * D2R); return [cv.width / 2 + (lon - v.cx) * c * s, cv.height / 2 - (lat - v.cy) * s]; };
  const unproj = (x, y) => { const s = scale(), c = Math.cos(v.cy * D2R); return [v.cy - (y - cv.height / 2) / s, v.cx + (x - cv.width / 2) / (c * s)]; };
  fetch('/intel-land.json').then((r) => r.json()).then((j) => { land = j; }).catch(() => {});
  function frame(now) {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    const dpr = Math.min(2, devicePixelRatio), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#05070A'; ctx.fillRect(0, 0, W, H);
    const [la0, lo0] = unproj(0, H), [la1, lo1] = unproj(W, 0), st = v.span / v.k > 8 ? 5 : v.span / v.k > 2 ? 1 : 0.25;
    ctx.strokeStyle = 'rgba(127,231,255,.06)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let la = Math.ceil(la0 / st) * st; la < la1; la += st) { const [, y] = proj(la, 0); ctx.moveTo(0, y); ctx.lineTo(W, y); }
    for (let lo = Math.ceil(lo0 / st) * st; lo < lo1; lo += st) { const [x] = proj(0, lo); ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    ctx.stroke();
    if (land) {
      ctx.fillStyle = '#0c1117'; ctx.strokeStyle = 'rgba(127,231,255,.22)'; ctx.lineWidth = 0.6 * dpr; ctx.beginPath();
      for (const r of land) { for (let i = 0; i < r.length; i += 2) { const [x, y] = proj(r[i + 1], r[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); }
      ctx.fill(); ctx.stroke();
    }
    try { draw(ctx, proj, dpr, now, { W, H, k: v.k, unproj }); } catch (e) { console.error(e); }
  }
  const pts = new Map(); let pinch0 = 0, k0 = 1, moved = 0;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); k0 = v.k; } });
  cv.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    const dpr = cv.width / cv.clientWidth; moved += Math.abs(e.clientX - p[0]) + Math.abs(e.clientY - p[1]);
    if (pts.size === 1) { const [a0, o0] = unproj(p[0] * dpr, p[1] * dpr), [a1, o1] = unproj(e.clientX * dpr, e.clientY * dpr); v.cx -= o1 - o0; v.cy -= a1 - a0; }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; v.k = Math.min(200, Math.max(0.3, (k0 * Math.hypot(a[0] - b[0], a[1] - b[1])) / pinch0)); }
  });
  const up = (e) => pts.delete(e.pointerId); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); v.k = Math.min(200, Math.max(0.3, v.k * Math.exp(-e.deltaY * 0.0015))); }, { passive: false });
  cv.addEventListener('click', (e) => { if (moved > 6 || !onPick) return; const r = cv.getBoundingClientRect(), dpr = cv.width / r.width; onPick(...unproj((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr), proj, dpr); });
  el.querySelector('.smt-x').onclick = () => onClose?.();
  el.querySelectorAll('.smt-seg button').forEach((b) => (b.onclick = () => { el.querySelectorAll('.smt-seg button').forEach((x) => x.classList.toggle('on', x === b)); onSeg?.(b.dataset.w); }));
  raf = requestAnimationFrame(frame);
  return { el, aside, foot, view: v, proj, close() { dead = true; cancelAnimationFrame(raf); el.remove(); } };
}
