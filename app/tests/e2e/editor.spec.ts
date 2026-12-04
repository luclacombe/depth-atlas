// Editor end to end on ?fixture=a (docs/spec/ui.md §6). Every look draws; pixel accuracy per preset is the parity
// suite's job (tests/parity), here we check the wiring: looks, presets, field tabs, params, randomise, the download
// question, the first run, export and the phone layout.
import { expect, test, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';
import { dragSlider, exportPng, meanDiff, openEditor, rendered, watchErrors } from './helpers';

const rail = (page: Page) => page.getByRole('navigation', { name: 'Looks' });
const preview = (page: Page) => page.getByTestId('preview');

test('every look draws from the rail; presets switch with the chip and the label follows', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await openEditor(page);
  const rows = await rail(page).locator('[data-look]').all();
  expect(rows.length).toBeGreaterThan(20);
  for (const row of rows) {
    await row.click();
    const label = (await row.innerText()).trim();
    const first = await page.locator('[aria-label$=" presets"] button').first().innerText();
    await expect(preview(page)).toHaveAttribute('aria-label', `Preview: ${label} · ${first}, the look`);
    await rendered(page);
    await expect(page.getByTestId('preview-overlay')).toHaveCount(0);
  }
  await rail(page).locator('[data-look="moire"]').click();
  const chips = page.getByRole('group', { name: 'Moiré presets' });
  for (const chip of await chips.getByRole('button').all()) {
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(preview(page)).toHaveAttribute(
      'aria-label',
      `Preview: Moiré · ${await chip.innerText()}, the look`,
    );
    await rendered(page);
  }
  expect(errors).toEqual([]);
});

test('field tabs show each field with its source; the image tab shows the crop', async ({ page }) => {
  await openEditor(page);
  const tabs = page.getByRole('tablist', { name: 'Field shown' });
  await expect(tabs.getByRole('tab')).toHaveText(['output', 'image', 'depth', 'eq', 'mask', 'normals']);
  await tabs.getByRole('tab', { name: 'depth' }).click();
  await expect(tabs.getByRole('tab', { name: 'depth' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('caption')).toHaveText('depth: Depth Anything V2 Small');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('caption')).toHaveText(/^eq: /);
  // a look with a group adds its tab
  await rail(page).locator('[data-look="dino"]').click();
  await rendered(page);
  await expect(tabs.getByRole('tab', { name: 'dino' })).toBeVisible();
  await tabs.getByRole('tab', { name: 'output' }).click();
  await expect(page.getByTestId('caption')).toHaveText('output: Features, Default');
});

test('a slider drag redraws live and marks the look edited; Reset returns to the preset', async ({
  page,
}) => {
  await openEditor(page);
  const before = await exportPng(page);
  await expect(page.getByTestId('edited')).toHaveCount(0);
  const thumb = await dragSlider(page, 'Wavelength', 60);
  await expect(page.getByTestId('edited')).toBeVisible();
  expect(Number(await thumb.getAttribute('aria-valuenow'))).toBeGreaterThan(5);
  const after = await exportPng(page);
  expect(after.name).toBe('depth-atlas-moire-custom.png');
  expect(meanDiff(before.buf, after.buf)).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByTestId('edited')).toHaveCount(0);
  expect(meanDiff(before.buf, (await exportPng(page)).buf)).toBe(0);
});

test('Randomise shows its seed and stays in range; the same seed draws the same params', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Randomise' }).click();
  const seed = page.getByRole('textbox', { name: /Seed/ });
  await expect(seed).toHaveValue(/^\d{4}$/);
  const drawn = await seed.inputValue();
  const values = async () =>
    Promise.all(
      (await page.getByRole('slider').all()).map(async (s) => ({
        now: Number(await s.getAttribute('aria-valuenow')),
        min: Number(await s.getAttribute('aria-valuemin')),
        max: Number(await s.getAttribute('aria-valuemax')),
      })),
    );
  const first = await values();
  for (const v of first) expect(v.now >= v.min && v.now <= v.max).toBe(true);
  await page.getByRole('button', { name: 'Reset' }).click();
  await seed.fill(drawn);
  await seed.press('Enter');
  expect(await values()).toEqual(first);
});

test('a v0 link (e, p, s) opens the same look, params and mode', async ({ page }) => {
  // v0 wrote every param; here one differs from Topo's first preset, so the look opens edited
  const p = Buffer.from(JSON.stringify({ n: 30 })).toString('base64url');
  await openEditor(page, `#e=topo&p=${p}&s=scene`);
  await expect(preview(page)).toHaveAttribute('aria-label', 'Preview: Topo · custom, the look');
  await expect(page.getByRole('radio', { name: 'Whole photo' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('edited')).toBeVisible();
});

test('the address bar follows the editor; a reload restores the look', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('group', { name: 'Moiré presets' }).getByRole('button', { name: 'Mono' }).click();
  await dragSlider(page, 'Wavelength', -40);
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#e=moire&p=.*&pr=mono/);
  const wavelength = await page.getByRole('slider', { name: 'Wavelength' }).getAttribute('aria-valuenow');
  // the address bar is written 400 ms after the last change: wait for the dragged value itself, not only the preset
  await expect
    .poll(() =>
      page.evaluate(() => {
        const p = new URLSearchParams(location.hash.slice(1)).get('p') ?? '';
        const json = atob(p.replace(/-/g, '+').replace(/_/g, '/'));
        return String((JSON.parse(json || '{}') as { lambda?: number }).lambda);
      }),
    )
    .toBe(wavelength);
  await page.reload();
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  await rendered(page);
  await expect(page.getByRole('slider', { name: 'Wavelength' })).toHaveAttribute(
    'aria-valuenow',
    wavelength!,
  );
  await expect(page.getByTestId('edited')).toBeVisible();
});

test('Export downloads a 1024 x 1024 PNG by default, and 512 when chosen', async ({ page }) => {
  await openEditor(page);
  const big = await exportPng(page);
  expect(big.name).toBe('depth-atlas-moire-sunset.png');
  expect([decodePng(big.buf).width, decodePng(big.buf).height]).toEqual([1024, 1024]);
  const small = await exportPng(page, 512);
  expect(decodePng(small.buf).width).toBe(512);
});

test('hold to compare shows the crop', async ({ page }) => {
  await openEditor(page);
  const hold = page.getByRole('button', { name: 'Hold to compare' });
  await hold.focus();
  await page.keyboard.down('Space');
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.up('Space');
  await expect(hold).toHaveAttribute('aria-pressed', 'false');
});

test('a web-optional model: the download question in the preview; Cancel goes back, Download draws', async ({
  page,
}) => {
  await openEditor(page, '', 'a', '&models=none');
  const features = rail(page).locator('[data-look="dino"]');
  await expect(features).toContainText('downloads a model first');
  await features.click();
  const overlay = page.getByTestId('preview-overlay');
  await expect(overlay).toContainText('Download DINOv2-small (44.4 MB, Apache-2.0)?');
  await overlay.getByRole('button', { name: 'Cancel' }).click();
  await expect(preview(page)).toHaveAttribute('aria-label', /^Preview: Moiré/);
  await rendered(page);
  await features.click();
  await overlay.getByRole('button', { name: 'Download' }).click();
  await expect(preview(page)).toHaveAttribute('aria-label', /^Preview: Features/);
  await rendered(page);
  await expect(features).not.toContainText('downloads a model first');
});

test('a link whose look downloads a model: the editor opens at the question, then shows the steps', async ({
  page,
}) => {
  await page.goto('/?fixture=a&models=none&delay=800#e=dino');
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  const question = page.getByRole('alertdialog', { name: 'Download a model' });
  await expect(question).toContainText('Download DINOv2-small');
  const download = question.getByRole('button', { name: 'Download' });
  await expect(download).toBeFocused();
  await download.click();
  // the preparation shows in the preview (the first-run screen is gone)
  await expect(page.getByTestId('preview-overlay').getByTestId('steps')).toContainText('dino');
  await rendered(page);
  await expect(preview(page)).toHaveAttribute('aria-label', /^Preview: Features/);
});

test('first run: the step list and each field as it arrives, then the editor', async ({ page }) => {
  await page.goto('/?fixture=a&delay=1200');
  // Each field holds the square for 300 ms (FirstRun's DWELL_MS), shorter than Playwright's polling interval once it
  // has waited a while: record every label the square shows instead of polling for one.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver(() => {
      const label = document.querySelector('[data-testid="showing"]')?.textContent;
      if (label && seen.at(-1) !== label) seen.push(label);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  const steps = page.getByTestId('steps');
  await expect(steps).toBeVisible();
  await expect(steps).toContainText('depth');
  await expect(steps).toContainText('upload fields');
  await rendered(page);
  await expect(steps).toHaveCount(0);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen.slice(0, 2)).toEqual(['image', 'depth']);
  expect(seen.at(-1)).toBe('output');
});

test('the model library lists each model with its example, licence and state', async ({ page }) => {
  await page.goto('/?fixture=a');
  await page.getByRole('button', { name: 'Models' }).first().click();
  const rows = page.locator('[data-model]');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('Depth Anything V2 Small');
  await expect(rows.first()).toContainText('Apache-2.0');
  await expect(rows.first().getByTestId('state')).toHaveText('ready');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('hero-label')).toBeVisible();
});

test('360 px wide: no horizontal scroll on home, in the editor, the look sheet, recipe and export', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const noHScroll = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  await page.goto('/?fixture=a');
  await noHScroll();
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  await rendered(page);
  await noHScroll();
  await page.getByRole('button', { name: 'All parameters' }).click();
  await noHScroll();
  await page.getByRole('button', { name: /change look/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Topo', exact: true }).click();
  await expect(preview(page)).toHaveAttribute('aria-label', /^Preview: Topo/);
  await noHScroll();
  await page.getByRole('button', { name: '+ Compose' }).click();
  await rendered(page);
  await noHScroll();
  await page.getByRole('button', { name: 'Recipe' }).click();
  await expect(page.getByTestId('recipe-panel')).toBeVisible();
  await noHScroll();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await noHScroll();
});

test('phone: the preview shrinks with the scroll, stops at 55 %, grows back at the top; the canvas never resizes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  const preview = page.getByTestId('preview');
  const width = async () => (await preview.boundingBox())!.width; // includes the scale transform
  const backing = () => preview.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width);
  const before = await backing();
  expect(await width()).toBeCloseTo(390, 0);
  await page.evaluate(() => scrollTo(0, 100));
  await expect.poll(width).toBeCloseTo(290, 0);
  await page.evaluate(() => scrollTo(0, 10_000));
  await expect.poll(width).toBeCloseTo(390 * 0.55, 0);
  // stuck at the small size, a control under it is in view and takes the click
  const slider = page.getByRole('slider').first();
  await expect(slider).toBeInViewport();
  await slider.click();
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(width).toBeCloseTo(390, 0);
  expect(await backing()).toBe(before);
});
