// Signals preprocessing vs the Python reference (explore/appref/signals_onnx.py; vectors from
// tools/export_test_vectors.py).
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff, type VectorCase } from '../../tests/unit/vectors';
import {
  bilinear,
  clamp01,
  normaliseDepth,
  preprocessDepth,
  preprocessEdges,
  preprocessMask,
  preprocessObject,
  rgbaToRgb,
  sigmoid,
  stretchEdges,
  toFeatures,
  toU16,
  toU8,
  type Rgb,
} from './imageops';

const DIR = resolve(import.meta.dirname, 'testdata');
const c = loadVectors(DIR, 'preprocess');
const H = c.h as number;
const W = c.w as number;
const image: Rgb = { data: Uint8ClampedArray.from(c.arrays.image), width: W, height: H };

/** Max difference in 8-bit levels after undoing (v/255 - mean)/std. */
function levels(a: Float32Array, b: Float32Array, std: readonly number[], plane: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) out.push(Math.abs(a[i] - b[i]) * std[Math.floor(i / plane)] * 255);
  return out;
}

describe('preprocessing vs Pillow (appref.signals_onnx)', () => {
  it('depth: bicubic to 42, ImageNet mean/std, NCHW', () => {
    const { data, dims } = preprocessDepth(image, 42);
    expect(dims).toEqual([1, 3, 42, 42]);
    const d = levels(data, c.arrays.depthIn, [0.229, 0.224, 0.225], 42 * 42);
    // Pillow's 22-bit fixed-point weights: at most one 8-bit level, on very few values
    expect(Math.max(...d)).toBeLessThan(1.01);
    expect(d.filter((x) => x > 0.01).length / d.length).toBeLessThan(0.01);
  });
  it('mask: shortest edge 40, multiple of 8, bilinear, mean/std 0.5', () => {
    const { data, dims } = preprocessMask(image, 40, 8);
    expect(dims).toEqual(c.mask_dims);
    expect(maxAbsDiff(data, c.arrays.maskIn)).toBeLessThan(1e-6); // bilinear is exact
  });
  it('MODNet input for a 1024 crop is 512 x 512', () => {
    const crop: Rgb = { data: new Uint8ClampedArray(1024 * 1024 * 3).fill(255), width: 1024, height: 1024 };
    const { data, dims } = preprocessMask(crop);
    expect(dims).toEqual([1, 3, 512, 512]);
    expect(data.every((v) => v === 1)).toBe(true);
  });
});

describe('postprocessing', () => {
  it('bilinear equals cv2.resize INTER_LINEAR', () => {
    expect(maxAbsDiff(bilinear(c.arrays.small, 12, 10, 41, 37), c.arrays.up)).toBeLessThan(1e-6);
  });
  it('normaliseDepth equals appref normalise (p1..p99.5, clamped)', () => {
    const { out } = normaliseDepth(Float32Array.from(c.arrays.raw));
    expect(maxAbsDiff(out, c.arrays.normalised)).toBeLessThan(1e-6);
    expect(Math.min(...out)).toBe(0);
    expect(Math.max(...out)).toBe(1);
  });
  it('a flat map normalises to 0, not NaN', () => {
    expect(normaliseDepth(new Float32Array(16).fill(3)).out.every((v) => v === 0)).toBe(true);
  });
  it('quantisation rounds (never floors), like the fixture files', () => {
    expect(Array.from(toU16(Float32Array.from([0, 0.5, 1, 1 / 131070, 2])))).toEqual([
      0, 32768, 65535, 0, 65535,
    ]);
    expect(Array.from(toU8(Float32Array.from([0, 0.5, 1, 0.002, -1])))).toEqual([0, 128, 255, 1, 0]);
  });
  it('rgbaToRgb drops alpha', () => {
    const rgb = rgbaToRgb(Uint8ClampedArray.from([1, 2, 3, 255, 4, 5, 6, 0]), 2, 1);
    expect(Array.from(rgb.data)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('M5 tasks vs appref.signals_onnx', () => {
  const rgb = (v: VectorCase, h: number, w: number): Rgb => ({
    data: Uint8ClampedArray.from(v.arrays.image),
    width: w,
    height: h,
  });

  it('edges: the crop as is, BGR minus the BGR mean; the p50..p99.5 stretch', () => {
    const v = loadVectors(DIR, 'edges');
    const { data, dims } = preprocessEdges(rgb(v, v.h as number, v.w as number));
    expect(dims).toEqual([1, 3, v.h, v.w]);
    expect(maxAbsDiff(data, v.arrays.edgesIn)).toBeLessThan(1e-4); // numpy subtracts in float32
    expect(maxAbsDiff(stretchEdges(Float32Array.from(v.arrays.raw)), v.arrays.stretched)).toBeLessThan(1e-6);
    expect(stretchEdges(new Float32Array(9).fill(0.44)).every((x) => x === 0)).toBe(true);
  });

  it('mask-object: Pillow bilinear for the 512 export, as is for the 1024 one; sigmoid, bilinear, clamp', () => {
    const v = loadVectors(DIR, 'mask_object');
    const n = v.n as number;
    const sq = rgb(v, n, n);
    const small = preprocessObject(sq, v.in_size as number);
    expect(small.dims).toEqual([1, 3, v.in_size, v.in_size]);
    // a 2.5x antialiased downscale: Pillow's fixed-point weights, at most one 8-bit level on a few values
    const d = levels(small.data, v.arrays.objectIn, [0.229, 0.224, 0.225], (v.in_size as number) ** 2);
    expect(Math.max(...d)).toBeLessThan(1.01);
    expect(d.filter((x) => x > 0.01).length / d.length).toBeLessThan(0.01);
    expect(maxAbsDiff(preprocessObject(sq, n).data, v.arrays.objectAsIs)).toBeLessThan(1e-6);
    const s = v.logits_size as number;
    const m = v.mask_size as number;
    const mask = clamp01(bilinear(sigmoid(Float32Array.from(v.arrays.logits)), s, s, m, m));
    expect(maxAbsDiff(mask, v.arrays.mask)).toBeLessThan(1e-6);
  });

  it('features: CLS token dropped, patches row-major', () => {
    const v = loadVectors(DIR, 'features');
    const g = v.grid as number;
    const d = v.dims as number;
    const f = toFeatures(Float32Array.from(v.arrays.hidden), [1, 1 + g * g, d]);
    expect([f.grid, f.dims]).toEqual([g, d]);
    expect(maxAbsDiff(f.data, v.arrays.features)).toBe(0);
    expect(() => toFeatures(new Float32Array(3 * 4), [1, 3, 4])).toThrow(/square/);
  });
});
