// CORVO's two looks of the city. TÁTICA (default): the city drops to dark steel so the intel on top of it is what you see;
// REAL: the photographic grade of iLisboa. Same geometry and textures either way (no detail is lost, only the grade changes).
// How: the grade lives in the tone-mapping function every material already runs (src/sky.js, CustomToneMapping). The look
// rides on the sign of renderer.toneMappingExposure (negative = tactical), so switching is one uniform: no shader
// recompile, no extra pass, no cost on weak GPUs. Strongly coloured pixels (layer overlays, lamps, alerts) keep their
// colour; only the low-chroma city underneath goes to steel. Photos (src/ui/photo.js) are always taken in the real look.
//   ?vista=real|tatica pins it for one load; the choice is remembered otherwise. Key: V. window.__vista for tests.
const KEY = 'corvo.vista';
const subs = new Set();
const q = new URLSearchParams(location.search).get('vista');
let tactical = q ? q !== 'real' : (() => { try { return localStorage.getItem(KEY) !== 'real'; } catch { return true; } })();

export const view = {
  get tactical() { return tactical; },
  sign: () => (tactical ? -1 : 1),
  set(v) {
    v = !!v; if (v === tactical) return;
    tactical = v; try { localStorage.setItem(KEY, v ? 'tatica' : 'real'); } catch { /* private mode */ }
    document.documentElement.classList.toggle('cv-tactical', v);
    for (const f of subs) try { f(v); } catch (e) { console.error(e); }
  },
  toggle() { view.set(!tactical); },
  on(f) { subs.add(f); return () => subs.delete(f); },
};
document.documentElement.classList.toggle('cv-tactical', tactical);
window.__vista = view;
