// Real-browser run (M1 acceptance, not CI): installed Chrome, WebGPU, real models from Hugging Face.
// 1. Production build under /portrait-lab/ with the CSP: upload a public-domain portrait, get the sunset moiré,
//    export; cold (empty cache), warm in the same session, and warm after a reload (models from the browser cache).
// 2. ?dev=signals on the fixtures: depth r / mask IoU vs the Python reference for WebGPU, WASM and the forced
//    WebGPU failure (fallback to a fresh WASM worker).
// Prints one JSON line per measurement ("REAL {...}").
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';
import { DEV, PROD } from '../../playwright.real.config';

const PORTRAITS = resolve(import.meta.dirname, '../../../tools/portraits');
const report = (what: string, data: object) => console.log(`REAL ${JSON.stringify({ what, ...data })}`);

function watch(context: BrowserContext, page: Page) {
  const bad: string[] = [];
  const hosts = new Set<string>();
  const self = new URL(PROD).host;
  context.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol === 'data:' || u.protocol === 'blob:') return;
    hosts.add(u.host);
    const ok =
      u.host === self ||
      (u.protocol === 'https:' && (u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co')));
    if (!ok) bad.push(r.url());
  });
  const csp: string[] = [];
  const errors: string[] = [];
  page.on('console', (m) => {
    if (/Content.Security.Policy|Refused to/i.test(m.text())) csp.push(m.text());
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return { bad, hosts, csp, errors };
}

/** Upload, accept the default crop, wait for the editor. Returns ms from Continue to the rendered preview. */
async function photoToPreview(page: Page, file: string): Promise<number> {
  await page.getByLabel('Choose a photo').setInputFiles(resolve(PORTRAITS, file));
  const cont = page.getByRole('button', { name: 'Continue' });
  await expect(cont).toBeVisible({ timeout: 30_000 });
  const t0 = Date.now();
  await cont.click();
  const preview = page.locator('[data-testid="preview"][data-rendered="true"]');
  const failed = page.getByRole('alert');
  await expect(preview.or(failed)).toBeVisible({ timeout: 10 * 60_000 });
  if (await failed.isVisible()) throw new Error(`processing failed: ${await failed.innerText()}`);
  return Date.now() - t0;
}

async function exportPng(page: Page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('dialog')
      .getByRole('button', { name: /^Download \d+ px PNG$/ })
      .click(),
  ]);
  return { name: download.suggestedFilename(), png: decodePng(await readFile(await download.path())) };
}

test('production build: portrait -> sunset moiré -> export, cold and warm', async ({ browser }) => {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const w = watch(context, page);
  await page.goto(PROD);
  const gpu = await page.evaluate(async () => {
    const a = await navigator.gpu?.requestAdapter();
    return a
      ? {
          features: [...a.features].includes('shader-f16'),
          vendor: a.info?.vendor,
          arch: a.info?.architecture,
        }
      : null;
  });
  report('adapter', { gpu });

  const coldMs = await photoToPreview(page, 'plain-lindgren.jpg');
  const backend = await page.locator('main').getAttribute('data-backend');
  const { name, png } = await exportPng(page);
  expect(name).toBe('portrait-lab-moire-sunset.png');
  expect([png.width, png.height]).toEqual([1024, 1024]);

  await page.getByRole('button', { name: 'New photo' }).click();
  const warmMs = await photoToPreview(page, 'outdoor-fishmonger.jpg');

  await page.reload();
  const reloadMs = await photoToPreview(page, 'plain-lindgren.jpg');
  const backendAfterReload = await page.locator('main').getAttribute('data-backend');
  const heap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize,
  );

  report('prod-flow', {
    backend,
    backendAfterReload,
    coldMs,
    warmSameSessionMs: warmMs,
    warmAfterReloadMs: reloadMs,
    heapMB: heap && Math.round(heap / 1e6),
    hosts: [...w.hosts],
    csp: w.csp,
    errors: w.errors,
  });
  expect(w.csp, 'CSP violations').toEqual([]);
  expect(w.bad, 'requests to hosts outside the allowlist').toEqual([]);
  if (gpu) expect(backend).toBe('webgpu');
  await context.close();
});

test('?dev=signals on the fixtures: WebGPU, WASM and forced fallback vs the Python reference', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const runs: { q: string; fixtures: string[]; expectBackend: string; expectFallback: boolean }[] = [
    { q: '', fixtures: ['a', 'b', 'a'], expectBackend: 'webgpu', expectFallback: false },
    { q: '&backend=wasm', fixtures: ['a', 'b', 'a'], expectBackend: 'wasm', expectFallback: false },
    { q: '&fail=load', fixtures: ['a'], expectBackend: 'wasm', expectFallback: true },
    { q: '&fail=infer', fixtures: ['a'], expectBackend: 'wasm', expectFallback: true },
  ];
  const failures: string[] = [];
  for (const r of runs) {
    await page.goto(`${DEV}?dev=signals${r.q}`);
    await page.waitForFunction(() => !!window.__signalsDev);
    for (const [i, f] of r.fixtures.entries()) {
      const res = await page.evaluate((name) => window.__signalsDev!.run(name), f);
      const t = res.timings ?? {};
      report('dev-signals', {
        q: r.q || '(auto)',
        fixture: f,
        run: i,
        backend: res.backend,
        fallbacks: res.fallbacks,
        wallMs: Math.round(res.wallMs),
        depthMs: t.depthMs,
        maskMs: t.maskMs,
        loadMs: t.loadMs,
        dtypes: `${t.depthDtype}/${t.maskDtype}`,
        threads: t.numThreads,
        depthR: res.depthR,
        depthRMask: res.depthRMask,
        maskIoU: res.maskIoU,
        pass: res.pass,
        error: res.error,
      });
      if (res.error) failures.push(`${r.q} ${f}: ${res.error}`);
      else {
        if (!res.pass) failures.push(`${r.q} ${f}: r ${res.depthRMask} IoU ${res.maskIoU}`);
        if (res.backend !== r.expectBackend) failures.push(`${r.q} ${f}: backend ${res.backend}`);
        if (r.expectFallback !== res.fallbacks.length > 0)
          failures.push(`${r.q} ${f}: fallbacks ${res.fallbacks}`);
      }
    }
  }
  expect(failures).toEqual([]);
  await context.close();
});
