# CORVO

Live 3D intelligence over Lisbon: the whole city at true scale, with live air, road, rail, sea and signals layers
fused into one picture.

## How it is built

| Part | Where |
|---|---|
| Client (this repo) | `src/` — three.js viewer, layers, intel panels (`src/intel/`), benchmark (`?bench`) |
| City tiles, data layers, `/api/*` | the iLisboa deployment ([jpcpais01/iLisboa](https://github.com/jpcpais01/iLisboa)), proxied by `vercel.json` rewrites (and the Vite dev proxy) |
| Collectors (pattern of life, GNSS, AIS…) | GitHub Actions in iLisboa, publishing release assets |

This repository holds **code only**: no tiles, no generated data, no history of binaries. Anything generated goes to
object storage or release assets, never git.

## Run

```
npm ci && npm run dev        # http://localhost:5173, data + API proxied from i-lisboa.vercel.app
```

`?bench` runs the fixed-view benchmark (frame time, GPU per mesh kind, CPU attribution, screenshots) and offers a JSON
download: every performance change is judged against it.
