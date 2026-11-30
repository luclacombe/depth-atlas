// ?dev=looks is routed (M5 U1 skeleton). Unit U5 owns this folder and replaces this with the engine tests
// (docs/spec/engine.md §5).
import { expect, test } from '@playwright/test';

test('?dev=looks opens the looks page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?dev=looks');
  await expect(page.getByTestId('looks-dev')).toBeVisible();
  expect(errors).toEqual([]);
});
