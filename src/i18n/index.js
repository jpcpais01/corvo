// CORVO i18n. English is the source language: every user-facing string is written in English inside $t, and the other
// languages map the English text to theirs (src/i18n/pt.js). A missing translation falls back to English.
//   $t('Live')                       plain string
//   $t`${n} aircraft over ${place}`  tagged template: the key is '{0} aircraft over {1}' with {0}, {1}… for the values in order,
//                                    so a translation can move them ('{1}: {0} aeronaves')
// The choice is kept in localStorage 'corvo.lang' (?lang=pt|en overrides it for a link). Changing it reloads the page:
// labels are built once when the layers load, so a reload is the one way to switch everything at once.
// Server text: pass lang (see withLang) so /api routes answer in the same language; CDN caches per URL.
export const LANGS = { en: 'English', pt: 'Português' };
const KEY = 'corvo.lang';
const stored = () => { try { return globalThis.localStorage?.getItem(KEY); } catch { return null; } };
const asked = () => { try { return new URLSearchParams(globalThis.location?.search || '').get('lang'); } catch { return null; } };
export const lang = [asked(), stored()].find((v) => v && v in LANGS) || 'en';
// number/date locale that matches the language (en-GB: 24 h clock, day-month order, the closest English to pt-PT)
export const LOC = lang === 'pt' ? 'pt-PT' : 'en-GB';
// decimal separator for hand-formatted numbers (x.toFixed(1).replace('.', DP))
export const DP = lang === 'pt' ? ',' : '.';
// thousands suffix ('12 mil' / '12k')
export const KILO = lang === 'pt' ? ' mil' : 'k';
// the city in view. CORVO starts with Lisbon; more cities will plug in here (name per language).
export const CITY = { id: 'lisboa', name: lang === 'pt' ? 'Lisboa' : 'Lisbon', code: 'LIS', tz: 'Europe/Lisbon' };
const DICT = lang === 'pt' ? (await import('./pt.js')).default : null;

const memo = new WeakMap();
// {city} / {CITY} / {code}: the city in view (name, capitals, 3-letter code), so a string never hard-codes one
const city = (s) => (s.includes('{') ? s.replace(/\{city\}/g, CITY.name).replace(/\{CITY\}/g, CITY.name.toUpperCase()).replace(/\{code\}/g, CITY.code) : s);
const fill = (s, v) => (v.length ? s.replace(/\{(\d+)\}/g, (m, i) => (i < v.length ? String(v[i]) : m)) : s);
export function $t(s, ...v) {
  if (typeof s === 'string') return fill(city(DICT ? DICT[s] ?? s : s), v);
  let k = memo.get(s);
  if (k === undefined) {
    k = s.reduce((a, q, i) => a + (i ? `{${i - 1}}` : '') + q, '');
    if (DICT) k = DICT[k] ?? k;
    k = city(k);
    memo.set(s, k);
  }
  return fill(k, v);
}

export function setLang(l) {
  if (!(l in LANGS) || l === lang) return;
  try { localStorage.setItem(KEY, l); } catch {}
  const u = new URL(location.href); u.searchParams.delete('lang');
  location.replace(u.href);
}

// add &lang= to a same-origin /api URL whose answer carries text
export const withLang = (u) => u + (u.includes('?') ? '&' : '?') + 'lang=' + lang;


// short month names (dates in cards and labels)
export const MONTHS = lang === 'pt' ? ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

if (typeof document !== 'undefined') {
  const r = document.documentElement; r.lang = lang;
  // the few words drawn by CSS (content:) read these
  r.style.setProperty('--tx-noimg', JSON.stringify($t('picture unavailable')));
  r.style.setProperty('--tx-measure', JSON.stringify($t('Measure')));
}

// Server feeds speak English. In Portuguese, a record's `pt` name (countries) replaces its name, and short names / market
// names / places go through the dictionary. Walks the arrays at the top of a response, in place.
export function localNames(j) {
  if (lang === 'en' || !j || typeof j !== 'object') return j;
  for (const v of Object.values(j)) if (Array.isArray(v)) for (const o of v) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
    if (o.pt) o.name = o.pt; else if (typeof o.name === 'string') o.name = $t(o.name);
    if (typeof o.short === 'string') o.short = $t(o.short);
    if (typeof o.place === 'string') o.place = $t(o.place);
  }
  return j;
}
