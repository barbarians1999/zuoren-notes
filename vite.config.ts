import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { patchPdfWorkerSource } = require('./scripts/patchPdfWorker.cjs') as {
  patchPdfWorkerSource: (source: string) => string;
};

function pdfWorkerFastPathPlugin(): Plugin {
  return {
    name: 'zuoren-pdf-worker-fastpath',
    generateBundle(_options, bundle) {
      for (const [fileName, asset] of Object.entries(bundle)) {
        if (!/^assets\/pdf\.worker\.min-.*\.mjs$/.test(fileName) || asset.type !== 'asset') continue;
        const text = typeof asset.source === 'string' ? asset.source : Buffer.from(asset.source).toString('utf8');
        asset.source = patchPdfWorkerSource(text);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), react(), pdfWorkerFastPathPlugin()],
  build: { chunkSizeWarningLimit: 1600 },
});
