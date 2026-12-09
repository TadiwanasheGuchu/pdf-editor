import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';

const assets = ['standard_fonts', 'cmaps', 'wasm'];

const proxy = { '/api': 'http://127.0.0.1:8004' };

export default defineConfig({
  server: { proxy },
  preview: { proxy },
  plugins: [{
    name: 'pdf-assets',
    configResolved() {
      for (const directory of assets) {
        cpSync(
          new URL(`./node_modules/pdfjs-dist/${directory}`, import.meta.url),
          new URL(`./public/pdf-assets/${directory}`, import.meta.url),
          { recursive: true },
        );
      }
    },
  }],
});
