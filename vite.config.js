import { defineConfig } from 'vite';

// CORVO client build. The city tiles, data layers and /api live on the iLisboa deployment (the data backend), proxied
// by vercel.json rewrites, so this repository holds code only.
export default defineConfig({
  build: { target: 'es2022', chunkSizeWarningLimit: 900, sourcemap: 'hidden' },
  worker: { format: 'es' },   // every worker is created with { type: 'module' }; ES output lets them share code-split modules (src/i18n)
  server: { proxy: Object.fromEntries(['/api', '/tiles', '/layers', '/water', '/infra', '/live', '/transit', '/reach', '/lm', '/flood'].map((p) => [p, { target: process.env.CORVO_DATA || 'https://i-lisboa.vercel.app', changeOrigin: true }])) },
});
