// ?cli=1 is routed (M5 U1 skeleton). Unit P2 owns this folder and replaces this with the CLI smoke tests
// (docs/spec/local.md §12).
import { expect, test } from '@playwright/test';

test('?cli=1 opens the CLI page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?cli=1');
  await expect(page.getByTestId('cli-page')).toBeVisible();
  expect(errors).toEqual([]);
});
