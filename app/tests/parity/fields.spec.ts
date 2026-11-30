// Field groups in the renderer (engine.md §4.3): a look that reads a group throws FieldsMissing until the group is
// added; a new photo and a context loss drop every group (the base fields come back after a loss, groups do not);
// a group computed for an older photo is dropped. No look reads a group yet, so `requireFields` makes depth declare
// `edges`, and the edges field is a constant: binding the extra texture must leave depth's picture unchanged.
import { expect, test } from '@playwright/test';
import { decodePng } from '../lib/png';
import { invoke, openParity } from './page';

test('field groups: FieldsMissing until added; dropped by a context loss, a new photo and when stale', async ({
  page,
}) => {
  await openParity(page);
  const before = await invoke(page, 'render', 'a', 'depth', 'sunset');
  expect(await invoke(page, 'glError'), 'base textures T0 to T3 upload cleanly').toBe(0);

  await invoke(page, 'requireFields', 'depth', ['edges']);
  await expect(invoke(page, 'draw', 'a', 'depth', 'sunset')).rejects.toThrow(/depth needs edges/);
  await invoke(page, 'addFields', 'edges', 0.5);
  expect(await invoke(page, 'hasFields', 'edges')).toBe(true);
  expect(await invoke(page, 'glError'), 'the R32F group uploads cleanly').toBe(0);
  await invoke(page, 'draw', 'a', 'depth', 'sunset');
  expect(await invoke(page, 'exportPNG'), 'same picture with the group bound').toBe(before);

  // context loss: the base fields come back from the renderer's copies, the group does not
  await invoke(page, 'loseContext');
  expect(await invoke(page, 'hasFields', 'edges')).toBe(false);
  await expect(invoke(page, 'addFields', 'edges', 0.5), 'no group while lost').rejects.toThrow(
    /context lost/,
  );
  await invoke(page, 'restoreContext');
  expect(await invoke(page, 'hasFields', 'edges')).toBe(false);
  await expect(invoke(page, 'draw', 'a', 'depth', 'sunset')).rejects.toThrow(/depth needs edges/);
  await expect(invoke(page, 'exportPNG'), 'never an older look').rejects.toThrow(/nothing rendered/);
  await invoke(page, 'addFields', 'edges', 0.5);
  await invoke(page, 'draw', 'a', 'depth', 'sunset');
  expect(await invoke(page, 'exportPNG'), 'restored base fields, re-added group').toBe(before);

  // a new photo drops every group
  await invoke(page, 'render', 'b', 'moire', 'sunset');
  expect(await invoke(page, 'hasFields', 'edges')).toBe(false);

  // a group asked for before a new photo arrives after it: dropped, not uploaded onto the new photo
  await page.evaluate(async () => {
    const api = window.__parity as unknown as {
      addFields(g: string, fill: number): Promise<void>;
      draw(f: string, e: string, p: string): Promise<void>;
    };
    const stale = api.addFields('edges', 0.5); // posted to the worker first
    await api.draw('a', 'moire', 'sunset'); // setSignals for fixture a
    await stale;
  });
  expect(await invoke(page, 'hasFields', 'edges')).toBe(false);
});

test('a field group that fails in the worker rejects addFields and leaves the renderer working', async ({
  page,
}) => {
  await openParity(page);
  await invoke(page, 'render', 'a', 'moire', 'sunset');
  await expect(invoke(page, 'addFields', 'edges', 0.5, 5)).rejects.toThrow(
    /edges: expected \d+ values, got 5/,
  );
  expect(await invoke(page, 'hasFields', 'edges')).toBe(false);
  expect(decodePng(Buffer.from(await invoke(page, 'render', 'a', 'topo', 'mono'), 'base64')).width).toBe(
    1024,
  );
});

test('the subject mode picks the mask: scene mode draws the subject style over the whole frame', async ({
  page,
}) => {
  await openParity(page);
  const person = decodePng(Buffer.from(await invoke(page, 'render', 'a', 'depth', 'subject'), 'base64'));
  const scene = decodePng(
    Buffer.from(await invoke(page, 'render', 'a', 'depth', 'subject', {}, 'scene'), 'base64'),
  );
  let differ = 0;
  for (let i = 0; i < person.data.length; i += 4) if (person.data[i] !== scene.data[i]) differ++;
  // every background pixel (black in person mode) gets a depth value; fixture a's background is most of the frame
  expect(differ).toBeGreaterThan(0.3 * 1024 * 1024);
  expect((await invoke(page, 'stats')).subjectFallback).toBe(false);
});
