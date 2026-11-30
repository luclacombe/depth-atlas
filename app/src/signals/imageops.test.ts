// Signals preprocessing vs the Python reference (explore/appref/signals_onnx.py; vectors from
// tools/export_test_vectors.py).
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff } from '../../tests/unit/vectors';
import {
  bilinear,
  normaliseDepth,
  preprocessDepth,
  preprocessMask,
  rgbaToRgb,
  toU16,
  toU8,
  type Rgb,
} from './imageops';

const c = loadVectors(resolve(import.meta.dirname, 'testdata'), 'preprocess');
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
