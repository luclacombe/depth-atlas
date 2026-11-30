/// <reference types="vitest/config" />
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';

const FIXTURES = resolve(import.meta.dirname, 'fixtures');

// Production CSP (docs/spec/foundation.md §6). Injected at build time only: it breaks dev HMR.
// *.hf.co: huggingface.co redirects model files to a region-specific CDN host (us.aws.cdn.hf.co seen in M0).
// blob: in script-src: transformers.js re-hosts the ORT .mjs factory as a blob URL.
export const CSP = [
  "default-src 'self'",
  "base-uri 'self'", // not covered by default-src
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://huggingface.co https://*.hf.co",
  "img-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
].join('; ');

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.json': 'application/json',
  '.u16': 'application/octet-stream',
  '.u8': 'application/octet-stream',
};

/** Serve app/fixtures/ at /fixtures/ on the dev server only (dev and `--mode test`); never part of a build. */
const fixturesMiddleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/fixtures/')) return next();
  const file = normalize(join(FIXTURES, decodeURIComponent(url.pathname.slice('/fixtures/'.length))));
  if (!file.startsWith(FIXTURES + '/') || !existsSync(file) || !statSync(file).isFile()) {
    res.statusCode = 404;
    res.end();
    return;
  }
  const ext = file.slice(file.lastIndexOf('.'));
  res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  createReadStream(file).pipe(res);
};

const portraitLab = (): Plugin[] => [
  {
    name: 'portrait-lab:fixtures',
    apply: 'serve',
    configureServer: (server) => {
      server.middlewares.use(fixturesMiddleware);
    },
  },
  {
    name: 'portrait-lab:csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replace(
          '<meta charset="UTF-8" />',
          `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
        ),
    },
  },
];

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/; deploy.yml sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), portraitLab()],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  // transformers.js ships its own ORT build: keep Vite from pre-bundling it (import.meta.url must stay intact).
  optimizeDeps: { exclude: ['@huggingface/transformers', 'onnxruntime-web'] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1024 },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
