// Where this GPU puts its 4 MSAA samples inside a pixel (WebGL can't query it). Measured once on a 1×1 antialiased canvas:
// half-planes swept until the resolved coverage steps, then each sample's x paired with its y. Returns offsets from the pixel
// centre in pixels, GL window space (y up), or null when the canvas isn't 4× MSAA. Cached per GPU in localStorage.
export function measureSamplePositions() {
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const gl = c.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!gl || gl.getParameter(gl.SAMPLES) !== 4) return null;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const key = 'corvo.samplepos2.' + (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  try { const v = JSON.parse(localStorage.getItem(key)); if (Array.isArray(v) && v.length === 4) return v; } catch (e) { /* measure */ }
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; out vec4 o; void main() { o = vec4(1.); }'));
  gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const px = new Uint8Array(4);
  const count = (tx, ty) => {   // samples with x < tx and y < ty (window coords inside the pixel, 0..1)
    const X = -1 + 2 * tx, Y = -1 + 2 * ty;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, X, -1, X, Y, -1, -1, X, Y, -1, Y]), gl.STREAM_DRAW);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return Math.round(px[0] / 255 * 4);
  };
  const edge = (f, k) => { let lo = 0, hi = 1.0001; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (f(m) >= k) hi = m; else lo = m; } return (lo + hi) / 2; };
  const xs = [1, 2, 3, 4].map((k) => edge((t) => count(t, 1.0001), k));
  const ys = [1, 2, 3, 4].map((k) => edge((t) => count(1.0001, t), k));
  // pair: the sample in x-band k (between xs[k-1] and xs[k]) is the one whose y edge raises that band's count
  const mid = (k) => (k < 3 ? (xs[k] + xs[k + 1]) / 2 : 1.0001), used = new Set(), out = [];
  for (let k = 0; k < 4; k++) {
    let found = -1;
    for (let j = 0; j < 4 && found < 0; j++) {
      if (used.has(j)) continue;
      const ty = ys[j] + 1e-4, lo = k ? count((xs[k - 1] + xs[k]) / 2, ty) : 0;
      if (count(mid(k), ty) - lo > count(mid(k), ys[j] - 1e-4) - (k ? count((xs[k - 1] + xs[k]) / 2, ys[j] - 1e-4) : 0)) found = j;
    }
    if (found < 0) return null;
    // the step lands up to half a sub-pixel step past the sample (edges snap to the rasteriser's grid, as coarse as 1/16 px on
    // SwiftShader); sample patterns sit on the 1/16 px grid, so floor to it
    const g = (v) => Math.floor(v * 16 + 1e-3) / 16 - 0.5;
    used.add(found); out.push([g(xs[k]), g(ys[found])]);
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  try { localStorage.setItem(key, JSON.stringify(out)); } catch (e) { /* private mode */ }
  return out;
}
