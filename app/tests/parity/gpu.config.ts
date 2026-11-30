// Real-GPU runs (not CI: GitHub runners have no GPU, and SwiftShader timings mean nothing).
//   npx playwright test -c tests/parity/gpu.config.ts                    perf.gpu.ts: render() < 16 ms per preset
//   GPU_ALL=1 npx playwright test -c tests/parity/gpu.config.ts          + the parity, presets, fields, context-loss specs
//   PW_BROWSER=webkit npx playwright test -c tests/parity/gpu.config.ts  all of them in Playwright's WebKit (Safari's
//                                                                        engine; engine.md §9), by hand
// Installed Chrome (or WebKit), headless, on this machine's GPU, against its own dev server (`--mode test` serves the
// fixtures; never reused, so a server from another checkout cannot answer instead).
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.GPU_PORT ?? 5177); // override when several checkouts run this at once
const webkit = process.env.PW_BROWSER === 'webkit';

export default defineConfig({
  testDir: '.',
  testMatch: process.env.GPU_ALL || webkit ? ['*.gpu.ts', '*.spec.ts'] : '*.gpu.ts',
  timeout: 5 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: webkit
    ? { browserName: 'webkit', headless: true, baseURL: `http://localhost:${PORT}` }
    : {
        channel: 'chrome',
        headless: true,
        baseURL: `http://localhost:${PORT}`,
        launchOptions: { args: ['--ignore-gpu-blocklist'] },
      },
  webServer: {
    command: `npx vite --mode test --port ${PORT} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
