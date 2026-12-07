// When to lift the loading screen. Tiles being in is not enough: right after them come shader compiles, the live layers'
// first builds and the engines' first passes, and the city stutters. So the curtain stays down until the main thread is
// calm: over 1.5 s of the loop's still part no frame gap is long (no hitch over 250 ms, none over 2.2× the median),
// measured with rAF while the city renders behind it. A weak GPU that is steadily slow still counts as settled: it is the hitches that matter.
// Then it waits for a calm point of the logo loop (the figure complete, or already fading) and fades out.
const LOOP = 10, HOLD_FROM = 4.4;   // public/icons/logo-loop.*: entrance 0–4.2 s, hold to 9.2 s, fade to 10 s
const QUIET = [4.5, 8.9];             // the still part of the loop: the full figure, only the eye's slow pulse moves

// The logo video is composited by the browser's GPU process, which the city's WebGL shares: a shader compile or a big upload
// there freezes every layer on screen for a moment, the logo too. So while the curtain is up the city draws NOTHING except
// in the loop's still part, where a stall of a frame or two cannot be seen. hold() is asked by main.js's render loop.
// ?bench and ?curtain=0 (test rigs) draw at once, as before
export const curtain = { up: !(new URLSearchParams(location.search).has('bench') || new URLSearchParams(location.search).get('curtain') === '0') };
const vid = () => document.querySelector('#loading video');
export function quiet() {
  if (!curtain.up) return true;
  const v = vid(), L = document.getElementById('loading');
  if (!v || L?.classList.contains('cv-still') || v.ended || v.error) return true;   // no animation to protect
  if (v.paused && v.readyState >= 2) return true;
  const t = v.currentTime % LOOP;
  return v.readyState >= 2 && t >= QUIET[0] && t < QUIET[1];
}
export const hold = () => curtain.up && !quiet();

export function settle({ pending = () => 0, cap = 20000, win = 1500 } = {}) {
  return new Promise((res) => {
    const t0 = performance.now(), gaps = [];
    let last = t0;
    const step = (now) => {
      if (!quiet()) { gaps.length = 0; last = now; if (now - t0 > cap) return res({ ms: Math.round(now - t0), capped: true }); requestAnimationFrame(step); return; }   // only frames the city really drew count
      gaps.push([now, now - last]); last = now;
      while (gaps.length && gaps[0][0] < now - win) gaps.shift();
      const age = now - t0;
      if (age > cap) return res({ ms: Math.round(age), capped: true });
      if (age > win && !pending()) {
        const d = gaps.map((g) => g[1]).sort((a, b) => a - b), med = d[d.length >> 1] || 16, max = d[d.length - 1] || 0;
        if (d.length >= 6 && max < 250 && max < med * 2.2 + 8) return res({ ms: Math.round(age), med: Math.round(med), max: Math.round(max) });
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

export function reveal(loading = document.getElementById('loading')) {
  return new Promise((res) => {
    const v = loading?.querySelector('video');
    const done = () => {
      curtain.up = false;
      loading.classList.add('done');
      setTimeout(() => { try { v?.pause(); v?.removeAttribute('src'); v?.querySelectorAll('source').forEach((s) => s.remove()); v?.load(); } catch { /* gone */ } res(); }, 950);
    };
    if (!v || loading.classList.contains('cv-still') || v.paused || v.readyState < 2) return done();
    const wait = () => { const t = v.currentTime % LOOP; if (t >= HOLD_FROM || v.paused) done(); else setTimeout(wait, 50); };
    wait();
  });
}
