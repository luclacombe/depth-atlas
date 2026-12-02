// The `depth-atlas` command. Everything is in main.ts, which tests call directly with their own I/O.
import { fileURLToPath } from 'node:url';
import { run } from './main';

process.exitCode = await run(process.argv.slice(2), {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  tty: process.stderr.isTTY,
  env: process.env,
  // the bundle is dist/cli.js; the app build sits next to it in dist/app/ (scripts/build.mjs)
  dist: fileURLToPath(new URL('./app/', import.meta.url)),
});
