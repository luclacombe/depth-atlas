/// <reference types="vitest/config" />
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { CATALOGUE } from './src/models/catalogue.ts';

const FIXTURES = resolve(import.meta.dirname, 'fixtures');

// Production CSP (docs/spec/foundation.md §6). Injected at build time only: it breaks dev HMR.
// connect-src: the page's model store downloads from Hugging Face (M5); *.hf.co: huggingface.co redirects model
// files to a region-specific CDN host (us.aws.cdn.hf.co seen in M0). The local package's build (VITE_LOCAL=1,
// docs/spec/local.md §8) talks only to its own server, which downloads the models.
export const CSP = [
  "default-src 'self'",
  "base-uri 'self'", // not covered by default-src
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  process.env.VITE_LOCAL === '1'
    ? "connect-src 'self'"
    : "connect-src 'self' https://huggingface.co https://*.hf.co",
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

// Third-party notices (M3): every npm package whose code ends up in the build (main bundle and workers) is listed
// with its licence text in <outDir>/licences.txt, after the models, which are not bundled: the browser downloads
// them from Hugging Face. The model list comes from the catalogue (src/models/catalogue.ts), so a new model is
// credited without touching this file.
const NOTICES_FILE = 'licences.txt'; // main.tsx links to it
const MODEL_NOTICES = [
  'Depth Atlas is MIT licensed: https://github.com/luclacombe/depth-atlas',
  '',
  process.env.VITE_LOCAL === '1'
    ? 'Models (downloaded from Hugging Face by the local server, `depth-atlas models pull` or the app, not part of this package)'
    : 'Models (downloaded from Hugging Face by your browser when a look needs them, not part of this site)',
  ...CATALOGUE.flatMap((m) => [
    `- ${m.label}: ${m.licence.spdx}`,
    `  ${m.licence.attribution}`,
    `  Licence: ${m.licence.url}`,
    `  Original project: ${m.upstream}`,
    ...[...new Set(m.variants.map((v) => v.file.repo))].map(
      (repo) => `  Files: https://huggingface.co/${repo}`,
    ),
  ]),
  '',
].join('\n');

/** Packages compiled into the CSS by Tailwind (src/index.css @import), which the JS module graph does not show. */
const CSS_PACKAGES = ['tailwindcss', 'tw-animate-css'];
/** Copyright holders for MIT packages that ship no licence file (from their repository's LICENSE). */
const COPYRIGHT: Record<string, string> = {
  'onnxruntime-common': 'Microsoft Corporation',
  'onnxruntime-web': 'Microsoft Corporation',
};
/** Extra lines for a package: ORT's wasm statically links third-party code whose notices live in its repository. */
function extraNotice(name: string, dir: string): string {
  if (name !== 'onnxruntime-web') return '';
  const commit = readFileSync(join(dir, '__commit.txt'), 'utf8').trim();
  return `\n\nThe ONNX Runtime WebAssembly files include third-party code; its notices:\nhttps://github.com/microsoft/onnxruntime/blob/${commit}/ThirdPartyNotices.txt`;
}
const MIT = (holder: string) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** node_modules/<pkg> (or node_modules/@scope/<pkg>) directory of a module id, if it is in a package. */
function packageDir(id: string): string | undefined {
  const file = id.replace(/^\0/, '').split('?')[0];
  const at = file.lastIndexOf('/node_modules/');
  if (at < 0) return undefined;
  const root = at + '/node_modules/'.length;
  const parts = file.slice(root).split('/');
  return file.slice(0, root) + parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/');
}

function notice(dir: string): { key: string; text: string } {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string | { type: string };
    homepage?: string;
    author?: string | { name: string };
  };
  const licence = typeof pkg.license === 'object' ? pkg.license.type : (pkg.license ?? 'unknown');
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|thirdpartynotices)/i.test(f));
  let text = files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n');
  if (!text) {
    const author = typeof pkg.author === 'object' ? pkg.author.name : pkg.author;
    const holder = COPYRIGHT[pkg.name] ?? author ?? `the ${pkg.name} authors`;
    text = licence === 'MIT' ? MIT(holder) : '(the package ships no licence file)';
  }
  const key = `${pkg.name}@${pkg.version}`;
  const head = [key, `License: ${licence}`, ...(pkg.homepage ? [pkg.homepage] : [])].join('\n');
  return { key, text: `${head}\n\n${text}${extraNotice(pkg.name, dir)}` };
}

/** One collector per build (main + each worker bundle); the main build writes the file at the end. */
function licenceNotices(): { main: Plugin; worker: Plugin } {
  const dirs = new Set<string>();
  const collect: Plugin['generateBundle'] = (_, bundle) => {
    for (const out of Object.values(bundle))
      if (out.type === 'chunk')
        for (const id of out.moduleIds) {
          const dir = packageDir(id);
          if (dir) dirs.add(dir);
        }
  };
  return {
    worker: { name: 'depth-atlas:licences-worker', apply: 'build', generateBundle: collect },
    main: {
      name: 'depth-atlas:licences',
      apply: 'build',
      buildStart() {
        // a fresh list per build (watch mode rebuilds in one process); workers are bundled after this hook
        dirs.clear();
        for (const name of CSS_PACKAGES) dirs.add(resolve(import.meta.dirname, 'node_modules', name));
      },
      generateBundle: {
        order: 'post',
        // workers are bundled while the main build transforms the modules that start them, so they are in `dirs`
        handler(options, bundle, isWrite) {
          collect.call(this, options, bundle, isWrite);
          const notices = new Map([...dirs].map(notice).map((n) => [n.key, n.text]));
          const keys = [...notices.keys()].sort();
          const rule = '-'.repeat(78);
          this.emitFile({
            type: 'asset',
            fileName: NOTICES_FILE,
            source: [
              'Depth Atlas: licences',
              '',
              MODEL_NOTICES,
              `Bundled npm packages (${keys.length})`,
              '',
              ...keys.flatMap((k) => [rule, notices.get(k)!, '']),
            ].join('\n'),
          });
        },
      },
    },
  };
}

const notices = licenceNotices();

const depthAtlas = (): Plugin[] => [
  notices.main,
  {
    name: 'depth-atlas:fixtures',
    apply: 'serve',
    configureServer: (server) => {
      server.middlewares.use(fixturesMiddleware);
    },
  },
  {
    name: 'depth-atlas:csp',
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
  plugins: [react(), tailwindcss(), depthAtlas()],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  // ORT locates its .mjs and .wasm relative to import.meta.url: keep Vite from pre-bundling it.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es', plugins: () => [notices.worker] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1024 },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
