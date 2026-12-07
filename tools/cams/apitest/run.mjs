import handler from './cameras.js';
import fs from 'node:fs';
const out = process.argv[2];
for (const id of ['lp-p25s', 'lp-pvgn', 'yt-ilovelx', 'br-305', 'nope']) {
  await new Promise((done) => {
    const res = { h: {}, code: 0, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, send(b) { console.log(id, this.code, this.h['Content-Type'], this.h['X-Frame-Age'], Buffer.isBuffer(b) ? b.length : String(b).slice(0, 200)); if (Buffer.isBuffer(b)) fs.writeFileSync(`${out}/frame-${id}.jpg`, b); done(); } };
    handler({ query: { frame: id } }, res);
  });
}
const res = { setHeader() {}, status() { return this; }, send(b) { const d = JSON.parse(b); console.log('list', d.cams.length, d.cams.filter((c) => c.src !== 'brisa').map((c) => [c.id, c.status, c.age])); } };
await handler({ query: {} }, res);
