import { defineConfig, type Connect, type Plugin } from 'vite';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';

// Dev-only helpers for the bench page:
//   GET  /models/<name>/<file>  -> spikes/m4-models/models (downloaded ONNX, gitignored)
//   GET  /out/<path>            -> spikes/m4-models/out (input tensors written by Python)
//   POST /save?path=<p>         -> writes the body to out/<p> (model outputs for the Python comparison)
const ROOT = import.meta.dirname;
const MODELS = resolve(ROOT, 'models');
const OUT = resolve(ROOT, 'out');

function serve(res: import('node:http').ServerResponse, base: string, rel: string) {
  const f = normalize(join(base, decodeURIComponent(rel)));
  if (!f.startsWith(base + '/') || !existsSync(f) || !statSync(f).isFile()) { res.statusCode = 404; res.end(); return; }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(statSync(f).size));
  createReadStream(f).pipe(res);
}

const middleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/models/')) return serve(res, MODELS, url.pathname.slice(8));
  if (url.pathname.startsWith('/out/')) return serve(res, OUT, url.pathname.slice(5));
  if (url.pathname === '/save' && req.method === 'POST') {
    const f = normalize(join(OUT, url.searchParams.get('path') ?? ''));
    if (!f.startsWith(OUT + '/')) { res.statusCode = 400; res.end(); return; }
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, Buffer.concat(chunks)); res.end('ok'); });
    return;
  }
  next();
};

const plugin = (): Plugin => ({ name: 'm4-bench', configureServer: (s) => { s.middlewares.use(middleware); } });

export default defineConfig({
  plugins: [plugin()],
  server: { port: 5281, strictPort: true, watch: { ignored: ['**/out/**', '**/models/**', '**/results/**'] } },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022' },
});
