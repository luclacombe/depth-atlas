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

test('export right after a loss, before the webglcontextlost event, rejects instead of a blank PNG', async ({
  page,
}) => {
  await openParity(page);
  await invoke(page, 'draw', 'b', 'moire', 'sunset'); // rendered, not read back yet
  const res = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')!;
    let evented = false;
    const lostEvent = new Promise((r) =>
      canvas.addEventListener('webglcontextlost', () => r((evented = true)), { once: true }),
    );
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    const eventedBefore = evented;
    const api = window.__parity as unknown as { exportPNG(): Promise<string> };
    const outcome = await api.exportPNG().then(
      () => 'resolved',
      (e: Error) => e.message,
    );
    await lostEvent;
    return { eventedBefore, outcome };
  });
  expect(res.eventedBefore, 'the event must still be pending, or this tests nothing').toBe(false);
  expect(res.outcome).toMatch(/context lost/);
  await invoke(page, 'restoreContext');
  expect(decodePng(Buffer.from(await invoke(page, 'exportPNG'), 'base64')).width).toBe(1024);
});
