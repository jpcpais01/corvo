// Move and resize: every tool popup and entity card can be dragged by its header (or any plain part of a card) and resized
// from any edge or corner. The geometry is kept per kind of popup (localStorage corvo.geo) and comes back next time.
// It is applied as CSS variables (--gx/--gy/--gw/--gh on [data-cx-geo], rules at the end of tools.css), so a panel that
// rewrites its innerHTML keeps it, and a minimised panel (.cx-min) still docks in the bar stack. Double-click a header to
// put the panel back where it was born. Phones keep their bottom sheets: nothing here runs below 641 px.
const WIN = ['.smt-panel', '.inf-sim', '.seis-stack', '.measure', '.dp-replay', '.live-card', '.lm-card', '.map-card', '.st-card', '.ev-card',
  '.cam-card', '.inf-card', '.sight-card', '.an-card', '.pat-card', '.seis-card', '.reach-card'].join(',');
const HANDLE = 'header, .hd, .ms-title';                          // panels that have a title bar move only by it
const HEADED = '.smt-panel, .inf-sim, .seis-stack';
const NODRAG = 'button, input, select, textarea, a, label, canvas, summary, [contenteditable], [role="slider"], .smt-seg, .sugg, ul, ol, dl, img, video';
const EDGE = 6, MIN_W = 240, MIN_H = 110, KEY = 'corvo.geo';
const CUR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };

export function initDrag() {
  const wide = matchMedia('(min-width: 641px)');
  let store = {}; try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { store = {}; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode */ } };
  // a stable name for a kind of popup: its classes without the state ones (a theatre's own class tells them apart)
  const keyOf = (el) => [...el.classList].filter((c) => !/^(cx-|on$|open$|folded$|dp$)/.test(c)).sort().join('.') || 'x';
  const FIXED_H = '.smt-panel, .inf-sim';   // panels whose height the layout sets: a moved one keeps its height
  const topMin = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cx-top')) || 52;
  function clamp(g) {
    const vw = innerWidth, vh = innerHeight, t = topMin();
    g.w = g.w == null ? null : Math.max(MIN_W, Math.min(g.w, vw - 8));
    g.h = g.h == null ? null : Math.max(MIN_H, Math.min(g.h, vh - t - 8));
    const w = g.w ?? 300;
    g.x = Math.max(0, Math.min(g.x, vw - Math.min(w, vw)));
    g.y = Math.max(t, Math.min(g.y, vh - 44));
    return g;
  }
  function apply(el, g) {
    if (!g) { el.removeAttribute('data-cx-geo'); for (const p of ['--gx', '--gy', '--gw', '--gh']) el.style.removeProperty(p); return; }
    clamp(g);
    el.setAttribute('data-cx-geo', '');
    el.style.setProperty('--gx', `${Math.round(g.x)}px`); el.style.setProperty('--gy', `${Math.round(g.y)}px`);
    el.style.setProperty('--gw', g.w == null ? 'auto' : `${Math.round(g.w)}px`); el.style.setProperty('--gh', g.h == null ? 'auto' : `${Math.round(g.h)}px`);
    el.toggleAttribute('data-cx-h', g.h != null);
  }
  // put a kind's saved geometry on any popup of that kind as it appears
  const done = new WeakMap();
  let raf = 0;
  const scan = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!wide.matches) return; for (const el of document.querySelectorAll(WIN)) { const k = keyOf(el); if (done.get(el) !== k) { done.set(el, k); apply(el, store[k] ? { ...store[k] } : null); } } }); };
  // new popups, and cards whose kind changes (a ship card that starts following)
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  scan();
  wide.addEventListener('change', () => { for (const el of document.querySelectorAll(WIN)) { done.delete(el); if (!wide.matches) apply(el, null); } scan(); });
  addEventListener('resize', () => { for (const el of document.querySelectorAll('[data-cx-geo]')) { const r = el.getBoundingClientRect(); apply(el, { x: r.left, y: r.top, w: r.width, h: el.hasAttribute('data-cx-h') ? r.height : null }); } });

  // which edge of a popup is under the pointer ('' = none)
  function edgeAt(el, e) {
    if (el.classList.contains('cx-min')) return '';
    const r = el.getBoundingClientRect(), x = e.clientX, y = e.clientY;
    const n = y - r.top < EDGE, s = r.bottom - y < EDGE, w = x - r.left < EDGE, ea = r.right - x < EDGE;
    return (n ? 'n' : s ? 's' : '') + (w ? 'w' : ea ? 'e' : '');
  }
  function moveHandle(el, t) {
    if (el.classList.contains('cx-min') || t.closest(NODRAG)) return false;
    const h = t.closest(HANDLE);
    if (h && el.contains(h)) return true;
    return !el.matches(HEADED) && !el.querySelector(':scope > header');   // cards and bars: any plain part of them
  }
  let hoverEl = null;
  document.addEventListener('pointermove', (e) => {
    if (drag || !wide.matches || e.pointerType === 'touch') return;
    const el = e.target.closest?.(WIN);
    if (hoverEl && hoverEl !== el) { hoverEl.style.removeProperty('cursor'); hoverEl = null; }
    if (!el) return;
    const ed = edgeAt(el, e);
    if (ed) { el.style.setProperty('cursor', CUR[ed], 'important'); hoverEl = el; } else if (hoverEl === el) { el.style.removeProperty('cursor'); hoverEl = null; }
  }, { passive: true });

  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    if (!wide.matches || e.button !== 0) return;
    const el = e.target.closest?.(WIN); if (!el) return;
    const ed = edgeAt(el, e);
    if (!ed && !moveHandle(el, e.target)) return;
    const r = el.getBoundingClientRect();
    drag = { el, ed, x0: e.clientX, y0: e.clientY, r, moved: false, id: e.pointerId, hadH: el.hasAttribute('data-cx-h') || el.matches(FIXED_H) };
    if (ed) e.preventDefault();   // resizing never selects text; a move waits for the pointer to travel first
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true; document.documentElement.classList.add('cx-dragging');
      try { drag.el.setPointerCapture(e.pointerId); } catch { /* gone */ }
      window.getSelection?.()?.removeAllRanges();
    }
    const { r, ed } = drag, g = { x: r.left, y: r.top, w: r.width, h: drag.hadH || /[ns]/.test(ed) ? r.height : null };
    if (!ed) { g.x += dx; g.y += dy; }
    if (ed.includes('e')) g.w = r.width + dx;
    if (ed.includes('s')) g.h = r.height + dy;
    if (ed.includes('w')) { g.w = Math.max(MIN_W, r.width - dx); g.x = r.right - g.w; }
    if (ed.includes('n')) { g.h = Math.max(MIN_H, r.height - dy); g.y = r.bottom - g.h; }
    apply(drag.el, g);
    e.preventDefault();
  }, true);
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { el, moved } = drag; drag = null;
    document.documentElement.classList.remove('cx-dragging');
    if (!moved) return;
    const r = el.getBoundingClientRect();
    store[keyOf(el)] = { x: r.left, y: r.top, w: r.width, h: el.hasAttribute('data-cx-h') ? r.height : null }; save();
    // the drag's own click must not press the bar (a minimised bar opens on click) or a card's row
    const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0);
  };
  document.addEventListener('pointerup', end, true); document.addEventListener('pointercancel', end, true);
  // double-click a title bar: back to where it was born
  document.addEventListener('dblclick', (e) => {
    const el = e.target.closest?.(WIN); if (!el || !el.hasAttribute('data-cx-geo') || e.target.closest(NODRAG)) return;
    if (!e.target.closest(HANDLE) && el.matches(HEADED)) return;
    delete store[keyOf(el)]; save(); apply(el, null);
  });
  return { reset: () => { store = {}; save(); for (const el of document.querySelectorAll('[data-cx-geo]')) apply(el, null); } };
}
