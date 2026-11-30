// Derive step vs the Python reference (explore/appref/derive.py; vectors from tools/export_test_vectors.py: the v0
// cases, and T3's from explore/appref/vectors_derive.py).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff } from '../../tests/unit/vectors';
import {
  blur,
  derive,
  gaussianKernel,
  gradient,
  normalsFromDs,
  packTextures,
  lumNorm,
  rank,
  reflect,
  type Fields,
} from './derive';

const DIR = resolve(import.meta.dirname, 'testdata/derive');
const FIXTURES = resolve(import.meta.dirname, '../../fixtures');

interface Case {
  n: number;
  subject_fallback?: boolean;
  background_fallback?: boolean;
  arrays: Record<string, Float32Array>;
}

const loadCase = (name: string) => loadVectors(DIR, name) as unknown as Case;

/** Fraction of entries differing by more than tol (rank ties and percentile crossings may flip a few). */
function fracOver(a: ArrayLike<number>, b: ArrayLike<number>, tol: number): number {
  let k = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > tol) k++;
  return k / a.length;
}

function rawFromCase(c: Case, maskName = 'maskIn') {
  const n = c.n;
  const img = c.arrays.image;
  const image = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    image[4 * i] = img[3 * i];
    image[4 * i + 1] = img[3 * i + 1];
    image[4 * i + 2] = img[3 * i + 2];
    image[4 * i + 3] = 255;
  }
  return {
    size: n,
    image,
    depth: Float32Array.from(c.arrays.depth),
    mask: Float32Array.from(c.arrays[maskName]),
  };
}

// Tolerances: float32 rounding of the reference vs double accumulation here; lum/std are float32 in numpy.
const TOL: Record<string, number> = {
  ds: 1e-6,
  eq: 1e-6,
  m15: 1e-6,
  m08: 1e-6,
  mask: 0,
  lum: 1e-6,
  detail: 2e-4,
  eqBg: 1e-6,
  detBg: 2e-4,
  lumBg: 2e-5,
  nx: 1e-5,
  ny: 1e-5,
  nz: 1e-5,
};

function fieldOf(f: Fields, name: string): Float32Array {
  return (f as unknown as Record<string, Float32Array>)[name];
}

describe('blur (scipy.ndimage.gaussian_filter)', () => {
  const c = loadCase('blur');
  for (const s of [0.8, 1.5, 6, 10]) {
    it(`delta and step at sigma ${s}`, () => {
      const delta = Float64Array.from(c.arrays.delta);
      const step = Float64Array.from(c.arrays.step);
      expect(maxAbsDiff(blur(delta, c.n, s), c.arrays[`delta_${s}`])).toBeLessThan(1e-7);
      expect(maxAbsDiff(blur(step, c.n, s), c.arrays[`step_${s}`])).toBeLessThan(2e-7);
      // float32 input: float32 between passes, like scipy
      const b32 = blur(Float32Array.from(c.arrays.step), c.n, s);
      expect(b32).toBeInstanceOf(Float32Array);
      expect(maxAbsDiff(b32, c.arrays[`step32_${s}`])).toBeLessThanOrEqual(1.2e-7);
    });
  }
  it('kernel radius is int(4s + 0.5) and weights sum to 1', () => {
    for (const s of [0.8, 1.2, 1.5, 2.5, 6, 8, 10]) {
      const w = gaussianKernel(s);
      expect(w.length - 1).toBe(Math.trunc(4 * s + 0.5));
      expect(w[0] + 2 * w.slice(1).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
    }
  });
  it('reflect is d c b a | a b c d | d c b a', () => {
    expect([-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => reflect(i, 4))).toEqual([
      2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0,
    ]);
  });
});

describe('T3 lumN', () => {
  it('lumN matches appref exactly (synthetic photo, the mask plays no part)', () => {
    const c = loadCase('t3');
    expect(Array.from(derive(rawFromCase(c)).lumN)).toEqual(Array.from(c.arrays.lumN));
  });
  it('lumN matches appref exactly on fixture a', () => {
    const c = loadCase('t3_fixture_a');
    const png = PNG.sync.read(readFileSync(`${FIXTURES}/a/image.png`));
    const lum = derive({
      size: 1024,
      image: new Uint8ClampedArray(png.data),
      depth: new Float32Array(1024 * 1024),
      mask: new Float32Array(1024 * 1024),
    }).lum;
    const got = lumNorm(lum);
    expect(Array.from(c.arrays.index, (i) => got[i])).toEqual(Array.from(c.arrays.lumN));
  });
});

describe('rank, gradient, normals', () => {
  it('rank is searchsorted-left / len', () => {
    const r = rank([0, 0.1, 0.2, 0.3, 0.5, 0.9], Float64Array.from([0.1, 0.2, 0.2, 0.5]));
    expect(Array.from(r)).toEqual([0, 0, 0.25, 0.75, 0.75, 1]);
  });
  it('gradient is central inside, one-sided at the borders (np.gradient)', () => {
    const g = Float64Array.from([0, 1, 4, 9, 2, 3, 5, 8, 1, 1, 1, 1, 0, 0, 0, 7]);
    const [gy, gx] = gradient(g, 4);
    expect(Array.from(gx.slice(0, 4))).toEqual([1, 2, 4, 5]);
    expect(Array.from(gy.slice(0, 4))).toEqual([2, 2, 1, -1]);
    expect(Array.from(gy.slice(4, 8))).toEqual([0.5, 0, -1.5, -4]);
  });
  it('normals of a plane are constant, of a bump point outward (y-down)', () => {
    const n = 48;
    const a = 0.002;
    const b = -0.001;
    const plane = new Float64Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) plane[y * n + x] = a * x + b * y;
    const [nx, ny, nz] = normalsFromDs(plane, n);
    const len = Math.hypot(500 * a, 500 * b, 1);
    const i = 24 * n + 24;
    expect(nx[i]).toBeCloseTo((-500 * a) / len, 6);
    expect(ny[i]).toBeCloseTo((-500 * b) / len, 6);
    expect(nz[i]).toBeCloseTo(1 / len, 6);
    const bump = new Float64Array(n * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) bump[y * n + x] = Math.exp(-((x - 24) ** 2 + (y - 24) ** 2) / (2 * 8 ** 2));
    const [bx, by, bz] = normalsFromDs(bump, n);
    expect(bx[24 * n + 30]).toBeGreaterThan(0.1); // right of centre
    expect(by[30 * n + 24]).toBeGreaterThan(0.1); // below centre (y-down)
    expect(Math.min(...bz)).toBeGreaterThan(0);
  });
});

describe('derive vs appref (synthetic 64 x 64)', () => {
  for (const name of ['basic', 'nosubject', 'nobackground', 'flat']) {
    it(name, () => {
      const c = loadCase(name);
      const f = derive(rawFromCase(c));
      expect(f.subjectFallback).toBe(c.subject_fallback);
      expect(f.backgroundFallback).toBe(c.background_fallback);
      for (const [field, tol] of Object.entries(TOL)) {
        const d = maxAbsDiff(fieldOf(f, field), c.arrays[field]);
        expect(d, `${name}.${field}`).toBeLessThanOrEqual(tol);
      }
    });
  }
  it('subject fallback uses mask = 1 for m15, m08 and the mask texture', () => {
    const f = derive(rawFromCase(loadCase('nosubject')));
    expect(f.m15.every((v) => v === 1) && f.m08.every((v) => v === 1) && f.mask.every((v) => v === 1)).toBe(
      true,
    );
  });
  it('background fallback: eqBg = detBg = 0, lumBg = 0.5', () => {
    const f = derive(rawFromCase(loadCase('nobackground')));
    expect(
      f.eqBg.every((v) => v === 0) && f.detBg.every((v) => v === 0) && f.lumBg.every((v) => v === 0.5),
    ).toBe(true);
  });
  it('zero range and zero std give 0, never NaN', () => {
    const f = derive(rawFromCase(loadCase('flat')));
    for (const a of [f.ds, f.detail, f.detBg, f.lumBg, f.lumN]) expect(a.every((v) => v === 0)).toBe(true);
    for (const a of [f.eq, f.nx, f.ny, f.nz]) expect(a.every(Number.isFinite)).toBe(true);
  });
  it('a float32 blur of a flat region (ulp noise) is not blown up to +-1', () => {
    const n = 64;
    const depth = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) depth[i] = 0.4 + (((i * 2654435761) >>> 0) / 2 ** 32 - 0.5) * 1e-9;
    const c = loadCase('basic');
    const f = derive({ ...rawFromCase(c), depth });
    expect(Math.max(...f.detail.map(Math.abs))).toBe(0);
    expect(Math.max(...f.detBg.map(Math.abs))).toBe(0);
  });
});

describe('derive vs appref (fixture a, 1024 x 1024, 4096 sampled pixels)', () => {
  it('matches the reference fields', () => {
    const c = loadCase('fixture_a');
    const png = PNG.sync.read(readFileSync(`${FIXTURES}/a/image.png`));
    const dBuf = readFileSync(`${FIXTURES}/a/depth.u16`);
    const mBuf = readFileSync(`${FIXTURES}/a/mask.u8`);
    const n = 1024;
    const depth = new Float32Array(n * n);
    const mask = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      depth[i] = dBuf.readUInt16LE(2 * i) / 65535;
      mask[i] = mBuf[i] / 255;
    }
    const t0 = performance.now();
    const f = derive({ size: n, image: new Uint8ClampedArray(png.data), depth, mask });
    const ms = performance.now() - t0;
    console.log(`derive 1024: ${ms.toFixed(0)} ms (node)`);
    const idx = c.arrays.index;
    for (const [field, tol] of Object.entries(TOL)) {
      const got = Float32Array.from(idx, (i) => fieldOf(f, field)[i]);
      const want = c.arrays[field];
      // A handful of pixels may sit on a percentile / rank / clamp boundary; the rest must agree to tol.
      expect(fracOver(got, want, tol), `fixture a ${field}`).toBeLessThanOrEqual(0.001);
      expect(maxAbsDiff(got, want), `fixture a ${field} max`).toBeLessThan(Math.max(10 * tol, 1e-4));
    }
    const { t0: T0, t1, t2, t3 } = packTextures(f);
    expect(T0.length).toBe(n * n * 4);
    expect(t3.length).toBe(n * n * 2);
    expect([T0[4 * 7], T0[4 * 7 + 1], t1[4 * 7 + 3], t2[4 * 7 + 3], t3[2 * 7], t3[2 * 7 + 1]]).toEqual([
      f.depth[7],
      f.eq[7],
      f.lumBg[7],
      f.mask[7],
      f.lumN[7],
      f.ds[7],
    ]);
  });
});
