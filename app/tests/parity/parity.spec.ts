// Parity tests (docs/spec/effects.md §5): the WebGL2 shaders against the Python goldens. Drives the ?parity=1 page:
// load a fixture, render, exportPNG(1024), area-downsample to 512 as the goldens were, blur sigma 0.75, then per
// channel MAE <= 3/255 and p99 <= 20/255. Every golden in fixtures/<name>/golden/index.json runs.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { areaDown2, compare, decodePng, encodePng, heatmap, type Rgba } from '../lib/png';

const FIXTURES = resolve(import.meta.dirname, '../../fixtures');
const MAE_MAX = 3;
const P99_MAX = 20;
/** One golden per shader path (effects.md §5): fixture a has all 11, b the 3 main ones. */
const SHADER_PATHS = [
  'moire__classic',
  'moire__radial',
  'moire__rgb',
  'moire__dots',
  'moire__woven',
  'bands__k3',
  'bands__k4',
  'topo__two-tone',
  'topo__ramp',
  'depth__scene',
  'depth__subject-sunset',
];

interface Golden {
  file: string;
  effect: string;
  preset: string;
  overrides: Record<string, unknown>;
  size: number;
}

const goldens = (name: string): Golden[] =>
  JSON.parse(readFileSync(`${FIXTURES}/${name}/golden/index.json`, 'utf8')) as Golden[];

async function openParity(page: Page) {
  await page.goto('/?parity=1');
  await page.waitForFunction(() => !!window.__parity);
}

async function attach(name: string, img: Rgba) {
  await test.info().attach(name, { body: encodePng(img), contentType: 'image/png' });
}

test.describe.configure({ mode: 'serial' });

// Expected coverage of the coordinate renders, computed exactly as effects.md §4.2 defines it (all values here are
// exact in float32 too, so the GPU must match to the rounding of 0.5 * 255). Pixel (j, i) averages the sub-samples
// X in {j, j + 0.5}, Y in {i, i + 0.5}; F is the bilinear lookup of the depth texels at X - 0.25.
const N = 1024;
const halfOn = (x: number) => {
  const f = x - Math.floor(x);
  return f > 0 && f < 0.5;
};
function expectedCoverage(axis: 'x' | 'y', j: number, i: number): number {
  const kb = axis === 'x' ? 0.25 : 0;
  const depth = (p: number) => (p >= N / 2 ? 1 : 0);
  const F = (X: number) => {
    const t = Math.min(Math.max(X - 0.25, 0), N - 1);
    const p0 = Math.floor(t);
    const w = t - p0;
    return kb * (depth(p0) * (1 - w) + depth(Math.min(p0 + 1, N - 1)) * w);
  };
  let c = 0;
  for (const X of [j, j + 0.5])
    for (const Y of [i, i + 0.5]) c += halfOn(Y / 4) && halfOn(Y / 4 + F(X)) ? 1 : 0;
  return c / 4;
}

for (const axis of ['y', 'x'] as const) {
  test(`coordinate test (${axis}): thin grating at a known phase`, async ({ page }) => {
    await openParity(page);
    const png = decodePng(
      Buffer.from(await page.evaluate((a) => window.__parity!.coordinate(a), axis), 'base64'),
    );
    expect([png.width, png.height]).toEqual([N, N]);
    // y: rows 0..3 = 0.5, 1, 0, 0 repeating (explore/tests/test_render.py checks the same); a y-flip or a half-pixel
    // shift breaks it. x: columns < 511 keep that pattern, columns > 512 become 0.5, 0, 0, 0, and 511/512 show
    // the ramp; an X shift of a quarter texel or an x-flip moves or mirrors the step.
    if (axis === 'x') {
      expect(expectedCoverage('x', 100, 1)).toBe(1);
      expect(expectedCoverage('x', 900, 1)).toBe(0);
    }
    const rows =
      axis === 'y' ? Array.from({ length: N }, (_, i) => i) : [0, 1, 2, 3, 4, 5, 6, 7, 1021, 1022, 1023];
    const cols = axis === 'y' ? [0, 1, 511, 1023] : Array.from({ length: N }, (_, j) => j);
    const bad: string[] = [];
    for (const i of rows)
      for (const j of cols) {
        const v = png.data[(i * N + j) * 4];
        const want = expectedCoverage(axis, j, i) * 255;
        if (Math.abs(v - want) > 1 && bad.length < 10) bad.push(`(${j},${i}) = ${v}, want ${want}`);
      }
    if (bad.length) await attach(`coordinate-${axis}-actual`, png);
    expect(bad, 'pixels off: wrong origin, flip or half-pixel shift').toEqual([]);
  });
}

test('the goldens cover every shader path (a: all, b: moiré classic, bands k3, topo two-tone)', () => {
  const stems = (f: string) => goldens(f).map((g) => g.file.replace(/\.png$/, ''));
  expect([...stems('a')].sort()).toEqual([...SHADER_PATHS].sort());
  expect(stems('b')).toEqual(['moire__classic', 'bands__k3', 'topo__two-tone']);
});

for (const fixture of ['a', 'b']) {
  for (const g of goldens(fixture)) {
    const stem = g.file.replace(/\.png$/, '');
    const title = `${fixture}: ${stem} (${g.effect}/${g.preset})`;
    test(title, async ({ page }) => {
      await openParity(page);
      const b64 = await page.evaluate(([f, e, p, o]) => window.__parity!.render(f, e, p, o), [
        fixture,
        g.effect,
        g.preset,
        g.overrides,
      ] as const);
      const ms = await page.evaluate(() => window.__parity!.renderMs());
      const full = decodePng(Buffer.from(b64, 'base64'));
      expect([full.width, full.height]).toEqual([1024, 1024]);
      const actual = areaDown2(full);
      const golden = decodePng(readFileSync(`${FIXTURES}/${fixture}/golden/${g.file}`));
      const c = compare(actual, golden);
      const fmt = (v: number[]) => v.map((x) => x.toFixed(3)).join(' / ');
      // unblurred: the largest per-pixel difference and how many pixels differ by more than 8 levels
      let rawMax = 0;
      let rawOff = 0;
      for (const d of c.diff) {
        rawMax = Math.max(rawMax, d);
        if (d > 8) rawOff++;
      }
      const line =
        `MAE ${fmt(c.mae)} (max ${MAE_MAX}), p99 ${fmt(c.p99)} (max ${P99_MAX}); ` +
        `raw max ${rawMax}, ${rawOff} px > 8; submit ${ms?.toFixed(1)} ms`;
      test.info().annotations.push({ type: 'parity', description: line });
      console.log(`parity ${title}: ${line}`);
      const ok = c.mae.every((m) => m <= MAE_MAX) && c.p99.every((p) => p <= P99_MAX);
      if (!ok) {
        await attach('actual', actual);
        await attach('golden', golden);
        await attach('diff', heatmap(c.diff, actual.width, actual.height));
      }
      expect(
        c.mae.every((m) => m <= MAE_MAX),
        `MAE per channel ${fmt(c.mae)} > ${MAE_MAX}`,
      ).toBe(true);
      expect(
        c.p99.every((p) => p <= P99_MAX),
        `p99 per channel ${fmt(c.p99)} > ${P99_MAX}`,
      ).toBe(true);
    });
  }
}
