import { describe, expect, it } from 'vitest';
import { percentile, percentileSorted } from './numeric';

// Expected values from numpy 2.5 (np.percentile, default 'linear').
describe('percentileSorted', () => {
  const a = Float64Array.from([5, 1, 3, 2, 4]).sort();
  it('matches numpy linear percentiles', () => {
    expect(percentileSorted(a, 50)).toBe(3);
    expect(percentileSorted(a, 10)).toBeCloseTo(1.4, 12);
    expect(percentileSorted(a, 99.8)).toBeCloseTo(4.992, 12);
    expect(percentileSorted(a, 0)).toBe(1);
    expect(percentileSorted(a, 100)).toBe(5);
  });
  it('handles one element and empty input', () => {
    expect(percentileSorted([7], 30)).toBe(7);
    expect(percentileSorted([], 30)).toBeNaN();
  });
  it('rounds the neighbour difference to float32 for float32 data (numpy list-q path)', () => {
    // numpy 2.5: np.percentile(np.float32([0.1, 0.7]), [30]) == 0.27999999076128
    expect(percentileSorted(Float32Array.from([0.1, 0.7]), 30, true)).toBe(0.27999999076128);
    // np.percentile(np.float32([0.1, 0.2, 0.7, 0.33]), [99.5]) == 0.6944499884545803
    expect(percentileSorted(Float32Array.from([0.1, 0.2, 0.33, 0.7]), 99.5, true)).toBe(0.6944499884545803);
  });
});

describe('percentile (selection)', () => {
  // A seeded LCG keeps the cases reproducible without a dependency.
  const random = (n: number, seed: number, levels = 0) => {
    let x = seed;
    return Float32Array.from({ length: n }, () => {
      x = (x * 1664525 + 1013904223) >>> 0;
      const v = x / 2 ** 32;
      return levels ? Math.floor(v * levels) / levels : v; // levels > 0: many ties
    });
  };
  const bySort = (a: ArrayLike<number>, q: number) => percentileSorted(Float64Array.from(a).sort(), q);

  it('equals the sorted-array percentile to the last bit', () => {
    for (const [n, seed, levels] of [
      [1, 1, 0],
      [2, 2, 0],
      [7, 3, 0],
      [1000, 4, 0],
      [4096, 5, 8], // heavy ties
      [65536, 6, 0],
    ])
      for (const q of [0, 0.5, 1, 25, 50, 99, 99.5, 100]) {
        const a = random(n, seed, levels);
        expect(percentile(a, q)).toBe(bySort(a, q));
      }
  });

  it('leaves the input untouched and handles the empty case', () => {
    const a = Float32Array.from([3, 1, 2]);
    percentile(a, 50);
    expect([...a]).toEqual([3, 1, 2]);
    expect(percentile([], 50)).toBeNaN();
  });
});
