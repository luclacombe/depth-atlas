import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
for (const which of ['init', 'infer']) {
  const p = await b.newPage();
  await p.goto('http://localhost:5199/fallback.html');
  await p.waitForFunction(() => window.fallback);
  console.log(which, JSON.stringify(await p.evaluate((w) => window.fallback.run(w, 'none'), which), null, 1));
  await p.close();
}
await b.close();
