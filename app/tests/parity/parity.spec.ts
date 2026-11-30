// Parity tests (docs/spec/effects.md §5): the WebGL2 shaders against the Python goldens. Drives the ?parity=1 page:
// load a fixture, render, exportPNG(1024), area-downsample to 512 as the goldens were, blur sigma 0.75, then per
// channel MAE and p99 of the error. Every golden of every fixture runs: golden/index.json (v0) and the families'
// index-<family>.json (looks.md §5), each golden in its subject mode (default person); the page adds the field
// groups a look reads from the fixture's model outputs. src/effects/goldens.test.ts checks that they cover every
// program variant and option.
//
// Limits (M2): the spec started at MAE 3/255 and p99 20/255. The port measures MAE <= 0.003 and p99 <= 0.1 on
// SwiftShader and on Apple M3 / Metal, while a single wrong constant (moiré kd 0.12 -> 0.10, bands form, topo
// width, ...) gives MAE 0.5-1 and p99 4-15, which the spec limits let through. So: MAE 0.25, p99 2, and at most
// 200 pixels (of 262,144) off by more than 8 levels unblurred (measured: 0-44, moiré samples on a threshold).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { areaDown2, compare, decodePng, encodePng, heatmap, type Rgba } from '../lib/png';
import { invoke, openParity, type Subject } from './page';

const FIXTURES = resolve(import.meta.dirname, '../../fixtures');
const MAE_MAX = 0.25;
const P99_MAX = 2;
const RAW_OFF_MAX = 200;

interface Golden {
  file: string;
  effect: string;
  preset: string;
  overrides: Record<string, unknown>;
  size: number;
  subject?: Subject;
}

/** Fixtures with goldens (a, b, and c once it exists), in name order. */
const fixtures = readdirSync(FIXTURES)
  .filter((f) => existsSync(`${FIXTURES}/${f}/golden`))
  .sort();

/** Every golden of a fixture: index.json, then index-<family>.json in name order. */
function goldens(name: string): Golden[] {
  const dir = `${FIXTURES}/${name}/golden`;
  return readdirSync(dir)
    .filter((f) => /^index(-[\w-]+)?\.json$/.test(f))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Golden[]);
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

test('every fixture with goldens is in the run', () => {
  expect(fixtures).toEqual(expect.arrayContaining(['a', 'b']));
});

for (const fixture of fixtures) {
  for (const g of goldens(fixture)) {
    const stem = g.file.replace(/\.png$/, '');
    const subject = g.subject ?? 'person';
    const title = `${fixture}: ${stem} (${g.effect}/${g.preset}${subject === 'person' ? '' : `, ${subject}`})`;
    test(title, async ({ page }) => {
      await openParity(page);
      const b64 = await invoke(page, 'render', fixture, g.effect, g.preset, g.overrides, subject);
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
        `raw max ${rawMax}, ${rawOff} px > 8 (max ${RAW_OFF_MAX}); submit ${ms?.toFixed(1)} ms`;
      test.info().annotations.push({ type: 'parity', description: line });
      console.log(`parity ${title}: ${line}`);
      const ok =
        c.mae.every((m) => m <= MAE_MAX) && c.p99.every((p) => p <= P99_MAX) && rawOff <= RAW_OFF_MAX;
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
      expect(rawOff, `pixels off by more than 8 levels`).toBeLessThanOrEqual(RAW_OFF_MAX);
    });
  }
}
