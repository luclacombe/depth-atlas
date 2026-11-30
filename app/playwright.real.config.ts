// Real-browser run (not CI): installed Chrome with WebGPU on this machine, real model downloads from Hugging Face.
//   npm run test:real
// Two servers: the production build under /portrait-lab/ (as on GitHub Pages, with the CSP) for the user flow,
// and the dev server (`--mode test`, serves fixtures) for the ?dev=signals fixture checks.
import { defineConfig } from '@playwright/test';

export const PROD = 'http://localhost:4174/portrait-lab/';
export const DEV = 'http://localhost:5175/';

export default defineConfig({
  testDir: 'tests/real',
  timeout: 15 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    headless: true,
    launchOptions: {
      args: [
        '--enable-unsafe-webgpu',
        '--enable-features=WebGPUDeveloperFeatures',
        '--enable-precise-memory-info',
      ],
    },
  },
  webServer: [
    {
      command: 'npx vite build && npx vite preview --port 4174 --strictPort',
      url: PROD,
      env: { BASE_PATH: '/portrait-lab/' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: 'npx vite --mode test --port 5175 --strictPort',
      url: DEV,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
