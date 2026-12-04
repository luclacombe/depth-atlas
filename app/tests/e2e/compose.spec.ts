// Compose and recipes end to end on ?fixture=a (docs/spec/ui.md §2.5, §2.7): moiré + features in chroma mode, the
// three modes, where and α; the recipe panel's forms, a copied link that reproduces the compose, paste and save.
import { expect, test, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';
import { dragSlider, exportPng, meanDiff, openEditor, rendered, watchErrors } from './helpers';

async function composeMoireFeatures(page: Page) {
  await openEditor(page);
  await page.getByRole('button', { name: '+ Compose' }).click();
  await page.getByLabel('Look B').selectOption('dino');
  await rendered(page);
}

test('moiré + features in chroma mode: A gives luma, B chroma; the modes, where and α change C', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await composeMoireFeatures(page);
  const row = page.getByTestId('compose-row');
  await expect(row.getByRole('img', { name: 'A, Moiré, luma only' })).toBeVisible();
  await expect(row.getByRole('img', { name: 'B, Features, chroma only' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'chroma' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('compose-formula')).toContainText('X = (Y(A), CbCr(B))');

  // the A tile is grey (luma only), the B tile is coloured at mid luma
  await expect
    .poll(() =>
      page.evaluate(() => {
        const px = (sel: string) => {
          const c = document.querySelector<HTMLCanvasElement>(sel)!;
          return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        };
        const a = px('[data-tile=a] canvas');
        const b = px('[data-tile=b] canvas');
        let grey = true;
        let colour = 0;
        for (let i = 0; i < a.length; i += 4 * 61) {
          if (a[i] !== a[i + 1] || a[i + 1] !== a[i + 2]) grey = false;
          colour = Math.max(colour, Math.abs(b[i] - b[i + 2]));
        }
        return grey && colour > 20;
      }),
    )
    .toBe(true);

  const chroma = await exportPng(page);
  expect(chroma.name).toBe('depth-atlas-moire-dino.png');
  await page.getByRole('radio', { name: 'multiply' }).click();
  await expect(page.getByTestId('compose-formula')).toContainText('X = A ⊙ B');
  await rendered(page);
  const multiply = await exportPng(page);
  expect(meanDiff(chroma.buf, multiply.buf)).toBeGreaterThan(1);
  await page.getByRole('radio', { name: 'over' }).click();
  await page.getByRole('radio', { name: 'all' }).click();
  await dragSlider(page, 'α mix', -200);
  await rendered(page);
  const zero = decodePng((await exportPng(page)).buf);
  expect(zero.width).toBe(1024);

  // A is editable from its tile; Single look returns to A
  await page.getByRole('button', { name: 'Edit A: Moiré' }).click();
  await expect(page.getByRole('heading', { name: 'A · Moiré' })).toBeVisible();
  await page.getByRole('button', { name: 'Single look' }).click();
  await expect(page.getByTestId('compose-row')).toHaveCount(0);
  await expect(page.getByTestId('preview')).toHaveAttribute('aria-label', /^Preview: Moiré/);
  expect(errors).toEqual([]);
});

test('the recipe link reproduces a compose exactly; the address bar carries it too', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await composeMoireFeatures(page);
  await page.getByRole('radio', { name: 'multiply' }).click();
  await dragSlider(page, 'α mix', -120);
  await rendered(page);
  const look = await exportPng(page);

  const panel = page.getByTestId('recipe-panel');
  await panel.getByRole('tab', { name: 'link' }).click();
  await panel.getByRole('button', { name: 'Copy' }).click();
  await expect(panel.getByRole('status')).toContainText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\?fixture=a#e=moire&p=.*&e2=dino&p2=.*&mix=.*&mm=multiply/);
  await panel.getByRole('tab', { name: 'cli' }).click();
  await expect(page.getByTestId('recipe-text')).toHaveText(/^npx depth-atlas render photo\.jpg --recipe '/);

  await page.goto('about:blank');
  await page.goto(link);
  await expect(
    page.getByRole('status').filter({ hasText: 'This link opens Moiré + Features' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  await rendered(page);
  await expect(page.getByRole('radio', { name: 'multiply' })).toHaveAttribute('aria-checked', 'true');
  expect(meanDiff(look.buf, (await exportPng(page)).buf)).toBe(0);
});

test('paste any form, problems named; save under a name, it shows in the rail', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Recipe' }).click();
  const panel = page.getByTestId('recipe-panel');
  await panel.getByRole('button', { name: 'Paste' }).click();
  const field = panel.getByLabel('A recipe: JSON, a link or a code');
  await field.fill('{"v":1,"subject":"person","a":{"look":"moire","params":{"lambda":"wide"}}}');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(panel.getByRole('alert')).toContainText('lambda');
  await field.fill('{"v":1,"subject":"scene","a":{"look":"topo","preset":"accent","params":{}}}');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByTestId('preview')).toHaveAttribute('aria-label', 'Preview: Topo · Accent, the look');
  await expect(page.getByRole('radio', { name: 'Whole photo' })).toHaveAttribute('aria-checked', 'true');

  await panel.getByLabel('Name of the saved recipe').fill('my topo');
  await panel.getByRole('button', { name: 'Save' }).click();
  const saved = page.getByRole('group', { name: 'Saved' });
  await expect(saved.getByRole('button', { name: 'my topo', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Looks' }).locator('[data-look="moire"]').click();
  await saved.getByRole('button', { name: 'my topo', exact: true }).click();
  await expect(page.getByTestId('preview')).toHaveAttribute('aria-label', 'Preview: Topo · Accent, the look');
});
