// Browser tests (docs/spec/foundation.md §2): Chromium only, WebGL2 through SwiftShader so local runs and CI
// render with the same rasteriser.
// - project "dev": `vite --mode test` serves app/fixtures/ (dev server only): smoke, parity, e2e.
// - projects "engine" and "cli" (M5): the same dev server, for the ?dev=looks engine tests (unit U5) and the
//   ?cli=1 page the local CLI drives (unit P2); both read fixture signals.
// - project "prod": the production build under /depth-atlas/ with its CSP (as on GitHub Pages), Hugging Face
//   stubbed: checks the CSP and the host allowlist on the real model path without downloading models.
import { defineConfig, devices } from '@playwright/test';

const CI = !!process.env.CI;
// Override per worktree when several test runs share the machine: E2E_DEV_PORT=5274 E2E_PROD_PORT=5275 npm run check
const DEV_PORT = Number(process.env.E2E_DEV_PORT ?? 5174);
const PROD_PORT = Number(process.env.E2E_PROD_PORT ?? 4175);
const chromium = {
  ...devices['Desktop Chrome'],
  launchOptions: {
    // Chrome 137+ only allows the SwiftShader WebGL fallback with --enable-unsafe-swiftshader.
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  },
};

export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  forbidOnly: CI,
  retries: 0,
  workers: CI ? 2 : undefined,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'dev',
      testMatch: ['smoke/**/*.spec.ts', 'parity/**/*.spec.ts', 'e2e/**/*.spec.ts'],
      use: { ...chromium, baseURL: `http://localhost:${DEV_PORT}` },
    },
    {
      name: 'engine',
      testMatch: ['engine/**/*.spec.ts'],
      use: { ...chromium, baseURL: `http://localhost:${DEV_PORT}` },
    },
    {
      name: 'cli',
      testMatch: ['cli/**/*.spec.ts'],
      use: { ...chromium, baseURL: `http://localhost:${DEV_PORT}` },
    },
    {
      name: 'prod',
      testMatch: ['prod/**/*.spec.ts'],
      use: { ...chromium, baseURL: `http://localhost:${PROD_PORT}/depth-atlas/` },
    },
  ],
  webServer: [
    {
      command: `npx vite --mode test --port ${DEV_PORT} --strictPort`,
      url: `http://localhost:${DEV_PORT}`,
      reuseExistingServer: false, // a server already on the port may be another worktree's branch
      timeout: 120_000,
    },
    {
      // own outDir, so it never races `npm run build` (dist/)
      command: `npx vite build --outDir dist-e2e --emptyOutDir --logLevel warn && npx vite preview --outDir dist-e2e --port ${PROD_PORT} --strictPort`,
      url: `http://localhost:${PROD_PORT}/depth-atlas/`,
      env: { BASE_PATH: '/depth-atlas/' },
      reuseExistingServer: false, // a server already on the port may be another worktree's branch
      timeout: 180_000,
    },
  ],
});
