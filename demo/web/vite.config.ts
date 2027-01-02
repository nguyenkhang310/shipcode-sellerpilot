import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.DEMO_SERVER ?? 'http://localhost:8140';
const forwarded = ['/api', '/demo', '/store-static', '/catalog', '/_expo', '/assets', '/app', '/join', '/shop-link'];

export default defineConfig({
  plugins: [react()],
  // The app inside the phone owns /assets, so the portal keeps its files under /ui.
  build: { outDir: '../dist/web', emptyOutDir: true, assetsDir: 'ui/assets', chunkSizeWarningLimit: 700 },
  server: { proxy: Object.fromEntries(forwarded.map(path => [path, { target: server, ws: path === '/api' }])) },
});
