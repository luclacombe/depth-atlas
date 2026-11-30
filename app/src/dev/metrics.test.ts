import { describe, expect, it } from 'vitest';
import { iou, pearson } from './metrics';

describe('dev metrics', () => {
  it('pearson: 1 for an affine copy, -1 for a negated one, respects the selection', () => {
    const a = [1, 2, 3, 4, 5];
    expect(
      pearson(
        a,
        a.map((x) => 3 * x - 2),
      ),
    ).toBeCloseTo(1, 12);
    expect(
      pearson(
        a,
        a.map((x) => -x),
      ),
    ).toBeCloseTo(-1, 12);
    expect(pearson([1, 2, 3, 100], [1, 2, 3, -100], [1, 1, 1, 0])).toBeCloseTo(1, 12);
    expect(pearson([1, 1], [2, 3])).toBeNaN();
  });
  it('iou at 0.5', () => {
    expect(iou([0, 0.6, 0.9, 0.2], [0, 0.7, 0.1, 0.8])).toBeCloseTo(1 / 3, 12);
    expect(iou([0, 0], [0.1, 0.2])).toBe(1);
  });
});
