// Licence notices in the built site (M3): vite.config.ts writes licences.txt at build time with the model licences
// (from the model catalogue, M5) and every bundled npm package (main bundle, workers and the packages Tailwind
// compiles into the CSS); the start screen links to it.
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
  // the five catalogue models (src/models/catalogue.ts), with every repo their files come from
  for (const model of [
    'Depth Anything V2 Small: Apache-2.0',
    'MODNet: Apache-2.0',
    'BiRefNet_lite: MIT',
    'TEED: MIT',
    'DINOv2-small: Apache-2.0',
  ])
    expect(text).toContain(`- ${model}\n`);
  for (const repo of [
    'onnx-community/depth-anything-v2-small',
    'Xenova/modnet',
    'jiabins0303/birefnet-lite-1024-webgpu',
    'studioludens/birefnet-lite-512',
    'Shaboomi/teed-onnx',
    'onnx-community/dinov2-small',
  ])
    expect(text).toContain(`Files: https://huggingface.co/${repo}\n`);
  // the main bundle, the signals worker (ONNX Runtime) and the CSS
  for (const pkg of ['react@', 'react-dom@', 'onnxruntime-web@', 'tailwindcss@'])
    expect(text, pkg).toMatch(new RegExp(`^${pkg.replace(/[/.]/g, '\\$&')}\\S+\\nLicense: \\S+`, 'm'));
  expect(text).not.toContain('@huggingface/transformers'); // gone since M5: the worker runs ONNX Runtime directly
  expect(text).not.toContain('ships no licence file');
});
