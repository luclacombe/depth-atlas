// FFT vs numpy.fft (vectors from explore/appref/vectors_fourier.py) and its round trip.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff } from '../../../tests/unit/vectors';
import { fft1, fft2 } from './fft';

const c = loadVectors(resolve(import.meta.dirname, '../testdata/fields'), 'fft');
const n = c.n as number;

describe('fft2', () => {
  // the vectors are float32: compare to their rounding (values up to about 100)
  it.each([false, true])('matches numpy (inverse: %s)', (inverse) => {
    const re = Float64Array.from(c.arrays.re);
    const im = Float64Array.from(c.arrays.im);
    fft2(re, im, n, inverse);
    const key = inverse ? 'ifft' : 'fft';
    expect(maxAbsDiff(re, c.arrays[`${key}Re`])).toBeLessThan(1e-5);
    expect(maxAbsDiff(im, c.arrays[`${key}Im`])).toBeLessThan(1e-5);
  });

  it('round trips at 1024 to 1e-12', () => {
    const N = 1024;
    const re = new Float64Array(N * N);
    const im = new Float64Array(N * N);
    for (let i = 0; i < re.length; i++) re[i] = Math.sin(i * 0.37) + ((i * 7919) % 13) / 13;
    const orig = re.slice();
    fft2(re, im, N);
    fft2(re, im, N, true);
    expect(maxAbsDiff(re, orig)).toBeLessThan(1e-12);
    expect(maxAbsDiff(im, new Float64Array(N * N))).toBeLessThan(1e-12);
  });

  it('gives a delta for a constant and exact zeros elsewhere', () => {
    const re = new Float64Array(8).fill(0.4);
    const im = new Float64Array(8);
    fft1(re, im);
    expect(re[0]).toBeCloseTo(3.2, 15);
    expect(Array.from(re.subarray(1))).toEqual(new Array(7).fill(0));
    expect(Array.from(im)).toEqual(new Array(8).fill(0));
  });

  it('rejects a size that is not a power of two', () => {
    expect(() => fft1(new Float64Array(12), new Float64Array(12))).toThrow(/power of two/);
  });
});
