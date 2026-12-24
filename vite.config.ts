import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const page = (name: string) => fileURLToPath(new URL(`web/${name}.html`, import.meta.url));

export default defineConfig({
  root: 'web',
  base: './',
  // The MovingAI .map files are served as static files and fetched at runtime
  // (an import would be mistaken for a JS sourcemap because of the extension).
  publicDir: '../maps',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: { input: { index: page('index'), lab: page('lab') } },
  },
});
