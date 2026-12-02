import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the app modules the CLI imports use the app's '@/' alias (scripts/build.mjs resolves it the same way)
  resolve: { alias: { '@': resolve(import.meta.dirname, '../app/src') } },
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
