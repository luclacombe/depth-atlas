// The browser model store through ?dev=looks in the production build (docs/spec/engine.md §7.2 Tests): a download
// and a delete with the page's own buttons, Hugging Face stubbed as in csp.spec.ts.
// CI cannot hold the real model file, so the stub serves zeros of the catalogue size for TEED (the smallest model,
// 0.2 MB) and the page's SHA-256 answers the catalogue hash for exactly those bytes. Everything else is the real
// store: the streamed fetch with its size check, the Cache API, state(), usedBytes(), onChange and remove().
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const HF = /^https:\/\/(huggingface\.co|[a-z0-9.-]+\.hf\.co)\//;
const FILES: Record<string, { bytes: number; sha256: string }> = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../src/models/files.json'), 'utf8'),
);
const TEED = Object.keys(FILES).find((url) => url.includes('/teed-onnx/'))!;
const CACHE = 'depth-atlas-models-v1';

test('a model downloads and is deleted through ?dev=looks', async ({ page, context, baseURL }) => {
  const appHost = new URL(baseURL!).host;
  const hf: string[] = [];
  const foreign: string[] = [];
  const { bytes, sha256 } = FILES[TEED];
  await context.route(HF, (route) => {
    const url = route.request().url();
    hf.push(url);
    if (url !== TEED) return route.fulfill({ status: 404, body: 'stubbed in tests' });
    return route.fulfill({
      status: 200,
      body: Buffer.alloc(bytes),
      headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' },
    });
  });
  await context.route(
    (url) => url.host !== appHost && !HF.test(url.href),
    (route) => {
      foreign.push(route.request().url());
      return route.abort();
    },
  );
  await context.addInitScript(
    ([n, hex]) => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
        const v = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data);
        if (v.byteLength === n && v.every((b) => b === 0))
          return Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)).buffer;
        return digest(algorithm, data);
      };
    },
    [bytes, sha256] as const,
  );

  await page.goto('./?dev=looks');
  // the readiness line names what the first look still needs, with sizes
  await expect(page.getByTestId('readiness')).toHaveText(
    /needs Depth Anything V2 Small, \d+\.\d MB; MODNet, \d+\.\d MB/,
  );
  const row = page.locator('[data-model=teed]');
  const state = page.getByTestId('state-teed');
  await expect(state).toHaveText('absent');
  await expect(row.getByRole('button', { name: 'Delete' })).toBeDisabled();

  await row.getByRole('button', { name: 'Download' }).click();
  await expect(state).toHaveText('ready');
  await expect(page.getByTestId('models')).toContainText('in this browser: 0.2 MB');
  const cached = () =>
    page.evaluate(async ([name, url]) => !!(await (await caches.open(name)).match(url)), [CACHE, TEED]);
  expect(await cached()).toBe(true);

  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(state).toHaveText('absent');
  await expect(page.getByTestId('models')).toContainText('in this browser: 0.0 MB');
  expect(await cached()).toBe(false);

  expect(hf, 'only the one model file was fetched').toEqual([TEED]);
  expect(foreign, 'requests to hosts outside the allowlist').toEqual([]);
});
