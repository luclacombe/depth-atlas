// Licence notices in the built site (M3): vite.config.ts writes licences.txt at build time with the model licences
// and every bundled npm package (main bundle, workers and the packages Tailwind compiles into the CSS); the start
// screen links to it.
import { expect, test } from '@playwright/test';

test('the start screen links to the licence notices, which cover the models and the bundled packages', async ({
  page,
}) => {
  await page.goto('./');
  const link = page.getByRole('link', { name: 'Licences and notices' });
  await expect(link).toBeVisible();
  const res = await page.request.get(new URL((await link.getAttribute('href'))!, page.url()).href);
  expect(res.status()).toBe(200);
  const text = await res.text();
  for (const model of ['onnx-community/depth-anything-v2-small', 'Xenova/modnet'])
    expect(text).toContain(`https://huggingface.co/${model}`);
  expect(text).toContain('Depth Anything V2 Small: Apache-2.0');
  expect(text).toContain('MODNet: Apache-2.0');
  // the main bundle, the signals worker (transformers.js, ONNX Runtime) and the CSS
  for (const pkg of [
    'react@',
    'react-dom@',
    '@huggingface/transformers@',
    'onnxruntime-web@',
    'tailwindcss@',
  ])
    expect(text, pkg).toMatch(new RegExp(`^${pkg.replace(/[/.]/g, '\\$&')}\\S+\\nLicense: \\S+`, 'm'));
  expect(text).not.toContain('ships no licence file');
});
