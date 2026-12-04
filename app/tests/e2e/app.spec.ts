// End to end (docs/spec/foundation.md §5). ?fixture=a makes "Try it with your photo" open the fixture (no upload, crop or
// models); the test renders, exports a 1024 PNG and fails on any request to a host outside the allowlist (backs the
// privacy claim). The editor itself is in editor.spec.ts, compose and recipes in compose.spec.ts.
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { decodePng } from '../lib/png';
import { exportPng, openEditor, rendered } from './helpers';

/** One 256 px image per look (U7), so the home page has one tile per file. */
const LOOK_COUNT = readdirSync(resolve(import.meta.dirname, '../../public/looks')).filter((f) =>
  /^[a-z0-9-]+(?<!-768)\.webp$/.test(f),
).length;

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

test('fixture a: renders the sunset moiré and exports a 1024 PNG, no foreign hosts', async ({
  page,
  context,
  baseURL,
}) => {
  const bad = watchHosts(context, baseURL!);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const preview = await openEditor(page);
  await expect(preview).toHaveAttribute('aria-label', /Moiré · Sunset/);

  const { name, buf } = await exportPng(page);
  expect(name).toBe('depth-atlas-moire-sunset.png');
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

// Clay needs a field group beyond the base fields: after the loss render() throws FieldsMissing and the App prepares
// again (the one context-loss path), so the frame comes back the same.
for (const [what, hash] of [
  ['the start look', ''],
  ['a look with a field group (clay)', '#e=clay'],
] as const)
  test(`fixture a: ${what} survives a WebGL context loss`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openEditor(page, hash);
    await contextLoss(page);
    expect(errors).toEqual([]);
  });

async function contextLoss(page: Page) {
  const before = decodePng((await exportPng(page)).buf);

  await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid=preview] canvas')!;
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
}

test('home: every look on the sample photo, no download; the arrows step the slideshow', async ({
  page,
  context,
  baseURL,
}) => {
  const bad = watchHosts(context, baseURL!);
  const models: string[] = [];
  context.on('request', (r) => r.url().includes('huggingface') && models.push(r.url()));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Depth Atlas', level: 1 })).toBeVisible();
  const tiles = page.locator('#looks [data-look]');
  await expect(tiles).toHaveCount(LOOK_COUNT);
  for (const tile of await tiles.all()) {
    await tile.scrollIntoViewIfNeeded();
    const img = tile.locator('img');
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth)).toBe(256);
  }
  const label = page.getByTestId('hero-label');
  await expect(label).toHaveText('Moiré');
  // automated browsers get no autoplay (App.tsx): the slideshow waits on its arrows
  await expect(page.getByRole('button', { name: 'Play the slideshow' })).toBeVisible();
  await page.getByRole('button', { name: 'Next look' }).click();
  await expect(label).toHaveText('Bands');
  await page.getByRole('button', { name: 'Previous look' }).click();
  await page.getByRole('button', { name: 'Previous look' }).click();
  await expect(label).toHaveText('Relief');
  // relief reads the normals: the strip's middle square follows the look on screen
  await expect(page.getByRole('figure').locator('img[src*="fields/normals"]').first()).toBeVisible();

  await page.getByLabel('Choose a photo').setInputFiles(PORTRAIT);
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(label).toBeVisible();
  expect(bad).toEqual([]);
  expect(models, 'browsing downloads no model').toEqual([]);
});

test('home: "Try it with your photo" opens the look on screen; a tile opens its own look', async ({
  page,
}) => {
  await page.goto('/?fixture=a');
  await page.getByRole('button', { name: 'Next look' }).click();
  await expect(page.getByTestId('hero-label')).toHaveText('Bands');
  await page.getByRole('button', { name: 'Try it with your photo' }).click();
  await rendered(page);
  await expect(page.getByTestId('preview')).toHaveAttribute('aria-label', /^Preview: Bands/);

  await page.goto('/?fixture=a');
  await page.locator('#looks [data-look="dino"]').click();
  await rendered(page);
  await expect(page.getByTestId('preview')).toHaveAttribute('aria-label', /^Preview: Features/);
});

/** Automated browsers get no autoplay (App.tsx), so these tests pretend not to be one. */
const notAutomated = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));

test('home slideshow: plays on a fresh visit, pauses on its button', async ({ page }) => {
  await notAutomated(page);
  await page.goto('/');
  const label = page.getByTestId('hero-label');
  await expect(label).toHaveText('Moiré');
  await expect(label).not.toHaveText('Moiré', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Pause the slideshow' }).click();
  const held = await label.textContent();
  await page.waitForTimeout(2_500); // two slides' time (SLIDE_MS)
  await expect(label).toHaveText(held!);
  await expect(page.getByRole('button', { name: 'Play the slideshow' })).toBeVisible();
});

test("home slideshow: still with reduced motion, and on a link's look", async ({ page }) => {
  await notAutomated(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByTestId('hero-label')).toHaveText('Moiré');
  await expect(page.getByRole('button', { name: 'Play the slideshow' })).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#e=topo');
  await page.reload(); // a hash change alone does not reload
  await expect(page.getByTestId('hero-label')).toHaveText('Topo');
  await expect(page.getByRole('button', { name: 'Play the slideshow' })).toBeVisible();
});
