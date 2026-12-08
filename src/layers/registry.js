// Layer registry: every toggleable layer (live, weather, city) registers here; the CORVO console (src/corvo/stages.js) renders it.
// registerLayer({ id, label, group: 'live' | 'weather' | 'city' | 'analysis', icon, set(on), on?, status?, legend?, exclusive? })
//   icon: inner markup of a 24×24 stroke SVG; status(): short line under the label; legend: HTMLElement or html string shown while on;
//   exclusive: layers sharing this key switch each other off (e.g. the weather maps).
// Returns { id, setOn(v), refresh() }. On/off state persists in localStorage and ?layers=a,b (?live=… still works).
//
// Alfacinha (the assistant) sees every layer and can switch it on. Two optional fields let a layer answer questions too:
//   about: one line for the assistant on what the layer shows and from what data ("Hours of direct sun on each roof, from…")
//   ask:   [{ name, description, input_schema, run(input) → JSON | Promise<JSON>, label?: [pt, en] }]
//          tools the assistant calls in the browser on the layer's own data ("which roofs in Alvalade get the most sun?").
//          Return small, already-summarised JSON: top results with lat/lon and the value, units, data source and date.
//          name: snake_case, unique; input_schema: JSON schema (type object). See registerAskTool for tools without a layer.
import { $t } from '../i18n/index.js';
const KEY = 'ilisboa.layers';
const layers = new Map();
const subs = new Set();
const Q = new URLSearchParams(location.search);
const fromUrl = Q.get('layers') ?? Q.get('live');
// CORVO's first load of this layer set starts from its own defaults (intel-first), not from an older session's choices
try { if (localStorage.getItem('corvo.layers.v') !== '2') { localStorage.removeItem(KEY); localStorage.removeItem('ilisboa.layers.known'); localStorage.setItem('corvo.layers.v', '2'); } } catch { /* private mode */ }
let saved;
try { saved = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem('ilisboa.live') ?? '[]'); } catch { saved = []; }
// João (Dec 7): Transportes starts off. Browsers that saved it on while it was a default lose it once.
try { if (localStorage.getItem('corvo.transit.off') !== '1') { saved = saved.filter((id) => id !== 'transit'); localStorage.setItem(KEY, JSON.stringify(saved)); localStorage.setItem('corvo.transit.off', '1'); } } catch { /* private mode */ }
const initial = new Set(fromUrl != null ? fromUrl.split(',').filter(Boolean) : saved);
// layers this browser has already been offered: a default-on layer that ships later switches on once for everyone
let known; try { known = new Set(JSON.parse(localStorage.getItem('ilisboa.layers.known') || '[]')); } catch { known = new Set(); }
const emit = (id) => { for (const f of subs) try { f(id); } catch (e) { console.error(e); } };
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify([...layers.values()].filter((l) => l.on).map((l) => l.id))); } catch { /* private mode */ } };

// CORVO groups the layers by what an analyst is doing, not by data source: sensors (what is moving now), intel (what the
// engines conclude: anomalies, deception, jamming, intent, crowds), analysis tools (sight lines, reach, replay), environment
// and the base map. Civic layers (housing prices, floods, solar) are not part of CORVO and stay out of the dock, the
// palette and the analyst.
export const GROUPS = { sensores: $t('Sensors'), intel: 'Intel', analise: $t('Analysis'), ambiente: $t('Environment'), mapa: $t('Map') };
const FROM = { live: 'sensores', weather: 'ambiente', city: 'mapa', analysis: 'intel' };
const CORVO = {
  // sensors: what is moving now
  traffic: { group: 'sensores', rank: 1 }, transit: { group: 'sensores', rank: 2 }, planes: { group: 'sensores', rank: 3, label: $t('Aircraft') },
  cams: { group: 'sensores', rank: 4 }, sismos: { group: 'sensores', rank: 5 },
  // intel: judgements the engines draw from the sensors
  padroes: { group: 'intel', rank: 1, label: $t('Patterns') }, engano: { group: 'intel', rank: 2 }, gnss: { group: 'intel', rank: 3, label: $t('GPS jamming') },
  intencao: { group: 'intel', rank: 4 }, horizonte: { group: 'intel', rank: 5 }, atividade: { group: 'intel', rank: 6, label: $t('Activity') },
  pessoas: { group: 'intel', rank: 7, label: $t('Crowds') }, orbitas: { group: 'intel', rank: 8 }, apagoes: { group: 'intel', rank: 9, label: $t('Blackouts') },
  events: { group: 'intel', rank: 10, on: false }, cascata: { group: 'intel', rank: 11 },
  // analysis: tools the analyst points at a place or a time
  'linha-vista': { group: 'analise', rank: 1 }, alcance: { group: 'analise', rank: 2 }, replay: { group: 'analise', rank: 3 }, infra: { group: 'analise', rank: 4 },
  emergencia: { group: 'analise', rank: 5 }, mudanca: { group: 'analise', rank: 6 }, cenario: { group: 'analise', rank: 7, label: $t('Simulate earthquake') }, medir: { group: 'analise', rank: 8 },
  resiliencia: { group: 'analise', rank: 9 },
  temperatura: { group: 'ambiente', rank: 1 }, vento: { group: 'ambiente', rank: 2 }, chuva: { group: 'ambiente', rank: 3 }, ar: { group: 'ambiente', rank: 4 },
  humidade: { group: 'ambiente', rank: 5 }, calor: { group: 'ambiente', rank: 6 }, vegetacao: { group: 'ambiente', rank: 7 }, ndvi: { group: 'ambiente', rank: 8 },
  nomes: { group: 'mapa', rank: 1 }, freguesias: { group: 'mapa', rank: 2 }, densidade: { group: 'mapa', rank: 3 }, stops: { group: 'mapa', rank: 4, on: false }, rapido: { group: 'mapa', rank: 9 },
  habitacao: { hide: true }, cheias: { hide: true }, sol: { hide: true }, solar: { hide: true },
};

export function setLayer(id, v) {
  const l = layers.get(id);
  if (!l) return;
  v = v == null ? !l.on : !!v;
  if (v === l.on) return;
  if (v && l.exclusive) for (const o of layers.values()) if (o !== l && o.on && o.exclusive === l.exclusive) { o.on = false; o.set(false); emit(o.id); }
  l.on = v; l.set(v); persist(); emit(id);
}

export function registerLayer(def) {
  if (!def?.id || typeof def.set !== 'function') throw new Error('registerLayer needs { id, set }');
  const o = CORVO[def.id] || {};
  if (o.hide) return { id: def.id, hidden: true, setOn() {}, refresh() {}, get on() { return false; } };   // built, never offered
  // tiles are three across: a label's parenthetical ("Cascata (2.ª ordem)") goes to the tooltip, not the tile
  const full = def.label || def.id, label = o.label || full.replace(/\s*\([^)]*\)\s*$/, '');
  def = { ...def, ...o, label, about: label !== full && !def.about ? full : def.about, group: o.group || FROM[def.group] || def.group || 'mapa', rank: o.rank ?? 50 };
  const l = { icon: '', status: () => '', ...def, on: false };
  layers.set(l.id, l);
  for (const t of def.ask || []) registerAskTool({ ...t, layer: l.id });
  const handle = { id: l.id, setOn: (v) => setLayer(l.id, v), refresh: () => emit(l.id), get on() { return l.on; } };
  emit(l.id);
  if (initial.has(l.id) || (def.on && fromUrl == null && (!saved.length || !known.has(l.id)))) setLayer(l.id, true);
  if (!known.has(l.id)) { known.add(l.id); try { localStorage.setItem('ilisboa.layers.known', JSON.stringify([...known])); } catch { /* private mode */ } }
  return handle;
}

export const listLayers = () => [...layers.values()].sort((a, b) => a.rank - b.rank);
export const getLayer = (id) => layers.get(id);
// test/automation hook (frame-exact renders, probes): switch a layer without the console UI
globalThis.__layer = { set: (id, v) => setLayer(id, v), on: (id) => !!layers.get(id)?.on, ids: () => [...layers.keys()] };
export function onLayersChange(cb) { subs.add(cb); return () => subs.delete(cb); }

// Actions ("Fotografia", "Conduzir") are modes, not layers: each gets a button on the console's rail (src/corvo/shell.js)
// and a row in its Análise stage, lit while active; no state persists. { id, label, icon (svg inner), run, key? (shortcut hint) }
const actions = new Map();
export function registerAction(def) {
  const a = { icon: '', active: false, ...def };
  actions.set(a.id, a); emit(a.id);
  return { id: a.id, setActive: (v) => { a.active = !!v; emit(a.id); } };
}
export const listActions = () => [...actions.values()];

// ─── "ask the map": tools the assistant runs in the browser ───
// registerAskTool({ name, description, input_schema, run(input), label?: [pt, en], layer?: id }) — layers can pass them as
// `ask` instead. The assistant gets the definitions with every question; when it calls one, the browser runs it (20 s max)
// and sends the result back. Tip: return { error } with a reason rather than throwing.
const askTools = new Map();
export function registerAskTool(def) {
  if (!/^[a-z][a-z0-9_]{2,39}$/.test(def?.name || '') || typeof def.run !== 'function' || def.input_schema?.type !== 'object') throw new Error(`registerAskTool: bad tool ${def?.name}`);
  askTools.set(def.name, def);
  return () => askTools.delete(def.name);
}
export const listAskTools = () => [...askTools.values()];
export const getAskTool = (name) => askTools.get(name);

// lat/lon ↔ the viewer's local metres (x east, y north): ask tools report lat/lon so the assistant can pin and fly to them.
// Filled in at start (src/ui/assistant.js).
export const geo = { toLatLon: (x, y) => [NaN, NaN], toLocal: (lat, lon) => [NaN, NaN] };
