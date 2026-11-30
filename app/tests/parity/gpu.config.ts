// Real-GPU runs (not CI: GitHub runners have no GPU, and SwiftShader timings mean nothing).
//   npx playwright test -c tests/parity/gpu.config.ts             perf.gpu.ts: render() < 16 ms per preset
//   GPU_ALL=1 npx playwright test -c tests/parity/gpu.config.ts   + the parity, presets and context-loss specs
// Installed Chrome, headless, on this machine's GPU, against its own dev server (`--mode test` serves the
// fixtures; never reused, so a server from another checkout cannot answer instead).
import { defineConfig } from '@playwright/test';

const PORT = 5177;

export default defineConfig({
  testDir: '.',
  testMatch: process.env.GPU_ALL ? ['*.gpu.ts', '*.spec.ts'] : '*.gpu.ts',
  timeout: 5 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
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
