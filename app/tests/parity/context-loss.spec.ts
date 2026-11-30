// Context loss (effects.md §2, §6): the renderer survives WEBGL_lose_context. While the context is lost render()
// does not throw and exportPNG() rejects (it never returns an older look); once restored, the renderer rebuilds
// programs and textures from its cached fields and redraws the last look it was asked for, pixel for pixel.
import { expect, test } from '@playwright/test';
import { decodePng } from '../lib/png';
import { invoke, openParity } from './page';

test('render survives a lost and restored WebGL context', async ({ page }) => {
  await openParity(page);
  const topo = decodePng(Buffer.from(await invoke(page, 'render', 'a', 'topo', 'mono'), 'base64'));
  const moire = decodePng(Buffer.from(await invoke(page, 'render', 'a', 'moire', 'sunset'), 'base64'));
  expect(Buffer.compare(Buffer.from(topo.data), Buffer.from(moire.data))).not.toBe(0);

  await invoke(page, 'loseContext');
  // asked for a different look while lost: no throw, and no stale export
  await invoke(page, 'draw', 'a', 'topo', 'mono');
  await expect(invoke(page, 'exportPNG')).rejects.toThrow(/context lost|nothing rendered/);

  await invoke(page, 'restoreContext');
  const after = decodePng(Buffer.from(await invoke(page, 'exportPNG'), 'base64'));
  expect([after.width, after.height]).toEqual([1024, 1024]);
  expect(Buffer.compare(Buffer.from(after.data), Buffer.from(topo.data)), 'restored render = topo mono').toBe(
    0,
  );

  // and it keeps working: a program compiled before the loss is rebuilt on demand
  const again = decodePng(Buffer.from(await invoke(page, 'render', 'a', 'moire', 'sunset'), 'base64'));
  expect(Buffer.compare(Buffer.from(again.data), Buffer.from(moire.data))).toBe(0);
});
