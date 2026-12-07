// Finds vehicles and people in a camera picture, in the viewer's own browser (nothing is uploaded anywhere).
// Model: D-FINE-S trained on COCO (Apache-2.0, onnx-community/dfine_s_coco-ONNX, 8-bit), 640×640 input.
// Only boxes and classes leave this worker: no faces, no plates, no identity — the picture itself is never kept.
import * as ort from 'onnxruntime-web/wasm';

const MODEL = 'https://huggingface.co/onnx-community/dfine_s_coco-ONNX/resolve/main/onnx/model_quantized.onnx';
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, (self.navigator?.hardwareConcurrency || 2) - 1) || 1 : 1;   // threads need cross-origin isolation
// COCO ids we care about -> our kinds
const KIND = { 0: 'person', 1: 'bicycle', 2: 'car', 3: 'motorcycle', 5: 'bus', 6: 'train', 7: 'truck', 8: 'boat' };
const S = 640;
let session = null, loading = null;
const canvas = new OffscreenCanvas(S, S), ctx = canvas.getContext('2d', { willReadFrequently: true });

async function load() {
  return (loading ||= ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }).then((s) => (session = s)));
}

function iou(a, b) {
  const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i);
}

self.onmessage = async ({ data }) => {
  const { id, bitmap, crop = [0, 0, 1, 1], min = 0.45 } = data;
  try {
    await load();
    const W = bitmap.width, H = bitmap.height, cx = crop[0] * W, cy = crop[1] * H, cw = (crop[2] - crop[0]) * W, ch = (crop[3] - crop[1]) * H;
    ctx.drawImage(bitmap, cx, cy, cw, ch, 0, 0, S, S);
    bitmap.close?.();
    const px = ctx.getImageData(0, 0, S, S).data, n = S * S, x = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { x[i] = px[i * 4] / 255; x[n + i] = px[i * 4 + 1] / 255; x[2 * n + i] = px[i * 4 + 2] / 255; }
    const t0 = performance.now();
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, S, S]) });
    const ms = performance.now() - t0;
    const logits = out[session.outputNames[0]].data, boxes = out[session.outputNames[1]].data, C = logits.length / 300;
    let found = [];
    for (let q = 0; q < 300; q++) {
      let best = -1e9, k = -1;
      for (const c in KIND) { const v = logits[q * C + +c]; if (v > best) { best = v; k = +c; } }
      const p = 1 / (1 + Math.exp(-best)); if (p < min) continue;
      const bx = boxes[q * 4], by = boxes[q * 4 + 1], bw = boxes[q * 4 + 2], bh = boxes[q * 4 + 3];
      // back to whole-picture coordinates (0..1)
      const u = (v) => crop[0] + v * (crop[2] - crop[0]), w = (v) => crop[1] + v * (crop[3] - crop[1]);
      found.push({ kind: KIND[k], p, x0: u(bx - bw / 2), x1: u(bx + bw / 2), y0: w(by - bh / 2), y1: w(by + bh / 2) });
    }
    // DETR-style queries can double up: keep the stronger of two boxes that overlap a lot
    found.sort((a, b) => b.p - a.p);
    const keep = [];
    for (const f of found) if (!keep.some((k) => iou(k, f) > 0.6)) keep.push(f);
    self.postMessage({ id, ok: true, ms, found: keep });
  } catch (e) { self.postMessage({ id, ok: false, error: String(e?.message || e) }); }
};
