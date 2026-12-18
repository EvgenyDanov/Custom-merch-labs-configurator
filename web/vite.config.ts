import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
const api = process.env.API_URL ?? 'http://localhost:8787';

export default defineConfig({
  root,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { index: path.join(root, 'index.html'), admin: path.join(root, 'admin.html') } },
  },
  server: {
    port: 5173,
    fs: { allow: [root, path.join(root, '../shared'), path.join(root, '../node_modules')] },
    proxy: { '/api': api, '/uploads': api, '/fonts': api },
  },
});
