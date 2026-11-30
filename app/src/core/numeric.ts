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

/**
 * numpy.percentile(a, q) ('linear') without sorting: a quickselect finds the k-th smallest value, then a scan finds
 * the next one up, which is all the interpolation reads. About 10x faster than a sort on a 1024 x 1024 field
 * (`spikes/m5-derive`). Copies `a`, so the caller's data stay untouched.
 */
export function percentile(a: ArrayLike<number>, q: number): number {
  const s = Float64Array.from(a);
  const n = s.length;
  if (n === 0) return NaN;
  const k = Math.min(Math.floor((n - 1) * (q / 100)), n - 1);
  const swap = (i: number, j: number) => {
    const t = s[i];
    s[i] = s[j];
    s[j] = t;
  };
  let l = 0;
  let r = n - 1;
  while (r > l) {
    // Hoare partition around the median of three
    const m = (l + r) >> 1;
    if (s[m] < s[l]) swap(m, l);
    if (s[r] < s[l]) swap(r, l);
    if (s[r] < s[m]) swap(r, m);
    const pivot = s[m];
    let i = l;
    let j = r;
    while (i <= j) {
      while (s[i] < pivot) i++;
      while (s[j] > pivot) j--;
      if (i <= j) {
        swap(i, j);
        i++;
        j--;
      }
    }
    if (k <= j) r = j;
    else if (k >= i) l = i;
    else break;
  }
  // s[k] is the k-th smallest; everything after k is >= it, so the next value up is their minimum
  let next = s[k];
  if (k + 1 < n) {
    next = Infinity;
    for (let i = k + 1; i < n; i++) if (s[i] < next) next = s[i];
  }
  // a sparse view of the sorted array: percentileSorted only reads indices k and k + 1
  return percentileSorted({ length: n, [k]: s[k], [k + 1]: next }, q);
}
