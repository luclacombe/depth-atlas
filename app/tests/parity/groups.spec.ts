// The relief, tone and fourier groups through the real renderer (engine.md §4.2, §4.3): derived in the worker from
// fixture a's GroupFields, uploaded (R32F, RG32F, two RGBA32F) and bound. No look reads them yet, so
// `requireFields` makes depth declare them; depth does not sample them, so its picture must not change.
import { expect, test } from '@playwright/test';
import { invoke, openParity } from './page';

test('relief, tone and fourier derive in the worker, upload and bind', async ({ page }) => {
  await openParity(page);
  const before = await invoke(page, 'render', 'a', 'depth', 'sunset');
  const groups = ['relief', 'tone', 'fourier'] as const;
  await invoke(page, 'requireFields', 'depth', [...groups]);
  await expect(invoke(page, 'draw', 'a', 'depth', 'sunset')).rejects.toThrow(
    /depth needs relief, tone, fourier/,
  );
  for (const g of groups) {
    const t0 = Date.now();
    await invoke(page, 'addFields', g);
    console.log(`addFields ${g}: ${Date.now() - t0} ms (worker + upload, headless Chromium)`);
    expect(await invoke(page, 'hasFields', g)).toBe(true);
    expect(await invoke(page, 'glError'), `${g} uploads cleanly`).toBe(0);
  }
  await invoke(page, 'draw', 'a', 'depth', 'sunset');
  expect(await invoke(page, 'glError')).toBe(0);
  expect(await invoke(page, 'exportPNG'), 'same picture with the groups bound').toBe(before);
});
