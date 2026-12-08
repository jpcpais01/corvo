// Paints HTML onto a 2D canvas: what photo mode uses to put the map overlays (HUD) or the whole console (full UI) into a
// picture at the picture's own resolution. Text is drawn with the page's own loaded fonts (canvas fillText), so it is sharp
// at 4K, unlike a scaled screenshot. It covers what the CORVO interface is made of: flat boxes (background, per-side
// borders, a ring shadow), text (wrapped text word by word), inline SVG icons, images, canvases, form fields, clipping and
// opacity. ::before / ::after boxes are stood in for by real spans while painting (same computed style, so the layout does
// not move), then taken out again. Not covered (none in the UI): gradients, rotations, blur.

const XHTML = 'http://www.w3.org/1999/xhtml', SVGNS = 'http://www.w3.org/2000/svg';
const alpha = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return 0; const p = m[1].split(/[ ,/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; };
const zOf = (el) => { const z = parseInt(getComputedStyle(el).zIndex, 10); return Number.isFinite(z) ? z : 0; };

// ─── pseudo-elements → real spans, for the time of the paint ───
let sheet = null;
function materialize(roots) {
  if (!sheet) { sheet = document.createElement('style'); sheet.textContent = '.ds-np::before, .ds-np::after { content: none !important; }'; }
  document.head.appendChild(sheet);
  const made = [];
  for (const root of roots) for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.namespaceURI !== XHTML || el.matches('input, textarea, select, img, video, canvas, br, hr')) continue;
    const pair = ['::before', '::after'].map((p) => { const cs = getComputedStyle(el, p); return cs.content && cs.content !== 'none' && cs.content !== 'normal' && cs.display !== 'none' ? cs : null; });
    if (!pair[0] && !pair[1]) continue;
    const spans = pair.map((cs) => {
      if (!cs) return null;
      const s = document.createElement('span'); s.className = 'ds-pseudo';
      for (const p of cs) s.style.setProperty(p, cs.getPropertyValue(p));
      s.style.animation = 'none'; s.style.transition = 'none';
      const c = cs.content, str = /^"(.*)"$/s.exec(c), at = /^attr\(([^)]+)\)$/.exec(c);
      s.textContent = str ? str[1].replace(/\\"/g, '"') : at ? el.getAttribute(at[1].trim()) || '' : '';
      return s;
    });
    el.classList.add('ds-np');
    if (spans[0]) el.insertBefore(spans[0], el.firstChild);
    if (spans[1]) el.appendChild(spans[1]);
    made.push([el, spans]);
  }
  return () => { for (const [el, sp] of made) { for (const s of sp) s?.remove(); el.classList.remove('ds-np'); } sheet.remove(); };
}

// ─── the painter ───
async function svgImage(svg, r) {   // (styled by CSS classes: each shape's computed paint goes inline, then it is drawn as an image)
  const c = svg.cloneNode(true), src = [svg, ...svg.querySelectorAll('*')], dst = [c, ...c.querySelectorAll('*')];
  src.forEach((e, i) => { const cs = getComputedStyle(e); dst[i].setAttribute('style', ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'transform', 'transform-origin', 'transform-box'].map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';') + `;color:${cs.color}`); });
  c.setAttribute('xmlns', SVGNS); c.setAttribute('width', r.width); c.setAttribute('height', r.height);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: 'image/svg+xml' }));
  try { const img = new Image(); img.src = url; await img.decode(); return img; } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

function box(ctx, cs, r) {
  if (alpha(cs.backgroundColor) > 0) { ctx.fillStyle = cs.backgroundColor; ctx.fillRect(r.left, r.top, r.width, r.height); }
  // hairline tick rows: repeating-linear-gradient(90deg, C 0 Npx, transparent Npx P) — the only gradient the console uses
  const g = /repeating-linear-gradient\(90deg,\s*(rgba?\([^)]+\))\s+0px,\s*rgba?\([^)]+\)\s+([\d.]+)px,\s*rgba\(0, 0, 0, 0\)\s+[\d.]+px,\s*rgba\(0, 0, 0, 0\)\s+([\d.]+)(%|px)\)/.exec(cs.backgroundImage);
  if (g) {
    const w = +g[2], P = g[4] === '%' ? (+g[3] / 100) * r.width : +g[3];
    if (P > 1) { ctx.fillStyle = g[1]; for (let x = r.left; x < r.right - 0.01; x += P) ctx.fillRect(x, r.top, w, r.height); }
  }
  for (const [side, x, y, w, h] of [['Top', 0, 0, 1, 0], ['Bottom', 0, 1, 1, 0], ['Left', 0, 0, 0, 1], ['Right', 1, 0, 0, 1]]) {
    const bw = parseFloat(cs[`border${side}Width`]) || 0, col = cs[`border${side}Color`];
    if (!bw || cs[`border${side}Style`] === 'none' || alpha(col) <= 0) continue;
    ctx.fillStyle = col;
    ctx.fillRect(r.left + x * (r.width - bw), r.top + y * (r.height - bw), w ? r.width : bw, h ? r.height : bw);
  }
  const ring = /(rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+([\d.]+)px/.exec(cs.boxShadow);
  if (ring) { const w = +ring[2]; ctx.strokeStyle = ring[1]; ctx.lineWidth = w; ctx.strokeRect(r.left - w / 2, r.top - w / 2, r.width + w, r.height + w); }
}

function font(ctx, cs, k) {
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = cs.color;
  if (cs.textShadow && cs.textShadow !== 'none') { ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 3 * k; }
  else { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; }
}
const tx = (t, cs) => (cs.textTransform === 'uppercase' ? t.toUpperCase() : cs.textTransform === 'lowercase' ? t.toLowerCase() : t);

function text(ctx, n, cs, k, box) {
  const raw = n.data; if (!raw.trim()) return;
  const rg = document.createRange(); rg.selectNodeContents(n);
  const rects = rg.getClientRects(); if (!rects.length) return;
  font(ctx, cs, k);
  const one = [...rects].every((q) => Math.abs(q.top - rects[0].top) < 1);   // (one line: an ellipsis splits it in two rects)
  if (one) {
    const r = rg.getBoundingClientRect(); if (!r.width) return;
    let t = tx(raw.replace(/\s+/g, ' ').trim(), cs);
    if (cs.textOverflow === 'ellipsis') {   // cut where the browser cuts, with its "…"
      const room = box.right - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0) - r.left;
      if (ctx.measureText(t).width > room + 0.5) { while (t.length > 1 && ctx.measureText(t + '…').width > room) t = t.slice(0, -1); t = t.trimEnd() + '…'; }
    }
    ctx.fillText(t, r.left, r.top + r.height / 2); return;
  }
  const re = /\S+/g; let m;   // wrapped: word by word, each where the browser put it
  while ((m = re.exec(raw))) {
    rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
    const r = rg.getBoundingClientRect(); if (r.width) ctx.fillText(tx(m[0], cs), r.left, r.top + r.height / 2);
  }
}

async function paint(ctx, el, op, k) {
  const cs = getComputedStyle(el);
  if (el.hidden || cs.display === 'none') return;
  op *= +cs.opacity; if (op < 0.01) return;
  const r = el.getBoundingClientRect(), shown = cs.visibility !== 'hidden';
  ctx.save(); ctx.globalAlpha = op;
  try {
    if (shown && (r.width || r.height)) box(ctx, cs, r);
    if (el.namespaceURI === SVGNS) { if (shown && r.width && r.height) { const img = await svgImage(el, r); if (img) ctx.drawImage(img, r.left, r.top, r.width, r.height); } return; }
    if (el.matches('img, canvas, video')) {
      if (shown && r.width && r.height) try { ctx.drawImage(el, r.left, r.top, r.width, r.height); } catch {}
      return;
    }
    if (el.matches('input, textarea')) {
      if (!shown || ['checkbox', 'radio', 'hidden'].includes(el.type)) return;
      if (el.type === 'range') {   // (the console's slider: a 2 px track and a slab thumb, in its own colours)
        const v = (+el.value - +(el.min || 0)) / Math.max(1e-9, +(el.max || 100) - +(el.min || 0)), cy = r.top + r.height / 2, tw = 5, th = Math.min(22, r.height);
        ctx.fillStyle = cs.getPropertyValue('--trk').trim() || 'rgba(244, 244, 235, 0.3)'; ctx.fillRect(r.left, cy - 1, r.width, 2);
        ctx.fillStyle = cs.getPropertyValue('--hi').trim() || '#F4F4EB'; ctx.fillRect(r.left + v * (r.width - tw), cy - th / 2, tw, th);
        return;
      }
      const ph = !el.value, pcs = ph ? getComputedStyle(el, '::placeholder') : cs;
      font(ctx, pcs, k); ctx.fillStyle = pcs.color;
      ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip();
      ctx.fillText(tx(ph ? el.placeholder : el.value, cs), r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0), r.top + r.height / 2);
      return;
    }
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip(); }
    for (const n of el.childNodes) {
      if (n.nodeType === 1) await paint(ctx, n, op, k);
      else if (n.nodeType === 3 && shown) { ctx.globalAlpha = op; text(ctx, n, cs, k, r); }
    }
  } finally { ctx.restore(); }
}

// roots: elements to paint (each with its subtree), painted in stacking order (z-index, then page order).
// The canvas is W×H for the viewport (innerWidth × innerHeight).
export async function paintDom(out, roots) {
  const ctx = out.getContext('2d'), k = out.height / Math.max(1, innerHeight);
  const list = roots.map((el, i) => ({ el, i, z: zOf(el) })).sort((a, b) => a.z - b.z || a.i - b.i).map((x) => x.el);
  const undo = materialize(list);
  ctx.save(); ctx.scale(out.width / Math.max(1, innerWidth), k);
  try { for (const el of list) await paint(ctx, el, 1, k); }
  catch (e) { console.warn('domshot', e); }
  finally { ctx.restore(); undo(); }
}
