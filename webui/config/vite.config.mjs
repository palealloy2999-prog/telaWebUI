import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('../src/', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../../dist/', import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    fs: {
      allow: [
        fileURLToPath(new URL('../', import.meta.url)),
        fileURLToPath(new URL('../../shared/', import.meta.url)),
      ],
    },
    proxy: {
      '/tela': { target: 'http://127.0.0.1:5174', changeOrigin: false },
      '/launcher': { target: 'http://127.0.0.1:5174', changeOrigin: false },
    },
  },
});
