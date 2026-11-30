// DINO field group and its helpers vs the Python reference (vectors from explore/appref/vectors_dino.py).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff, type VectorCase } from '../../../tests/unit/vectors';
import { decodeF16 } from '@/core/fixtures';
import { derive } from '../derive';
import { BLOCKS, dino } from './dino';
import { boxFilter, guidedFilter, makeGuide } from './guided';
import { principalAxes, symmetricEigen } from './linalg';
import { resizeArea, resizeCubic } from './resize';
import type { GroupFields, GroupTexture } from './types';

const DIR = resolve(import.meta.dirname, '../testdata/dino');
const FIXTURE_A = resolve(import.meta.dirname, '../../../fixtures/a');
const load = (name: string) => loadVectors(DIR, name);
const num = (c: VectorCase, key: string) => c[key] as number;

/** Mean absolute difference. */
function mae(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** Max absolute difference relative to the reference's largest magnitude. */
function relDiff(a: ArrayLike<number>, ref: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < ref.length; i++) m = Math.max(m, Math.abs(ref[i]));
  return maxAbsDiff(a, ref) / m;
}

/** |cos| between rows j of two k x dims arrays. */
function absCos(a: ArrayLike<number>, b: ArrayLike<number>, dims: number, j: number): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = j * dims; i < (j + 1) * dims; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return Math.abs(ab) / Math.sqrt(aa * bb);
}

/** The vectors module's integer-hash test image (rebuilt here instead of shipped). */
function testImage(n: number): Float32Array {
  const a = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let v = Math.fround(((x * 7919 + y * 104729) % 1013) / 1013);
      if (
        y >= Math.floor((n * 3) / 10) &&
        y < Math.floor((n * 7) / 10) &&
        x >= Math.floor(n / 5) &&
        x < Math.floor((n * 4) / 5)
      ) {
        v = Math.fround(v + 0.5);
      }
      a[y * n + x] = v;
    }
  }
  return a;
}

describe('cv2 resizes', () => {
  const c = load('resize');
  const A = c.arrays;
  it('INTER_CUBIC up (5 x 7 -> 19 x 23, 37 -> 256)', () => {
    expect(maxAbsDiff(resizeCubic(A.small, 7, 5, 23, 19), A.cubicSmall)).toBeLessThan(1e-6);
    // values up to about 40, so the 1e-6 holds relative to the largest value (float32 rounding)
    expect(relDiff(resizeCubic(A.patches, 37, 37, 256, 256), A.cubicPatches)).toBeLessThan(1e-6);
  });
  it('INTER_AREA down at non-integer ratios (97 x 101 -> 37 x 48, 1024 -> 37, 1024 -> 48)', () => {
    expect(maxAbsDiff(resizeArea(A.mid, 101, 97, 48, 37), A.areaMid)).toBeLessThan(1e-6);
    const big = testImage(1024);
    expect(maxAbsDiff(resizeArea(big, 1024, 1024, 37, 37), A.area37)).toBeLessThan(1e-6);
    expect(maxAbsDiff(resizeArea(big, 1024, 1024, 48, 48), A.area48)).toBeLessThan(1e-6);
  });
  it('INTER_AREA refuses what it does not port', () => {
    expect(() => resizeArea(new Float32Array(64 * 64), 64, 64, 32, 32)).toThrow();
    expect(() => resizeArea(new Float32Array(16), 4, 4, 6, 6)).toThrow();
  });
});

describe('box and guided filters', () => {
  const A = load('box').arrays;
  it('cv2.blur 17 x 17, reflect-101 (incl. an image smaller than the window)', () => {
    expect(maxAbsDiff(boxFilter(A.a, 40, 33, 8), A.boxA)).toBeLessThan(1e-6);
    expect(maxAbsDiff(boxFilter(A.tiny, 10, 6, 8), A.boxTiny)).toBeLessThan(1e-6);
  });
  it('guided filter r 8, eps 1e-3', () => {
    const g = makeGuide(A.I, 64, 8, 1e-3);
    expect(relDiff(guidedFilter(g, A.p), A.guided)).toBeLessThan(1e-6);
  });
});

describe('symmetric eigen (numpy eigh, sign rule)', () => {
  const c = load('eigen');
  const A = c.arrays;
  const n = num(c, 'n');
  for (const name of ['A', 'B']) {
    it(`matrix ${name}${name === 'B' ? ' (close eigenvalues)' : ''}`, () => {
      const { values, vectors } = symmetricEigen(A[name], n);
      const want = A[name + 'Values'];
      for (let j = 0; j < n; j++) expect(values[j]).toBeCloseTo(want[j], 5);
      // the sign rule makes the vectors equal, not just parallel
      expect(maxAbsDiff(vectors, A[name + 'Vectors'])).toBeLessThan(1e-5);
    });
  }
  it('principal axes of selected rows', () => {
    const dims = num(c, 'dims');
    const sel = Uint8Array.from(A.sel);
    const { mean, axes, variances } = principalAxes(A.X, dims, sel, 6);
    expect(maxAbsDiff(mean, A.mean)).toBeLessThan(1e-5);
    expect(maxAbsDiff(axes, A.axes)).toBeLessThan(1e-5);
    for (let j = 0; j < 6; j++) expect(variances[j] / A.variances[j]).toBeCloseTo(1, 6);
  });
});

function channel(t: GroupTexture, c: number, idx?: ArrayLike<number>): Float32Array {
  const len = idx ? idx.length : t.size * t.size;
  return Float32Array.from({ length: len }, (_, i) => t.data[(idx ? idx[i] : i) * 4 + c]);
}

/** Every output channel vs the reference (at the sampled pixels `idx` if given; uBlocks whole): MAE < 1e-4 (the
 * U4c gate) and a looser max. Returns the worst MAE. */
function compareGroup(out: GroupTexture[], c: VectorCase, idx?: ArrayLike<number>): number {
  expect(out.map((t) => [t.name, t.format, t.size])).toEqual([
    ['uD0', 'RGBA32F', num(c, 'n')],
    ['uD1', 'RGBA32F', num(c, 'n')],
    ['uBlocks', 'RGBA32F', BLOCKS],
  ]);
  let worst = 0;
  for (const t of out) {
    const want = c.arrays[t.name];
    for (let ch = 0; ch < 4; ch++) {
      const got = channel(t, ch, t.name === 'uBlocks' ? undefined : idx);
      const ref = Float32Array.from({ length: got.length }, (_, i) => want[i * 4 + ch]);
      const m = mae(got, ref);
      worst = Math.max(worst, m);
      expect(m, `${t.name}[${ch}] MAE`).toBeLessThan(1e-4);
      expect(maxAbsDiff(got, ref), `${t.name}[${ch}] max`).toBeLessThan(1e-2);
    }
  }
  return worst;
}

function synthFields(c: VectorCase): GroupFields {
  const n = num(c, 'n');
  const zero = new Float32Array(n * n);
  return { size: n, lum: c.arrays.lum, eq: c.arrays.eq, mask: c.arrays.mask, nx: zero, ds: zero };
}

describe('dino group (synthetic 64 x 64, 9 x 9 x 16 features)', () => {
  for (const name of ['synthetic', 'scene', 'flat', 'tiny']) {
    it(name, () => {
      const c = load(name);
      const feats = { grid: num(c, 'grid'), dims: num(c, 'dims'), data: c.arrays.feats };
      const out = dino(synthFields(c), feats);
      compareGroup(out, c);
      if (name === 'flat')
        for (const t of out.slice(0, 2)) expect(channel(t, 0).every((v) => v === 0)).toBe(true);
      for (const t of out) expect(t.data.every(Number.isFinite)).toBe(true);
    });
  }
});

describe('dino group input checks', () => {
  it('refuses non-finite features', () => {
    const c = load('synthetic');
    const data = Float32Array.from(c.arrays.feats);
    data[5] = Infinity;
    expect(() => dino(synthFields(c), { grid: 9, dims: 16, data })).toThrow(/not finite/);
  });
});

// Fixture a's features.f16 (U3a); the vectors record which features they were made from.
describe('dino group (fixture a, 1024, 37 x 37 x 384, 4096 sampled pixels)', () => {
  it('matches the reference: axes, sampled fields, blocks', () => {
    const c = load('fixture_a');
    const buf = readFileSync(`${FIXTURE_A}/features.f16`);
    const n = 1024;
    const data = decodeF16(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    let sum = 0;
    for (const v of data) sum += v;
    expect(sum, 'vectors are stale: rerun tools/export_test_vectors.py dino').toBeCloseTo(
      num(c, 'featuresSum'),
      1,
    );

    const png = PNG.sync.read(readFileSync(`${FIXTURE_A}/image.png`));
    const dBuf = readFileSync(`${FIXTURE_A}/depth.u16`);
    const mBuf = readFileSync(`${FIXTURE_A}/mask.u8`);
    const depth = Float32Array.from({ length: n * n }, (_, i) => dBuf.readUInt16LE(2 * i) / 65535);
    const mask = Float32Array.from(mBuf, (v) => v / 255);
    const f = derive({ size: n, image: new Uint8ClampedArray(png.data), depth, mask });

    const feats = { grid: num(c, 'grid'), dims: num(c, 'dims'), data };
    const t0 = performance.now();
    const out = dino(f, feats);
    console.log(`dino group 1024: ${(performance.now() - t0).toFixed(0)} ms (node)`);

    // The axes, recomputed the way dino() does, against numpy's eigh: |cos| > 0.999999 for all six.
    const sel = Uint8Array.from(resizeArea(f.mask, n, n, 37, 37), (v) => (v > 0.5 ? 1 : 0));
    expect(sel.reduce((a, b) => a + b, 0)).toBe(num(c, 'selected'));
    const { axes } = principalAxes(data, feats.dims, sel, 6);
    for (let j = 0; j < 6; j++)
      expect(absCos(axes, c.arrays.axes, feats.dims, j), `axis ${j}`).toBeGreaterThan(0.999999);
    // and the sign rule makes them point the same way
    expect(maxAbsDiff(axes, c.arrays.axes)).toBeLessThan(1e-4);

    const worst = compareGroup(out, c, c.arrays.index);
    console.log(`dino group fixture a: worst channel MAE ${worst.toExponential(2)}`);
  });
});
