# CORVO — working rules

- João wants work committed straight to `main` (Vercel deploys it). Keep commits small and described.
- Code only in git. Tiles/data come from the iLisboa deployment via `vercel.json` rewrites; new generated data goes to
  release assets or object storage, never into this repo.
- Performance: no visible detail loss, ever. Every speed change is proven with `?bench` (same views) and a same-view
  image diff. Weak GPUs (Intel iGPU, phones) are the target, not the RTX laptop.
- Privacy line: aggregate and public data; never identify or follow a person (no faces, no plates).
- UI: dark "CORVO" style — near-black glass (#05070A), 1 px hairlines, ice-cyan accent #7FE7FF, amber watch, red only
  for real alerts, monospace numerals, calm 1.25 s pulse; alerts hit hard.
- Shared server helpers the client imports live in `shared/` (copied from iLisboa `api/_lib`); keep them in sync.
