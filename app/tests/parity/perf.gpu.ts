// render() under 16 ms at 1024 for every preset (effects.md §2, §6), measured as performance.now() around
// render() plus a 1-pixel readPixels, which waits for the GPU. Real GPU only: run with tests/parity/gpu.config.ts.
import { expect, test } from '@playwright/test';
import { ALL_PRESETS, invoke, openParity } from './page';

const BUDGET_MS = 16;

test('render() is under 16 ms at 1024 for every preset', async ({ page }) => {
  await openParity(page);
  const gpu = await invoke(page, 'gpu');
  test.skip(
    /swiftshader|llvmpipe|software/i.test(gpu),
    `software rasteriser (${gpu}): timings are meaningless`,
  );
  const rows = await invoke(page, 'perf', 'b', ALL_PRESETS, 40);
  const { deriveMs, uploadMs } = await invoke(page, 'stats');
  const f = (x: number) => x.toFixed(2).padStart(6);
  const lines = [
    `GPU: ${gpu}`,
    `derive (worker) ${deriveMs?.toFixed(0)} ms, texture upload ${uploadMs?.toFixed(1)} ms`,
    `${'look'.padEnd(20)}  first  median    p95    max  (ms, render + sync, ${rows[0].iters} runs; first = compile)`,
    ...rows.map((r) =>
      [`${r.effect}/${r.preset}`.padEnd(20), f(r.firstMs), f(r.medianMs), f(r.p95Ms), f(r.maxMs)].join(' '),
    ),
  ];
  console.log(lines.join('\n'));
  test.info().annotations.push({ type: 'perf', description: lines.join('\n') });
  for (const r of rows) {
    expect(r.medianMs, `${r.effect}/${r.preset} median`).toBeLessThan(BUDGET_MS);
    expect(r.p95Ms, `${r.effect}/${r.preset} p95`).toBeLessThan(BUDGET_MS);
  }
  expect(deriveMs, 'derive budget (effects.md §1)').toBeLessThan(1500);
});
