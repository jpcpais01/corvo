// When to lift the loading screen. Tiles being in is not enough: right after them come shader compiles, the live layers'
// first builds and the engines' first passes, and the city stutters. So the curtain stays down until the main thread is
// calm: over the last 1.5 s no frame gap is long (no hitch over 250 ms, none over 2.2× the median), measured with rAF while
// the city renders behind it. A weak GPU that is steadily slow still counts as settled: it is the hitches that matter.
// Then it waits for a calm point of the logo loop (the figure complete, or already fading) and fades out.
const LOOP = 10, HOLD_FROM = 4.4;   // public/icons/logo-loop.*: entrance 0–4.2 s, hold to 9.2 s, fade to 10 s

export function settle({ pending = () => 0, cap = 20000, win = 1500 } = {}) {
  return new Promise((res) => {
    const t0 = performance.now(), gaps = [];
    let last = t0;
    const step = (now) => {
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
      loading.classList.add('done');
      setTimeout(() => { try { v?.pause(); v?.removeAttribute('src'); v?.querySelectorAll('source').forEach((s) => s.remove()); v?.load(); } catch { /* gone */ } res(); }, 950);
    };
    if (!v || loading.classList.contains('cv-still') || v.paused || v.readyState < 2) return done();
    const wait = () => { const t = v.currentTime % LOOP; if (t >= HOLD_FROM || v.paused) done(); else setTimeout(wait, 50); };
    wait();
  });
}
