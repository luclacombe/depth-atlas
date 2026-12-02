// M8 on ?dev=looks (docs/spec/engine.md §4.4, §6.5): every field view, and compose checked against its equation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Rgba } from '../lib/png';
import { bitmap, diff, drawn, shot } from './page';

const VIEWS = ['depth', 'eq', 'mask', 'normals', 'edges', 'dino', 'spectrum'];
// fixture a's person mask, which T2.a holds as mask.u8 / 255 (its subject covers more than 1% of the frame)
const MASK = readFileSync(resolve(import.meta.dirname, '../../fixtures/a/mask.u8'));

test.beforeEach(({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message, 'page error').toBe(''));
});

test('every field view draws, differs from the others, and leaves the look for export', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  const button = (v: string) => page.getByTestId('views').locator(`[data-view=${v}]`);
  // group views wait for their group; the page never prepares one just to show it
  for (const v of ['edges', 'dino', 'spectrum']) await expect(button(v)).toBeDisabled();
  const look = await bitmap(page);

  // No merged look reads a group yet: make depth read all three, then prepare it through the page.
  await page.evaluate(() => window.__looksDev!.requireFields('depth', ['edges', 'dino', 'fourier']));
  await page.locator('[data-look=moire]').click();
  await drawn(page, 'moire');
  await page.locator('[data-look=depth]').click();
  await drawn(page, 'depth');
  await expect(page.getByTestId('steps')).toContainText('fields fourier');

  const shots: { view: string; img: Rgba }[] = [{ view: 'output', img: await shot(page) }];
  for (const v of VIEWS) {
    await button(v).click();
    await expect(page.getByTestId('status')).toHaveAttribute('data-view', v);
    const img = await shot(page);
    for (const s of shots) expect(diff(img, s.img), `${v} vs ${s.view}`).toBeGreaterThan(1);
    shots.push({ view: v, img });
  }
  // the render target still holds the look: export and toBitmap never give a view
  expect(diff(await bitmap(page), look)).toBe(0);
  await button('output').click();
  await expect(page.getByTestId('status')).toHaveAttribute('data-view', 'output');
  expect(diff(await shot(page), shots[0].img)).toBe(0);
});

test('the mask view is white everywhere in scene mode', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  await page.getByLabel('Whole scene').check();
  await drawn(page, 'depth');
  await page.getByTestId('views').locator('[data-view=mask]').click();
  await expect(page.getByTestId('status')).toHaveAttribute('data-view', 'mask');
  const img = await shot(page);
  let min = 255;
  const edge = 2; // the canvas border is in the element screenshot
  for (let y = edge; y < img.height - edge; y++)
    for (let x = edge; x < img.width - edge; x++)
      for (let c = 0; c < 3; c++) min = Math.min(min, img.data[(y * img.width + x) * 4 + c]);
  expect(min).toBe(255);
});

/** C = lerp(A, X, α·m) (engine.md §6.5), written out here from the spec, independently of the shader. */
function expected(a: Rgba, b: Rgba, mode: string, where: string, mix: number): Float64Array {
  const out = new Float64Array(a.width * a.height * 3);
  for (let i = 0; i < a.width * a.height; i++) {
    const [ar, ag, ab] = [0, 1, 2].map((c) => a.data[4 * i + c] / 255);
    const [br, bg, bb] = [0, 1, 2].map((c) => b.data[4 * i + c] / 255);
    let x: number[];
    if (mode === 'chroma') {
      const y = 0.299 * ar + 0.587 * ag + 0.114 * ab;
      const yb = 0.299 * br + 0.587 * bg + 0.114 * bb;
      const cb = (bb - yb) / 1.772;
      const cr = (br - yb) / 1.402;
      x = [y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb];
    } else if (mode === 'multiply') x = [ar * br, ag * bg, ab * bb];
    else x = [br, bg, bb];
    const mask = MASK[i] / 255;
    const m = where === 'all' ? 1 : where === 'subject' ? mask : 1 - mask;
    const t = mix * m;
    [ar, ag, ab].forEach((av, c) => {
      const xc = Math.min(1, Math.max(0, x[c]));
      out[3 * i + c] = 255 * (av + (xc - av) * t);
    });
  }
  return out;
}

test('compose: C matches its equation for every mode and where (fixture a, v0 looks)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  await page.evaluate(async () => {
    const e = window.__looksDev!.engine!;
    await e.prepare('moire', () => {});
    await e.prepare('bands', () => {});
  });
  const mix = 0.7;
  let a: Rgba | undefined;
  let b: Rgba | undefined;
  for (const mode of ['chroma', 'multiply', 'over'])
    for (const where of ['all', 'subject', 'background']) {
      await page.evaluate(
        (blend) =>
          window.__looksDev!.engine!.render2(
            { look: 'moire', params: {} },
            { look: 'bands', params: {} },
            blend,
          ),
        { mode, where, mix },
      );
      a ??= await bitmap(page, 'a');
      b ??= await bitmap(page, 'b');
      const c = await bitmap(page);
      const want = expected(a, b, mode, where, mix);
      let worst = 0;
      let moved = 0; // how far C gets from A: the blend must do something
      for (let i = 0; i < c.width * c.height; i++)
        for (let k = 0; k < 3; k++) {
          worst = Math.max(worst, Math.abs(c.data[4 * i + k] - want[3 * i + k]));
          moved = Math.max(moved, Math.abs(c.data[4 * i + k] - a.data[4 * i + k]));
        }
      console.log(`compose ${mode} ${where}: max error ${worst.toFixed(2)} levels, max |C - A| ${moved}`);
      expect(worst, `${mode} ${where}: max error in 8-bit levels`).toBeLessThanOrEqual(2);
      expect(moved, `${mode} ${where}: C differs from A`).toBeGreaterThan(10);
    }
  // the layers are the looks themselves: A alone is what render(moire) draws
  await page.evaluate(() => window.__looksDev!.engine!.render('moire', {}));
  expect(diff(await bitmap(page), a!)).toBe(0);
  await expect(page.evaluate(() => window.__looksDev!.png('a'))).rejects.toThrow(/not a render2/);
});

test('compose through the page: B prepared, tiles drawn, a blend change redraws', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  await page.locator('[data-look=moire]').click();
  await drawn(page, 'moire');
  const alone = await shot(page);
  await page.getByLabel('Compose with look B').check();
  await page.getByLabel('Look B', { exact: true }).selectOption('bands');
  await drawn(page, 'moire');
  await expect(page.getByTestId('status')).toContainText('moire + bands');
  const chroma = await shot(page);
  expect(diff(chroma, alone)).toBeGreaterThan(2);
  await page.getByLabel('Blend mode').selectOption('over');
  await expect.poll(async () => diff(await shot(page), chroma)).toBeGreaterThan(2);
  const tile = await page.getByLabel('Layer B').screenshot();
  expect(tile.length).toBeGreaterThan(1000);
});

test('a compose comes back after a context loss; views draw nothing while it is lost', async ({ page }) => {
  await page.goto('/?dev=looks&fixture=a');
  await drawn(page, 'depth');
  const blend = { mode: 'chroma', where: 'subject', mix: 0.6 };
  await page.evaluate(async (b) => {
    const e = window.__looksDev!.engine!;
    await e.prepare('moire', () => {});
    await e.prepare('bands', () => {});
    e.render2({ look: 'moire', params: {} }, { look: 'bands', params: {} }, b);
  }, blend);
  const before = { a: await bitmap(page, 'a'), c: await bitmap(page) };

  /** Loses or restores the canvas's context, waits until the renderer has handled it, and asks for a view. */
  const context = (what: 'lose' | 'restore') =>
    page.evaluate(async (w) => {
      const canvas = document.querySelector('canvas')!;
      // a lost context returns no extensions: keep the one that lost it for the restore
      const kept = window as { loseExt?: WEBGL_lose_context };
      const ext = (kept.loseExt ??= canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
      const type = w === 'lose' ? 'webglcontextlost' : 'webglcontextrestored';
      await new Promise<void>((resolve) => {
        canvas.addEventListener(type, () => setTimeout(resolve, 0), { once: true });
        if (w === 'lose') ext.loseContext();
        else ext.restoreContext();
      });
      const e = window.__looksDev!.engine!;
      return { views: e.fieldViews(), depth: e.renderField('depth') };
    }, what);

  expect(await context('lose')).toEqual({ views: [], depth: false });
  // the restored renderer redraws the compose from its kept base fields (v0 looks read no group)
  expect(await context('restore')).toEqual({ views: ['depth', 'eq', 'mask', 'normals'], depth: true });
  expect(diff(await bitmap(page, 'a'), before.a)).toBe(0);
  expect(diff(await bitmap(page), before.c)).toBe(0);
});
