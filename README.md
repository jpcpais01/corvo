# CORVO

Live 3D intelligence on the world and its cities: a world globe, and each city at true scale with live air, road,
rail, sea and signals layers fused into one picture. Lisbon is the first city; more are coming.

The interface is in English by default, with Portuguese as an option (top-bar EN | PT, or `?lang=pt`). See
`src/i18n/index.js`: write every user-facing string in English inside `$t('…')` / `` $t`…${x}…` ``, use `{city}` for the
city's name, and add the Portuguese to `src/i18n/pt.js` (a missing key falls back to English).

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
