// The dino field group end to end (engine.md §4.2, §4.3): derived in the worker from fixture a's features.f16,
// uploaded as uD0 / uD1 (1024) and uBlocks (48) and bound through the real renderer. No look reads it yet, so
// `requireFields` makes depth declare `dino`; binding the extra textures must leave depth's picture unchanged.
import { expect, test } from '@playwright/test';
import { invoke, openParity } from './page';

test('dino: derived in the worker, uploaded and bound without changing the picture', async ({ page }) => {
  await openParity(page);
  const before = await invoke(page, 'render', 'a', 'depth', 'sunset');

  await invoke(page, 'requireFields', 'depth', ['dino']);
  await expect(invoke(page, 'draw', 'a', 'depth', 'sunset')).rejects.toThrow(/depth needs dino/);
  await invoke(page, 'addFields', 'dino');
  expect(await invoke(page, 'hasFields', 'dino')).toBe(true);
  expect(await invoke(page, 'glError'), 'the three RGBA32F textures upload cleanly').toBe(0);
  await invoke(page, 'draw', 'a', 'depth', 'sunset');
  expect(await invoke(page, 'glError')).toBe(0);
  expect(await invoke(page, 'exportPNG'), 'same picture with the group bound').toBe(before);

  const ms = (await invoke(page, 'stats')).groupMs?.dino;
  expect(ms).toBeGreaterThan(0);
  console.log(`dino group in the derive worker: ${ms?.toFixed(0)} ms`);
});
