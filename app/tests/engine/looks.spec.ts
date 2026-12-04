// The real engine on ?dev=looks, fed by fixture signals (docs/spec/engine.md §5 Tests): every look renders and
// differs from its neighbours, presets re-render, the subject modes switch, and the route opens on its own.
import { expect, test } from '@playwright/test';
import type { Rgba } from '../lib/png';
import { bitmap, diff, drawn, shot } from './page';

test.beforeEach(({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message, 'page error').toBe(''));
});

test('?dev=looks opens without a fixture', async ({ page }) => {
  await page.goto('/?dev=looks');
  await expect(page.getByTestId('looks-dev')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveAttribute('data-state', 'idle');
});

test('every look renders on fixture a and differs from its neighbours', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth'); // the first look, once the fixture is in
  const buttons = page.getByTestId('looks').getByRole('button');
  const n = await buttons.count();
  expect(n).toBeGreaterThanOrEqual(4);
  let prev: { look: string; img: Rgba } | undefined;
  for (let i = 0; i < n; i++) {
    const look = (await buttons.nth(i).getAttribute('data-look'))!;
    await buttons.nth(i).click();
    await drawn(page, look);
    const img = await shot(page);
    if (prev) expect(diff(img, prev.img), `${look} vs ${prev.look}`).toBeGreaterThan(2);
    prev = { look, img };
  }
  await expect(page.getByTestId('steps')).toContainText('fields base');
});

test('a preset re-renders the look', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=b');
  await page.locator('[data-look=moire]').click();
  await drawn(page, 'moire');
  const sunset = await shot(page);
  await page.getByRole('button', { name: 'Mono', exact: true }).click();
  await drawn(page, 'moire');
  expect(diff(await shot(page), sunset)).toBeGreaterThan(2);
});

test('subject modes: scene re-derives, object without its model fails and person comes back at once', async ({
  page,
}) => {
  await page.goto('/?dev=looks&fixture=a');
  await page.locator('[data-look=bands]').click();
  await drawn(page, 'bands');
  const person = await shot(page);

  await page.getByLabel('Whole scene').check();
  await drawn(page, 'bands');
  await expect(page.getByTestId('steps')).toContainText('fields base');
  expect(diff(await shot(page), person), 'scene vs person').toBeGreaterThan(2);

  await page.getByLabel('Person').check();
  await drawn(page, 'bands');
  expect(diff(await shot(page), person), 'person again').toBe(0);

  // Fixture a holds no object mask (fixture c does): the run fails as a model would.
  await page.getByLabel('Object').check();
  await expect(page.getByTestId('status')).toHaveAttribute('data-state', 'error');
  await expect(page.getByTestId('status')).toContainText('ModelLoadFailed');
  // another look tries that base again and says why it cannot draw (it does not hang)
  await page.locator('[data-look=topo]').click();
  await expect(page.getByTestId('status')).toHaveAttribute('data-state', 'error');
  await expect(page.getByTestId('status')).toContainText('ModelLoadFailed');
  await page.locator('[data-look=bands]').click();
  await expect(page.getByTestId('status')).toHaveAttribute('data-state', 'error');

  // The renderer still holds person: switching back derives nothing.
  await page.getByLabel('Person').check();
  await drawn(page, 'bands');
  await expect(page.getByTestId('steps')).not.toContainText('fields base');
  expect(diff(await shot(page), person), 'person after the failed switch').toBe(0);
});

test('scene and object modes on fixture c, from its stored BiRefNet mask', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=c');
  await drawn(page, 'depth');
  await page.locator('[data-look=bands]').click();
  await drawn(page, 'bands');
  const person = await shot(page);

  await page.getByLabel('Whole scene').check();
  await drawn(page, 'bands');
  const scene = await shot(page);

  await page.getByLabel('Object').check();
  await drawn(page, 'bands');
  await expect(page.getByTestId('steps')).toContainText('mask');
  const object = await shot(page);
  expect(diff(object, scene), 'object vs scene').toBeGreaterThan(2);
  expect(diff(object, person), 'object vs person').toBeGreaterThan(0.5);
});

test('FieldsMissing before prepare, then prepare and render work', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  // No merged look reads a group yet: the test hook makes moiré read fourier (the renderer reads the same LookInfo).
  const result = await page.evaluate(async () => {
    const d = window.__looksDev!;
    const e = d.engine!;
    d.requireFields('moire', ['fourier']);
    const fails = (draw: () => void) => {
      try {
        draw();
        return 'drawn';
      } catch (err) {
        return `${(err as Error).name}: ${(err as Error).message}`;
      }
    };
    const before = fails(() => e.render('moire', {}));
    const before2 = fails(() =>
      e.render2(
        { look: 'depth', params: {} },
        { look: 'moire', params: {} },
        {
          mode: 'over',
          where: 'all',
          mix: 1,
        },
      ),
    );
    await e.prepare('moire', () => {});
    return { before, before2, after: fails(() => e.render('moire', {})), views: e.fieldViews() };
  });
  expect(result).toEqual({
    before: 'FieldsMissing: moire needs fourier',
    before2: 'FieldsMissing: moire needs fourier', // B of a compose is checked too
    after: 'drawn',
    views: ['depth', 'eq', 'mask', 'normals', 'spectrum'],
  });
});

test('a custom palette of black, mid grey and white draws as the grey palette (depth and a uRamp look)', async ({
  page,
}) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  const grey3 = { palette: 'custom', rampStart: '#000000', rampMid: '#808080', rampEnd: '#ffffff' };
  for (const look of ['depth', 'relief']) {
    const draw = (params: Record<string, unknown>) =>
      page.evaluate(
        async ([l, p]) => {
          const e = window.__looksDev!.engine!;
          await e.prepare(l, () => {});
          e.render(l, p);
        },
        [look, params] as const,
      );
    await draw({ palette: 'grey' });
    const grey = await bitmap(page);
    await draw(grey3);
    const custom = await bitmap(page);
    const d = diff(custom, grey);
    expect(d, look).toBeLessThan(1); // #808080 is 128/255, not exactly 0.5
    await draw({ palette: 'custom', rampStart: '#ff0000', rampMid: '#00ff00', rampEnd: '#0000ff' });
    expect(diff(await bitmap(page), grey), `${look}: the colours reach the shader`).toBeGreaterThan(20);
  }
});
