// CORVO deep intel: the engines that turn the feeds into judgements. Each registers its own layer (group Análise) and
// reports alerts through bus.js to the ops bar. One update() hook in the render loop.
import { initOrbits } from './orbits.js';
import { initDeception } from './deception.js';
import { initIntent } from './intent.js';
import { initHorizon } from './horizon.js';
import { initActivity } from './activity.js';
import { initReplay } from './replay.js';
import { initBlackout } from './blackout.js';
import { initCascade, initResilience } from './cascade.js';
import { initGround } from './ground.js';

export function initDeep(ctx) {
  const parts = [], engines = {};
  ctx = { ...ctx, engines };
  const add = (name, f) => { try { const p = f(ctx); if (p) { parts.push(p); engines[name] = p; } } catch (e) { console.error('deep:' + name, e); } };
  add('orbits', initOrbits);
  add('deception', initDeception);
  add('intent', initIntent);
  add('horizon', initHorizon);
  add('activity', initActivity);
  add('replay', initReplay);
  add('blackout', initBlackout);
  add('cascade', initCascade);
  add('resilience', initResilience);
  add('ground', initGround);
  return { engines, update(dt, now) { for (const p of parts) try { p.update?.(dt, now); } catch (e) { console.error(e); } } };
}
