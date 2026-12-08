import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';

const assets = ['standard_fonts', 'cmaps', 'wasm'];

export default defineConfig({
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
