// CORVO deep intel: the engines that turn the feeds into judgements. Each registers its own layer (group Análise) and
// reports alerts through bus.js to the ops bar. One update() hook in the render loop.
import { initOrbits } from './orbits.js';
import { initDeception } from './deception.js';
import { initIntent } from './intent.js';

export function initDeep(ctx) {
  const parts = [];
  const add = (name, f) => { try { const p = f(ctx); if (p) parts.push(p); } catch (e) { console.error('deep:' + name, e); } };
  add('orbits', initOrbits);
  add('deception', initDeception);
  add('intent', initIntent);
  return { update(dt, now) { for (const p of parts) try { p.update?.(dt, now); } catch (e) { console.error(e); } } };
}
