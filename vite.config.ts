import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The preview hostname is injected as an env var when the app is served from
// the Freebuff cloud preview, so no hostname needs to be committed to source.
const previewHosts = (process.env.PREVIEW_HOST ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1', ...previewHosts],
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
});
