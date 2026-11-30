// Production build in CI (foundation.md §6): the CSP is only in the build, and the dev-server tests never touch
// the model path. Here Hugging Face is stubbed with 404s (no downloads in CI), so a photo runs through the real
// signals facade up to the model fetch: that fetch (from the page's model store since M5) must reach the stub,
// nothing may go to another host, no CSP violation may happen, and the failure must surface as an error the user
// can act on.
// The page's <meta> CSP does not reach the signals worker (a worker loaded from a URL takes its policy from
// response headers), so the worker enforces its own allowlist, the app's origin only (it gets model bytes from the
// page); the test checks it from inside the live worker.
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const PORTRAIT = resolve(import.meta.dirname, '../../../tools/portraits/plain-lindgren.jpg');
const HF = /^https:\/\/(huggingface\.co|[a-z0-9.-]+\.hf\.co)\//;

test('CSP holds, only allowed hosts, a model failure is shown and Cancel returns to the crop', async ({
  page,
  context,
  baseURL,
}) => {
  const appHost = new URL(baseURL!).host;
  const hf: string[] = [];
  const foreign: string[] = [];
  const csp: string[] = [];
  // Hold the stubbed model responses until the in-worker check below has run.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await context.route(HF, async (route) => {
    hf.push(route.request().url());
    await held;
    await route.fulfill({ status: 404, body: 'stubbed in tests' });
  });
  // Any other host: record and abort, so a failing guard never sends a real request.
  await context.route(
    (url) => url.host !== appHost && !HF.test(url.href),
    (route) => {
      foreign.push(route.request().url());
      return route.abort();
    },
  );
  await context.addInitScript(() =>
    self.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`),
    ),
  );
  page.on('console', (m) => {
    if (/CSP violation|Content.Security.Policy|Refused to/i.test(m.text())) csp.push(m.text());
  });

  await page.goto('./');
  const meta = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(meta).toContain("connect-src 'self' https://huggingface.co https://*.hf.co");
  await expect(page.getByRole('heading', { name: 'Depth Atlas' })).toBeVisible();

  await page.getByLabel('Choose a photo').setInputFiles(PORTRAIT);
  const signalsWorker = page.waitForEvent('worker', (w) => !w.url().includes('derive'));
  await page.getByRole('button', { name: 'Continue' }).click();
  const worker = await signalsWorker;
  await expect
    .poll(() => hf.length, { message: 'the model store never reached Hugging Face' })
    .toBeGreaterThan(0);
  for (const url of [
    'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm',
    'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx',
  ]) {
    const blocked = await worker.evaluate(
      (u) =>
        fetch(u).then(
          () => 'fetched',
          (e: Error) => e.message,
        ),
      url,
    );
    expect(blocked, url).toMatch(/host allowlist/);
  }
  release();

  await expect(page.getByRole('alert')).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();

  expect(csp).toEqual([]);
  expect(foreign, 'requests to hosts outside the allowlist').toEqual([]);
});

test('Cancel during the model download returns to the crop at once', async ({ page, context }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let hits = 0;
  await context.route(HF, async (route) => {
    hits++;
    await held; // the download never finishes while the test runs
    await route.fulfill({ status: 404, body: 'stubbed in tests' });
  });
  await page.goto('./');
  await page.getByLabel('Choose a photo').setInputFiles(PORTRAIT);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => hits).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 2_000 });
  release();
});
