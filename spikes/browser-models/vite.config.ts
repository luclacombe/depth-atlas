import { defineConfig, type Connect, type Plugin } from 'vite';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';

const PORTRAITS = resolve(import.meta.dirname, '../../tools/portraits');
const OUT = resolve(import.meta.dirname, 'out');

// The production CSP from docs/spec/foundation.md §6, injected at build time only (CSP=1).
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; " +
  "connect-src 'self' https://huggingface.co https://*.hf.co; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'";

// Dev-only helpers: serve the test portraits, and accept exported signals (POST /save?path=...).
const middleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (process.env.COI === '1') {
    // Cross-origin isolation (SharedArrayBuffer -> multi-threaded WASM). GitHub Pages cannot send these.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  }
  if (url.pathname.startsWith('/portraits/')) {
    const f = normalize(join(PORTRAITS, decodeURIComponent(url.pathname.slice('/portraits/'.length))));
    if (!f.startsWith(PORTRAITS) || !existsSync(f)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', 'image/jpeg');
    createReadStream(f).pipe(res);
    return;
  }
  if (url.pathname.startsWith('/local/') && req.method === 'GET') {
    // debug only: read back exported inputs and the debug ONNX (out/, models/)
    const f = normalize(join(import.meta.dirname, decodeURIComponent(url.pathname.slice('/local/'.length))));
    if (!(f.startsWith(OUT + '/') || f.startsWith(resolve(import.meta.dirname, 'models') + '/')) || !existsSync(f)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', 'application/octet-stream');
    createReadStream(f).pipe(res);
    return;
  }
  if (url.pathname === '/save' && req.method === 'POST') {
    const f = normalize(join(OUT, url.searchParams.get('path') ?? ''));
    if (!f.startsWith(OUT + '/')) { res.statusCode = 400; res.end(); return; }
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, Buffer.concat(chunks));
      res.end('ok');
    });
    return;
  }
  next();
};

const spikeServer = (): Plugin => ({
  name: 'spike-server',
  configureServer: (s) => { s.middlewares.use(middleware); },
  configurePreviewServer: (s) => { s.middlewares.use(middleware); },
  transformIndexHtml: {
    order: 'pre',
    handler: (html, ctx) =>
      process.env.CSP === '1' && !ctx.server
        ? html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
        : html,
  },
});

export default defineConfig({
  plugins: [spikeServer()],
  server: { port: 5199, strictPort: true, watch: { ignored: ['**/out/**', '**/models/**', '**/results/**'] } },
  preview: { port: 5198, strictPort: true },
  // transformers.js ships its own ORT; don't let Vite pre-bundle it (keeps import.meta.url sane).
  optimizeDeps: { exclude: ['@huggingface/transformers', 'onnxruntime-web'] },
  build: { target: 'es2022' },
});
