import { describe, expect, it } from 'vitest';
import { percentileSorted } from './numeric';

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
