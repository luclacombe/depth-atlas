// Small numeric helpers shared by signals/ and render/ (both need numpy-compatible percentiles).

/**
 * numpy.percentile(a, [q, ...]) with the default 'linear' method, on an ascending-sorted array.
 *
 * Follows numpy 2's arithmetic so results match the Python reference to the last bit:
 * virtual index = (n - 1) * (q / 100); then numpy's `_lerp`. With a list of quantiles (what the
 * reference uses), numpy subtracts the two neighbours in the data's dtype and interpolates in float64; pass
 * `f32: true` when the data are float32 so `b - a` is rounded to float32 the same way.
 */
export function percentileSorted(sorted: ArrayLike<number>, q: number, f32 = false): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const vi = (n - 1) * (q / 100);
  let lo = Math.floor(vi);
  let hi = lo + 1;
  if (lo < 0) lo = 0;
  if (lo > n - 1) lo = n - 1;
  if (hi < 0) hi = 0;
  if (hi > n - 1) hi = n - 1;
  const t = vi - Math.floor(vi);
  const a = sorted[lo];
  const b = sorted[hi];
  const d = f32 ? Math.fround(b - a) : b - a;
  return t >= 0.5 ? b - d * (1 - t) : a + d * t;
}
