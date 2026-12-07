// The pattern collector's archive (iLisboa release pattern-live, proxied by /api/corvo?k=rel because GitHub has no CORS):
//   today.json — today's 15-minute series per signal { o: observed[96], e: expected[96], sd[96], x, y, label }
//   day-YYYY-MM-DD.json.gz — closed days { date, dtype, holiday, sig: { key: observed[96] }, pri, wx, ev, meta }
// Signals: tr:cx,cy traffic (TomTom relative speed, 1 km cells) · bs:cx,cy bus speed · ln:op:line vehicles on a line ·
// op:c|m operator fleet · ap:arr|dep airport movements per 15 min · sh:n ships on a Tagus reach.
const REL = '/api/corvo?k=rel&repo=iLisboa&tag=pattern-live';
const days = new Map(); let list = null, listAt = 0, today = null, todayAt = 0;
export async function archiveDays() {
  if (!list || Date.now() - listAt > 10 * 60e3) {
    try { const j = await (await fetch(REL)).json(); list = (j.assets || []).map((a) => a[0]).filter((n) => /^day-\d{4}-\d\d-\d\d\.json\.gz$/.test(n)).map((n) => n.slice(4, 14)).sort(); listAt = Date.now(); } catch { list ||= []; }
  }
  return list;
}
export async function archiveDay(date) {
  if (days.has(date)) return days.get(date);
  const p = (async () => {
    const r = await fetch(`${REL}&a=day-${date}.json.gz`); if (!r.ok) throw new Error(`day ${date}: ${r.status}`);
    const buf = await r.arrayBuffer(), u8 = new Uint8Array(buf);
    const txt = u8[0] === 0x1f && u8[1] === 0x8b ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(u8);
    return JSON.parse(txt);
  })();
  days.set(date, p); p.catch(() => days.delete(date));
  return p;
}
export async function archiveToday(maxAge = 10 * 60e3) {
  if (!today || Date.now() - todayAt > maxAge) { try { const r = await fetch(`${REL}&a=today.json`); if (r.ok) { today = await r.json(); todayAt = Date.now(); } } catch { /* keep */ } }
  return today;
}
// centre of a cell signal in local metres
export function sigXY(key, meta) {
  if (meta?.[key]) return [meta[key].x, meta[key].y];
  const m = /^(tr|bs):(-?\d+),(-?\d+)$/.exec(key); if (m) return [(+m[2] + 0.5) * 1000, (+m[3] + 0.5) * 1000];
  return null;
}
