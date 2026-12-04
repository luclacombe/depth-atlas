// Shared steps for the e2e specs (docs/spec/ui.md §6). ?fixture=<name> makes "Try it with your photo" open the fixture: no
// file picker, no crop, no models.
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';

/** Wait until the preview has drawn the current looks (export has pixels). */
export async function rendered(page: Page) {
  const preview = page.getByTestId('preview');
  await expect(preview).toHaveAttribute('data-rendered', 'true', { timeout: 30_000 });
  return preview;
}

/** Open ?fixture=<name> (plus extra query and an optional hash), open the photo, wait until the editor has drawn. */
export async function openEditor(page: Page, hash = '', fixture = 'a', query = '') {
  await page.goto(`/?fixture=${fixture}${query}${hash}`);
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  return rendered(page);
}

/** Export through the dialog at `size` (1024 by default); returns the suggested file name and the bytes. */
export async function exportPng(page: Page, size?: 1024 | 512 | 460) {
  await page.getByRole('button', { name: /^Export( PNG)?$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export PNG' });
  await expect(dialog).toBeVisible();
  if (size) await dialog.getByRole('radio', { name: `${size} px` }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: /^Download \d+ px PNG$/ }).click(),
  ]);
  const path = await download.path();
  await expect(dialog).toBeHidden();
  return { name: download.suggestedFilename(), buf: await readFile(path) };
}

/** Drag a slider's thumb horizontally by `dx` CSS pixels with the mouse. */
export async function dragSlider(page: Page, name: string, dx: number) {
  const thumb = page.getByRole('slider', { name, exact: true });
  await thumb.scrollIntoViewIfNeeded();
  const box = (await thumb.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y);
  await page.mouse.up();
  return thumb;
}

/** Mean absolute difference between two PNG exports (0..255). */
export function meanDiff(a: Buffer, b: Buffer) {
  const x = decodePng(a).data;
  const y = decodePng(b).data;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
  return s / x.length;
}

/** Page errors, collected for an `expect(errors).toEqual([])` at the end. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
