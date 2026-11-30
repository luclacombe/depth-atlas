// One-off smoke run against the deployed site (not part of any suite): node tests/real/live.mjs [url]
// THROTTLE_MBIT=50 limits the download speed (DevTools network emulation, 20 ms latency) for the cold-start check (Chrome only).
// BROWSER=webkit or BROWSER=firefox runs Playwright's own engine builds instead of installed Chrome
// (npx playwright install webkit firefox).
import { chromium, firefox, webkit } from '@playwright/test';
import { resolve } from 'node:path';

const URL_ = process.argv[2] ?? 'https://luclacombe.github.io/portrait-lab/';
const portrait = resolve(import.meta.dirname, '../../../tools/portraits/outdoor-fishmonger.jpg');
const engine = process.env.BROWSER ?? 'chrome';
const browser =
  engine === 'webkit'
    ? await webkit.launch()
    : engine === 'firefox'
      ? await firefox.launch()
      : await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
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

const mbit = Number(process.env.THROTTLE_MBIT ?? 0);
if (mbit > 0 && engine === 'chrome') {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: (mbit * 1e6) / 8,
    uploadThroughput: (10 * 1e6) / 8,
  });
}
let bytes = 0;
page.on('response', async (r) => {
  const len = Number((await r.allHeaders())['content-length'] ?? 0);
  if (len) bytes += len;
});

const t0 = Date.now();
await page.goto(URL_);
await page.getByLabel('Choose a photo').setInputFiles(portrait);
await page.getByRole('button', { name: 'Continue' }).click();
const preview = page.locator('[data-testid="preview"][data-rendered="true"]');
await preview.waitFor({ timeout: 5 * 60_000 });
const tReady = Date.now();
// Every effect tab draws on the real GPU (each compiles its own shader program).
const looks = {};
for (const tab of await page.getByRole('tablist', { name: 'Effect' }).getByRole('tab').all()) {
  await tab.click();
  await page.waitForTimeout(300);
  looks[(await tab.textContent()).trim()] =
    (await page.getByTestId('render-problem').count()) === 0 && (await preview.count()) === 1;
}
await page.getByRole('tab', { name: 'Moiré' }).click();
await page.getByRole('button', { name: 'Export', exact: true }).click();
const [dl] = await Promise.all([
  page.waitForEvent('download'),
  page
    .getByRole('dialog')
    .getByRole('button', { name: /^Download \d+ px PNG$/ })
    .click(),
]);
const path = await dl.path();
if (process.env.SAVE_PNG) await dl.saveAs(process.env.SAVE_PNG); // to compare engines by eye
const backend = await page.locator('main').getAttribute('data-backend');
console.log(
  JSON.stringify(
    {
      url: URL_,
      engine: `${engine} ${browser.version()}`,
      backend,
      coldMs: tReady - t0,
      throttleMbit: mbit || null,
      pageResponseMB: Math.round(bytes / 1e6),
      looks,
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
