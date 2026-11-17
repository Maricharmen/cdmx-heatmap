import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' permite servir la app desde cualquier subcarpeta.
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: {
    rollupOptions: { output: { manualChunks: { charts: ['recharts'], map: ['leaflet', 'leaflet.heat'] } } },
  },
});
