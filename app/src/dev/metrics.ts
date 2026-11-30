// Comparison metrics for the ?dev=signals page (spike ref.py): depth Pearson r inside a mask, mask IoU at 0.5.

/** Pearson correlation of a and b over the pixels where sel is true (all pixels if sel is omitted). */
export function pearson(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  sel?: ArrayLike<boolean | number>,
): number {
  let n = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++) {
    if (sel && !sel[i]) continue;
    n++;
    ma += a[i];
    mb += b[i];
  }
  if (n < 2) return NaN;
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    if (sel && !sel[i]) continue;
    const da = a[i] - ma;
    const db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : NaN;
}

/** Intersection over union of a > t and b > t. Two empty masks count as 1. */
export function iou(a: ArrayLike<number>, b: ArrayLike<number>, t = 0.5): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] > t;
    const y = b[i] > t;
    if (x && y) inter++;
    if (x || y) union++;
  }
  return union === 0 ? 1 : inter / union;
}

export const THRESHOLDS = { depthR: 0.9999, maskIoU: 0.99 } as const;
