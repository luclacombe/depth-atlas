// Editor end to end on ?fixture=a (docs/spec/ui.md §6). Pixel assertions only for moiré classic (sunset, mono,
// accent): the other shader paths land in the effects PR. Until then those looks must show the "not available
// yet" message, never a crash. TIGHTEN AFTER THE EFFECTS PR: see the `notYet` notes below.
import { expect, test, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';
import { dragSlider, exportPng, openEditor } from './helpers';

/** Looks the renderer draws today (moiré classic). Every other look may still be "not available yet". */
const DRAWN = new Set(['Moiré/Sunset', 'Moiré/Mono', 'Moiré/Accent']);

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

const problem = (page: Page) => page.getByTestId('render-problem');
const customChip = (page: Page) => page.getByTestId('custom-chip');

/** Mean absolute difference between two PNG exports (0..255). */
function meanDiff(a: Buffer, b: Buffer) {
  const x = decodePng(a).data;
  const y = decodePng(b).data;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
  return s / x.length;
}

test('switches through every effect and preset', async ({ page }) => {
  const errors = watchErrors(page);
  const preview = await openEditor(page);
  const tabs = page.getByRole('tablist', { name: 'Effect' }).getByRole('tab');
  await expect(tabs).toHaveText(['Depth', 'Moiré', 'Bands', 'Topo']);
  await expect(page.getByRole('tab', { name: 'Moiré' })).toHaveAttribute('aria-selected', 'true');

  for (const tab of await tabs.all()) {
    const effect = (await tab.textContent())!;
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const chips = page.getByRole('group', { name: `${effect} presets` }).getByRole('button');
    const n = await chips.count();
    expect(n, effect).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) {
      const chip = chips.nth(i);
      const preset = (await chip.textContent())!;
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await expect(preview).toHaveAttribute('aria-label', `Preview: ${effect}, ${preset}`);
      await expect(customChip(page)).toHaveCount(0);
      // Controls always exist, drawn or not.
      await expect(page.locator('[data-param]').first()).toBeVisible();
      if (DRAWN.has(`${effect}/${preset}`)) {
        await expect(problem(page)).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
      } else {
        // notYet: after the effects PR every look draws; replace with `expect(problem(page)).toHaveCount(0)`.
        await expect(async () => {
          const shown = await problem(page).count();
          const exportOn = await page.getByRole('button', { name: 'Export', exact: true }).isEnabled();
          expect(shown === 1 ? !exportOn : exportOn).toBe(true); // a message disables export
        }).toPass();
      }
    }
  }
  expect(errors).toEqual([]);
});

test('params hidden by `when` are never shown (moiré angle only for classic)', async ({ page }) => {
  await openEditor(page);
  await page.getByText('Advanced').click();
  await expect(page.getByRole('slider', { name: 'Angle' })).toBeVisible();
  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(page.getByRole('slider', { name: 'Angle' })).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Tilt' })).toHaveCount(0);
  await page.getByRole('button', { name: 'RGB' }).click();
  await expect(page.getByRole('slider', { name: 'Tilt' })).toBeVisible();
  await expect(page.getByLabel('Ink 1', { exact: true })).toHaveCount(0);
});

test('dragging a slider re-renders live and makes the look Custom; Reset restores it', async ({ page }) => {
  const errors = watchErrors(page);
  await openEditor(page);
  const before = (await exportPng(page)).buf;

  const thumb = await dragSlider(page, 'Wavelength', 80);
  const now = Number(await thumb.getAttribute('aria-valuenow'));
  expect(now).toBeGreaterThan(5);
  await expect(thumb).toHaveAttribute('aria-valuetext', /^\d+\.\d pixels$/);
  await expect(customChip(page)).toContainText('from Sunset');
  await expect(page.getByTestId('preview')).toHaveAttribute(
    'aria-label',
    'Preview: Moiré, Custom (from Sunset)',
  );
  const edited = await exportPng(page);
  expect(edited.name).toBe('portrait-lab-moire-custom.png');
  expect(meanDiff(before, edited.buf)).toBeGreaterThan(2);

  // keyboard steps
  await thumb.focus();
  await page.keyboard.press('Home');
  await expect(thumb).toHaveAttribute('aria-valuenow', '3');
  await page.keyboard.press('ArrowRight');
  await expect(thumb).toHaveAttribute('aria-valuenow', '3.1');

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(customChip(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sunset' })).toHaveAttribute('aria-pressed', 'true');
  const reset = await exportPng(page);
  expect(meanDiff(before, reset.buf)).toBe(0);
  expect(errors).toEqual([]);
});

test('Shuffle picks a preset and keeps every slider in range', async ({ page }) => {
  const errors = watchErrors(page);
  await openEditor(page);
  await page.getByText('Advanced').click();
  for (let i = 0; i < 5; i++) {
    await page.getByRole('button', { name: 'Shuffle' }).click();
    await expect(customChip(page)).toBeVisible();
    for (const s of await page.getByRole('slider').all()) {
      const [v, lo, hi] = await Promise.all(
        ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map(async (a) => Number(await s.getAttribute(a))),
      );
      expect(v).toBeGreaterThanOrEqual(lo);
      expect(v).toBeLessThanOrEqual(hi);
    }
  }
  expect(errors).toEqual([]);
});

test('Copy link, then opening the link restores the look', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openEditor(page);
  await page.getByRole('button', { name: 'Accent' }).click();
  await dragSlider(page, 'Wavelength', -60);
  await page.getByLabel('Ink 2', { exact: true }).fill('#3fb950');
  await page.getByLabel('Ink 2', { exact: true }).press('Enter');
  const look = await exportPng(page);
  const wavelength = await page.getByRole('slider', { name: 'Wavelength' }).getAttribute('aria-valuenow');

  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText(/Link copied/)).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\?fixture=a#e=moire&p=/);

  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.getByTestId('preview')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('preview')).toHaveAttribute(
    'aria-label',
    'Preview: Moiré, Custom (from Sunset)',
  );
  await expect(page.getByRole('slider', { name: 'Wavelength' })).toHaveAttribute(
    'aria-valuenow',
    wavelength!,
  );
  await expect(page.getByLabel('Ink 2', { exact: true })).toHaveValue('#3fb950');
  const restored = await exportPng(page);
  expect(meanDiff(look.buf, restored.buf)).toBe(0);

  // reload keeps it too (the address bar follows the look)
  await page.reload();
  await expect(page.getByRole('slider', { name: 'Wavelength' })).toHaveAttribute(
    'aria-valuenow',
    wavelength!,
    {
      timeout: 30_000,
    },
  );
});

test('the address bar follows the look; a link to a preset restores that preset', async ({ page }) => {
  await openEditor(page);
  await expect(page).toHaveURL(/#e=moire&p=/); // the default look
  const sunset = page.url();
  await page.getByRole('button', { name: 'Mono' }).click();
  await expect.poll(() => page.url()).not.toBe(sunset);
  const url = page.url();
  await page.goto('about:blank');
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Mono' })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 30_000,
  });
});

test('Export downloads a 1024 x 1024 PNG by default, and 512 when chosen', async ({ page }) => {
  await openEditor(page);
  const big = await exportPng(page);
  expect(big.name).toBe('portrait-lab-moire-sunset.png');
  const png = decodePng(big.buf);
  expect([png.width, png.height]).toEqual([1024, 1024]);
  const small = decodePng((await exportPng(page, 512)).buf);
  expect([small.width, small.height]).toEqual([512, 512]);
});

test('the avatar rail shows the look at 296, 96 and 40 px on dark and light pages', async ({ page }) => {
  await openEditor(page);
  for (const pageBg of ['dark', 'light']) {
    const rail = page.getByTestId(`rail-${pageBg}`);
    for (const size of [296, 96, 40]) {
      const c = rail.locator(`canvas[data-size="${size}"]`);
      await expect(c).toBeVisible();
      // drawn (backing store >= its CSS size) and not blank
      await expect
        .poll(() =>
          c.evaluate((el: HTMLCanvasElement) => {
            if (el.width < 40) return 0;
            const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
            const levels = new Set<number>();
            for (let i = 0; i < d.length; i += 4 * 7) levels.add(d[i]);
            return levels.size;
          }),
        )
        .toBeGreaterThan(5);
      const box = (await c.boundingBox())!;
      expect(Math.round(box.width)).toBeLessThanOrEqual(size);
    }
  }
});

test('press and hold shows the original crop', async ({ page }) => {
  await openEditor(page);
  const hold = page.getByRole('button', { name: 'Hold to compare' });
  await hold.hover();
  await page.mouse.down();
  await expect(page.getByText('Original', { exact: true })).toBeVisible();
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(page.getByText('Original', { exact: true })).toHaveCount(0);
  // keyboard: held while Space is down
  await hold.focus();
  await page.keyboard.down(' ');
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.up(' ');
  await expect(hold).toHaveAttribute('aria-pressed', 'false');
});

test('360 px wide: no horizontal scroll in the editor, with Advanced open and in the export dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const noHScroll = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  await openEditor(page);
  await noHScroll();
  for (const tab of ['Depth', 'Bands', 'Topo', 'Moiré']) {
    await page.getByRole('tab', { name: tab }).click();
    await noHScroll();
  }
  await page.getByText('Advanced').click();
  await noHScroll();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await noHScroll();
  await page.keyboard.press('Escape');
  // the preview stays in view while the controls scroll (bottom panel on phones)
  await page.mouse.wheel(0, 1200);
  const top = await page.getByTestId('preview').evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(40);
});
