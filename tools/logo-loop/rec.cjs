// render the CORVO loading loop frame by frame: entrance (4.2 s) · hold with the eye pulse (5 s = 2 pulses) · fade (0.8 s)
// The ground is pure black on purpose: the page shows the video with mix-blend-mode: lighten, so any decoder's colour shift
// of the ground stays below the page's #06080B and vanishes into it (a #06080B ground decoded to 5,7,11 and showed a square).
// usage: OUT=/tmp/f node tools/logo-loop/rec.cjs, then
//   ffmpeg -framerate 30 -i $OUT/%04d.png -c:v libx264 -preset veryslow -crf 16 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart -tune animation public/icons/logo-loop.mp4
//   ffmpeg -framerate 30 -i $OUT/%04d.png -c:v libvpx-vp9 -crf 28 -b:v 0 -row-mt 1 -pix_fmt yuv420p public/icons/logo-loop.webm
const { chromium } = require('playwright');
const fs = require('fs');
const S = 480, FPS = 30, T_IN = 4.2, T_HOLD = 5.0, T_OUT = 0.8, N = Math.round((T_IN + T_HOLD + T_OUT) * FPS);
(async () => {
  const svg = fs.readFileSync(require('path').join(__dirname, '../../public/icons/logo-entrance.svg'), 'utf8');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: S, height: S }, deviceScaleFactor: 1 });
  await p.setContent(`<!doctype html><html><body style="margin:0;background:#000;width:${S}px;height:${S}px;overflow:hidden">
    <div id="w" style="width:${S}px;height:${S}px">${svg}</div><style>#w svg{width:${S}px;height:${S}px;display:block}</style></body></html>`);
  await p.waitForTimeout(300);
  for (let i = 0; i < N; i++) {
    const t = i / FPS;
    await p.evaluate(([t, T_IN, T_OUT, T_HOLD]) => {
      const el = document.querySelector('#angel-raven');
      const idle = t >= T_IN;
      el.classList.toggle('idle', idle);
      for (const a of document.getAnimations()) {
        a.pause();
        const isIdle = a.animationName === 'ar-pulse';
        a.currentTime = (isIdle ? t - T_IN : Math.min(t, T_IN + 0.5)) * 1000;
      }
      const f = t > T_IN + T_HOLD ? (t - T_IN - T_HOLD) / T_OUT : 0;
      el.style.opacity = String(1 - Math.min(1, f) ** 1.5);
    }, [t, T_IN, T_OUT, T_HOLD]);
    await p.screenshot({ path: `${process.env.OUT || "/tmp/loop/f"}/${String(i).padStart(4, '0')}.png` });
  }
  console.log('frames', N);
  await b.close();
})();
