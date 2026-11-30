// Real-GPU runs (not CI: GitHub runners have no GPU, and SwiftShader timings mean nothing).
//   npx playwright test -c tests/parity/gpu.config.ts
// Installed Chrome, headless, on this machine's GPU, against the dev server (`--mode test` serves the fixtures).
// Runs tests/parity/*.gpu.ts: perf.gpu.ts (render() under 16 ms at 1024 for every preset, effects.md §6).
import { defineConfig } from '@playwright/test';

const PORT = 5177;

export default defineConfig({
  testDir: '.',
  testMatch: '*.gpu.ts',
  timeout: 5 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    headless: true,
    baseURL: `http://localhost:${PORT}`,
    launchOptions: { args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] },
  },
  webServer: {
    command: `npx vite --mode test --port ${PORT} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
