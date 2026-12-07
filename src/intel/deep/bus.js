import { CITY, LOC } from '../../i18n/index.js';
// Intel bus: every CORVO engine (orbits, deception, intent, horizon, …) reports its current alerts here under its own
// source name; the console's alert engine (src/corvo/alerts.js) merges them with the backend's anomalies. Each report replaces that
// source's previous list, so an engine just reports what is true now.
// alert: { id, sev 0 watch | 1 notable | 2 real alert, kind 'ÓRBITA' …, title, where?, lat?, lon?, x?, y?, t (unix s), layer? }
const by = new Map(), subs = new Set();
export function report(source, alerts) {
  by.set(source, (alerts || []).map((a) => ({ src: source, ...a })));
  for (const f of subs) try { f(source); } catch (e) { console.error(e); }
}
export const intelAlerts = () => [...by.values()].flat();
export const onIntel = (f) => (subs.add(f), () => subs.delete(f));

// Shared tracks: the live feeds that several engines read (deception, intent, horizon, replay). One poller each.
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const hm = (t) => new Date(t * 1000).toLocaleTimeString(LOC, { timeZone: CITY.tz, hour: '2-digit', minute: '2-digit' });
export const D2R = Math.PI / 180;
export const kmBetween = (a, b, c, d) => { const p = D2R, x = Math.sin(((c - a) * p) / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(((d - b) * p) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
export const LIS = { lat: 38.7223, lon: -9.1393 };
