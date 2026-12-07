#!/usr/bin/env node
// CORVO camera relay: turns public live video streams into a steady flow of frames on this PC, so CORVO's 3D
// camera view moves smoothly (2 frames/s instead of a thumbnail every few minutes).
// Needs Node 18+, yt-dlp and ffmpeg on PATH (Windows: winget install OpenJS.NodeJS.LTS yt-dlp.yt-dlp Gyan.FFmpeg).
// Run: node relay.mjs            (then open corvo-peach.vercel.app; the camera card says "vídeo (relé local)")
// Serves only on 127.0.0.1:8787 — nothing leaves this PC except reading the public streams. Frames are kept in memory
// (the newest one per camera), never written to disk.
import { spawn } from 'node:child_process';
import http from 'node:http';

const PORT = +(process.env.CORVO_RELAY_PORT || 8787), FPS = +(process.env.CORVO_RELAY_FPS || 2);
// camera id (as in CORVO) -> YouTube live video id
const STREAMS = { 'yt-ilovelx': 'tKIgNtEgLN0' };
const cams = {};

function log(...a) { console.log(new Date().toLocaleTimeString('pt-PT'), ...a); }
function run(cmd, args) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { windowsHide: true }); let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', no); p.on('close', (c) => (c === 0 ? ok(out.trim()) : no(new Error(err.trim().split('\n').pop() || `exit ${c}`))));
  });
}

async function start(id, vid) {
  const c = (cams[id] ||= { id, vid, frame: null, at: 0, n: 0, state: 'a ligar', error: '' });
  try {
    // the stream's current HLS address (it changes every few hours: we ask again whenever ffmpeg stops)
    const url = (await run('yt-dlp', ['-g', '-f', 'best[height<=720]/best', `https://www.youtube.com/watch?v=${vid}`])).split('\n')[0];
    c.state = 'ao vivo'; c.error = ''; log(id, 'stream found');
    const ff = spawn('ffmpeg', ['-loglevel', 'error', '-re', '-i', url, '-an', '-vf', `fps=${FPS},scale=1280:-2`, '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', '-'], { windowsHide: true });
    let buf = Buffer.alloc(0);
    ff.stdout.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      // split the MJPEG pipe into JPEGs (FFD8 … FFD9)
      for (;;) {
        const s = buf.indexOf(Buffer.from([0xff, 0xd8])); if (s < 0) { buf = Buffer.alloc(0); break; }
        const e = buf.indexOf(Buffer.from([0xff, 0xd9]), s + 2); if (e < 0) { if (s > 0) buf = buf.subarray(s); break; }
        c.frame = Buffer.from(buf.subarray(s, e + 2)); c.at = Date.now(); c.n++;
        buf = buf.subarray(e + 2);
      }
    });
    ff.stderr.on('data', (d) => { c.error = String(d).trim().slice(0, 200); });
    ff.on('close', () => { c.state = 'a religar'; log(id, 'stream ended, reconnecting in 5 s'); setTimeout(() => start(id, vid), 5000); });
    ff.on('error', (e) => { c.state = 'erro'; c.error = `ffmpeg: ${e.message}`; log(id, c.error); });
  } catch (e) {
    c.state = 'erro'; c.error = String(e.message || e); log(id, 'error:', c.error, '(retrying in 30 s)');
    setTimeout(() => start(id, vid), 30000);
  }
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');   // Chrome: a public site may ask this PC (it will prompt once)
  res.setHeader('Access-Control-Expose-Headers', 'Last-Modified, X-Frame-Age, X-Relay-Fps');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': '*' }); return res.end(); }
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ relay: 'corvo', fps: FPS, cams: Object.values(cams).map(({ frame, ...c }) => ({ ...c, age: c.at ? (Date.now() - c.at) / 1000 : null })) }));
  }
  const m = /^\/frame\/([\w-]+)$/.exec(u.pathname), c = m && cams[m[1]];
  if (!c?.frame) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('no frame'); }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Last-Modified': new Date(c.at).toUTCString(), 'X-Frame-Age': '0', 'X-Relay-Fps': String(FPS) });
  res.end(c.frame);
}).listen(PORT, '127.0.0.1', () => {
  log(`CORVO relay on http://127.0.0.1:${PORT} — keep this window open while you use CORVO (Ctrl+C stops it)`);
  for (const [id, vid] of Object.entries(STREAMS)) start(id, vid);
});
