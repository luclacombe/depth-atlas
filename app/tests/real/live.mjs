// One-off smoke run against the deployed site (not part of any suite): node tests/real/live.mjs [url]
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';

const URL_ = process.argv[2] ?? 'https://luclacombe.github.io/portrait-lab/';
const portrait = resolve(import.meta.dirname, '../../../tools/portraits/outdoor-fishmonger.jpg');
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-webgpu'],
});
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();
const hosts = new Set();
const errors = [];
context.on('request', (r) => {
  const u = new URL(r.url());
  if (u.protocol.startsWith('http')) hosts.add(u.host);
});
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() =>
  document.addEventListener('securitypolicyviolation', (e) =>
    console.error('CSP ' + e.violatedDirective + ' ' + e.blockedURI),
  ),
);

const t0 = Date.now();
await page.goto(URL_);
await page.getByLabel('Choose a photo').setInputFiles(portrait);
await page.getByRole('button', { name: 'Continue' }).click();
const exportBtn = page.getByRole('button', { name: /Export PNG/ });
await exportBtn.waitFor({ timeout: 5 * 60_000 });
const tReady = Date.now();
const [dl] = await Promise.all([page.waitForEvent('download'), exportBtn.click()]);
const path = await dl.path();
const backend = await page.locator('main').getAttribute('data-backend');
console.log(
  JSON.stringify(
    {
      url: URL_,
      backend,
      coldMs: tReady - t0,
      download: dl.suggestedFilename(),
      downloaded: !!path,
      hosts: [...hosts],
      errors,
    },
    null,
    1,
  ),
);
await browser.close();
