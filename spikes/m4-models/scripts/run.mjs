// Drive the bench page in installed Chrome (headless, real Metal WebGPU adapter) over a list of configs.
// Each config runs in a fresh page, so one failure (or a WebGPU device loss) cannot poison the next.
//
// usage: node scripts/run.mjs <configs.json> <out.json> [baseUrl]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';

const [cfgPath, outPath, base = 'http://localhost:5281/'] = process.argv.slice(2);
const configs = JSON.parse(readFileSync(cfgPath, 'utf8'));
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPUDeveloperFeatures'],
});
const ctx = await browser.newContext();
const results = [];
const ver = await (async () => {
  const p = await ctx.newPage();
  await p.goto(base);
  await p.waitForFunction(() => 'bench' in window);
  const v = await p.evaluate(async () => {
    const a = await navigator.gpu?.requestAdapter();
    return { ua: navigator.userAgent, adapter: a ? `${a.info.vendor} / ${a.info.architecture}` : null, f16: a?.features.has('shader-f16') ?? false };
  });
  await p.close();
  return v;
})();
console.log(JSON.stringify(ver));
for (const cfg of configs) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const consoleLines = [];
  if (cfg.verbose) page.on('console', (m) => consoleLines.push(m.text()));
  try {
    await page.goto(base);
    await page.waitForFunction(() => 'bench' in window);
    const r = cfg.fft
      ? await page.evaluate((c) => window.fftBench(c.n, c.reps), cfg)
      : await page.evaluate((c) => window.bench(c), cfg);
    results.push({ ...r, tag: cfg.tag ?? null });
    console.log(JSON.stringify(r));
  } catch (e) {
    const r = { model: cfg.model, file: cfg.file, ep: cfg.ep, tag: cfg.tag ?? null, error: String(e).slice(0, 400), errors };
    results.push(r);
    console.log(JSON.stringify(r));
  }
  if (cfg.verbose) writeFileSync(outPath.replace(/\.json$/, '.console.txt'), consoleLines.join('\n'));
  await page.close();
  writeFileSync(outPath, JSON.stringify({ env: ver, results }, null, 1));
}
await browser.close();
