import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { reimbursementViewerHtml, reimbursementViewerScript } from '../app/src/numbers/lib/reimbursement-viewer.ts';

const webRoot = dirname(fileURLToPath(import.meta.url));
const pdfjsBuild = resolve(webRoot, '../app/node_modules/pdfjs-dist/legacy/build');

function pdfjsFile(name: string): Buffer {
  return readFileSync(resolve(pdfjsBuild, name));
}

function viewerDocument(base: string): string {
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return reimbursementViewerHtml({
    scriptUrl: `${prefix}reimbursement-viewer.js`,
    pdfJsUrl: `${prefix}pdfjs/pdf.min.mjs`,
    workerUrl: `${prefix}pdfjs/pdf.worker.min.mjs`,
  });
}

// The reimbursement editor is a same-origin module so script-src 'self' allows it.
// pdf.js and its worker are copied from the pinned app dependency for the same reason.
// Cloudflare Pages serves a real 404.html with HTTP 404, so this build does not emit one.
// public/_redirects rewrites unknown paths to index.html with status 200.
function reimbursementViewerAssets(): Plugin {
  let outDir = resolve(webRoot, 'dist');
  let base = '/';
  const serve = (route: string): { body: string | Buffer; type: string } | null => {
    if (route === '/reimbursement-viewer.js') {
      return { body: reimbursementViewerScript(), type: 'text/javascript; charset=utf-8' };
    }
    if (route === '/reimbursement-viewer.html') {
      return { body: viewerDocument(base), type: 'text/html; charset=utf-8' };
    }
    if (route === '/pdfjs/pdf.min.mjs') return { body: pdfjsFile('pdf.min.mjs'), type: 'text/javascript; charset=utf-8' };
    if (route === '/pdfjs/pdf.worker.min.mjs') return { body: pdfjsFile('pdf.worker.min.mjs'), type: 'text/javascript; charset=utf-8' };
    return null;
  };
  return {
    name: 'reimbursement-viewer-assets',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      base = config.base || '/';
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
        const route = prefix && path.startsWith(prefix) ? path.slice(prefix.length) || '/' : path;
        const asset = serve(route);
        if (!asset) {
          next();
          return;
        }
        res.setHeader('Content-Type', asset.type);
        res.setHeader('Cache-Control', 'no-cache');
        res.end(asset.body);
      });
    },
    closeBundle() {
      mkdirSync(resolve(outDir, 'pdfjs'), { recursive: true });
      writeFileSync(resolve(outDir, 'reimbursement-viewer.js'), reimbursementViewerScript());
      writeFileSync(resolve(outDir, 'reimbursement-viewer.html'), viewerDocument(base));
      copyFileSync(resolve(pdfjsBuild, 'pdf.min.mjs'), resolve(outDir, 'pdfjs/pdf.min.mjs'));
      copyFileSync(resolve(pdfjsBuild, 'pdf.worker.min.mjs'), resolve(outDir, 'pdfjs/pdf.worker.min.mjs'));
    },
  };
}

// VITE_BASE lets the app live in a sub-folder, e.g. /crewhub/ on GitHub Pages.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), reimbursementViewerAssets()],
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: { output: { manualChunks: { vendor: ['react', 'react-dom', 'react-router', '@supabase/supabase-js', 'date-fns'] } } },
  },
});
