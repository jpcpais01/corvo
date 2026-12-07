// Coordinates the way an analyst writes them: decimal, DMS, MGRS (WGS-84 UTM grid), and a date-time group.
import { $t } from '../i18n/index.js';
const D = Math.PI / 180;

export const dms = (v, pos, neg) => {
  const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
};
export const dec = (lat, lon, n = 5) => `${Math.abs(lat).toFixed(n)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(n)}° ${lon >= 0 ? 'E' : 'O'}`;

// MGRS at 1 m (e.g. "29S MC 88512 84731"). Valid for 80°S–84°N (UPS polar zones not needed here).
export function mgrs(lat, lon) {
  if (!isFinite(lat) || !isFinite(lon) || lat < -80 || lat > 84) return '';
  const a = 6378137, f = 1 / 298.257223563, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9996;
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;   // Norway
  if (lat >= 72) zone = lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;   // Svalbard
  const l0 = ((zone - 1) * 6 - 180 + 3) * D, p = lat * D, l = lon * D;
  const sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const N = a / Math.sqrt(1 - e2 * sp * sp), T = tp * tp, C = ep2 * cp * cp, A = cp * (l - l0);
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const E = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let n = k0 * (M + N * tp * (A * A / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) n += 1e7;
  const band = 'CDEFGHJKLMNPQRSTUVWXX'[Math.floor((lat + 80) / 8)];
  const col = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'][(zone - 1) % 3][Math.floor(E / 1e5) - 1];
  const row = 'ABCDEFGHJKLMNPQRSTUV'[(Math.floor(n / 1e5) + (zone % 2 ? 0 : 5)) % 20];
  const pad = (v) => String(Math.floor(v % 1e5)).padStart(5, '0');
  return `${zone}${band} ${col}${row} ${pad(E)} ${pad(n)}`;
}

// date-time group, NATO style: 071736Z DEZ 26
const MO = ['JAN', $t('FEB'), 'MAR', $t('APR'), $t('MAY'), 'JUN', 'JUL', $t('AUG'), $t('SEP'), $t('OCT'), 'NOV', $t('DEC')];
export function dtg(d = new Date()) {
  const p = (v) => String(v).padStart(2, '0');
  return `${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z ${MO[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
}
export const lisHMS = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export const lisHM = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? 'agora' : m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
