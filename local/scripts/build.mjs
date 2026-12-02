// Builds the package into dist/ (never committed):
// - dist/cli.js: the CLI as one Node file. esbuild inlines the app modules it imports (the look index, params, the
//   model catalogue, the local store's protocol): they use the app's '@/' alias, which Node cannot resolve.
// - with --app, dist/app/: the app built with VITE_LOCAL=1 (docs/spec/local.md §8), which `serve` serves. It needs
//   the app's dependencies installed (npm ci in app/).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const here = import.meta.dirname;
const appDir = resolve(here, '../../app');
const appSrc = resolve(appDir, 'src');

/** '@/x' -> app/src/x in every file, the app's own included: esbuild would look for the alias in the tsconfig next
 * to each app file, and the app's root tsconfig has none. */
const appAlias = {
  name: 'app-alias',
  setup(b) {
    b.onResolve({ filter: /^@\// }, (args) =>
      b.resolve(`./${args.path.slice(2)}`, { resolveDir: appSrc, kind: args.kind }),
    );
  },
};

await build({
  entryPoints: [resolve(here, '../src/cli.ts')],
  outfile: resolve(here, '../dist/cli.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
  plugins: [appAlias],
  // installed with the package (a dependency), not bundled: it loads its own files at run time
  external: ['playwright-core'],
  logLevel: 'warning',
});

if (process.argv.includes('--app')) {
  const out = resolve(here, '../dist/app');
  const r = spawnSync('npm', ['run', 'build', '--', '--outDir', out, '--emptyOutDir'], {
    cwd: appDir,
    stdio: 'inherit',
    env: { ...process.env, VITE_LOCAL: '1', BASE_PATH: '/' },
    shell: process.platform === 'win32', // npm is npm.cmd there
  });
  process.exit(r.status ?? 1);
}
