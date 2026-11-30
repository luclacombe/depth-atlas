// End to end (docs/spec/foundation.md §5). M1: the bare app. ?fixture=a skips upload, crop and compute; the test
// renders, exports a 1024 PNG and fails on any request to a host outside the allowlist (backs the privacy claim).
// The M2 UI session extends this with effect switching, sliders, Shuffle and Copy link (ui.md §6).
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';

const PORTRAIT = resolve(import.meta.dirname, '../../../tools/portraits/plain-lindgren.jpg');

/** Hosts the app may talk to: itself, and Hugging Face for the models (CSP connect-src). */
function allowed(url: string, self: string): boolean {
  const u = new URL(url);
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  if (u.host === self) return true;
  return u.protocol === 'https:' && (u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co'));
}

/** Records every request the page and its workers make; returns the ones to non-allowed hosts. */
function watchHosts(context: BrowserContext, baseURL: string) {
  const self = new URL(baseURL).host;
  const bad: string[] = [];
  context.on('request', (r) => {
    if (!allowed(r.url(), self)) bad.push(r.url());
  });
  return bad;
}

async function exportPng(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export PNG/ }).click(),
  ]);
  const path = await download.path();
  return { name: download.suggestedFilename(), buf: await readFile(path) };
}

test('fixture a: renders the sunset moiré and exports a 1024 PNG, no foreign hosts', async ({
  page,
  context,
  baseURL,
}) => {
  const bad = watchHosts(context, baseURL!);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?fixture=a');

  const preview = page.getByTestId('preview');
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview).toHaveAttribute('aria-label', /Moiré, Sunset/);

  const { name, buf } = await exportPng(page);
  expect(name).toBe('portrait-lab-moire-sunset.png');
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const png = decodePng(buf);
  expect([png.width, png.height]).toEqual([1024, 1024]);
  // Not blank: the sunset moiré has dark background and bright ink.
  const levels = new Set<number>();
  for (let i = 0; i < png.data.length; i += 4 * 97) levels.add(png.data[i]);
  expect(levels.size).toBeGreaterThan(20);

  expect(errors).toEqual([]);
  expect(bad, 'requests to hosts outside the allowlist').toEqual([]);
});

test('fixture a: survives a WebGL context loss', async ({ page }) => {
  await page.goto('/?fixture=a');
  await expect(page.getByTestId('preview')).toBeVisible({ timeout: 30_000 });
  const before = decodePng((await exportPng(page)).buf);

  await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid=preview]')!;
    const ext = c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    // Restoring is allowed only once the lost event's dispatch has finished: wait a task, not a microtask.
    await new Promise<void>((r) => {
      c.addEventListener('webglcontextlost', () => setTimeout(r, 0), { once: true });
      ext.loseContext();
    });
    await new Promise<void>((r) => {
      c.addEventListener('webglcontextrestored', () => setTimeout(r, 0), { once: true });
      ext.restoreContext();
    });
  });

  const after = decodePng((await exportPng(page)).buf);
  expect([after.width, after.height]).toEqual([1024, 1024]);
  expect(Buffer.from(after.data).equals(Buffer.from(before.data))).toBe(true);
});

test('start screen: upload a photo, crop screen appears, back to start', async ({
  page,
  context,
  baseURL,
}) => {
  const bad = watchHosts(context, baseURL!);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Portrait Lab' })).toBeVisible();
  await expect(page.getByText('your photo never leaves your device')).toBeVisible();
  const examples = page.getByRole('list', { name: 'Examples' }).getByRole('img');
  await expect(examples).toHaveCount(3);
  for (const img of await examples.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth)).toBe(512);
  }

  await page.getByLabel('Choose a photo').setInputFiles(PORTRAIT);
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'New photo' }).click();
  await expect(page.getByRole('heading', { name: 'Portrait Lab' })).toBeVisible();
  expect(bad).toEqual([]);
});
