import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
const p = await b.newPage();
await p.goto('http://localhost:5199/debug.html');
await p.waitForFunction(() => window.conv);
for (const cin of [96, 99, 100, 3, 35]) {
  await p.evaluate((c) => window.conv(c, 'webgpu'), cin);
  await p.evaluate((c) => window.conv(c, 'webgpu_nchw', { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] }), cin);
}
await b.close();
