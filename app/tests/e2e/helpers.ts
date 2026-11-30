// Shared steps for the editor e2e specs.
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

/** Open ?fixture=<name> (plus an optional hash) and wait until the editor has drawn. */
export async function openEditor(page: Page, hash = '', fixture = 'a') {
  await page.goto(`/?fixture=${fixture}${hash}`);
  const preview = page.getByTestId('preview');
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview).toHaveAttribute('data-rendered', 'true'); // drawn at least once: export has pixels
  return preview;
}

/** Export through the dialog at `size` (1024 by default); returns the suggested file name and the bytes. */
export async function exportPng(page: Page, size?: 1024 | 512 | 460) {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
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
  const thumb = page.getByRole('slider', { name });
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
