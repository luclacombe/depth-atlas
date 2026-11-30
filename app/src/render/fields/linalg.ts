// Symmetric eigendecomposition and PCA for the DINO field group (docs/spec/engine.md §4.2).
//
// A full direct decomposition, not an iterative top-k method: it gives every eigenvector to near machine precision,
// where an iterative method converges slowly on components 3 to 5, whose eigenvalues are close. Householder tridiagonalisation and implicit QL
// are JAMA's public-domain `tred2` / `tql2` (from EISPACK), ported to flat row-major arrays.

export interface Eigen {
  /** Eigenvalues, descending. */
  values: Float64Array;
  /** Row j is the unit eigenvector of values[j] (n * n, row-major), sign rule applied. */
  vectors: Float64Array;
}

/** Eigen decomposition of the symmetric n x n matrix `a` (row-major; only read, not modified). */
export function symmetricEigen(a: ArrayLike<number>, n: number): Eigen {
  const V = Float64Array.from(a);
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  tred2(V, d, e, n);
  const W = transpose(V, n); // tql2 works on rows, so its rotations touch contiguous memory
  tql2(W, d, e, n);
  // tql2 sorts ascending: reverse.
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    const src = n - 1 - j;
    values[j] = d[src];
    vectors.set(W.subarray(src * n, (src + 1) * n), j * n);
    signRule(vectors.subarray(j * n, (j + 1) * n));
  }
  return { values, vectors };
}

/**
 * Sign rule (both JS and Python): flip a vector so its largest-magnitude entry (the first, on ties) is positive.
 * An eigenvector's sign is arbitrary, and a flipped sign would flip a colour channel.
 */
export function signRule(v: Float64Array): void {
  let best = 0;
  for (let i = 1; i < v.length; i++) if (Math.abs(v[i]) > Math.abs(v[best])) best = i;
  if (v[best] < 0) for (let i = 0; i < v.length; i++) v[i] = -v[i];
}

export interface Pca {
  mean: Float64Array;
  /** k * dims, row j = axis j, by decreasing variance. */
  axes: Float64Array;
  /** Sample variance along each axis. */
  variances: Float64Array;
}

/** Top-k principal axes of the rows of X (rows x dims, row-major) where `sel` is 1, in float64. */
export function principalAxes(X: ArrayLike<number>, dims: number, sel: Uint8Array, k: number): Pca {
  const rows = sel.length;
  let m = 0;
  for (let r = 0; r < rows; r++) m += sel[r];
  const mean = new Float64Array(dims);
  for (let r = 0; r < rows; r++) if (sel[r]) for (let i = 0; i < dims; i++) mean[i] += X[r * dims + i];
  for (let i = 0; i < dims; i++) mean[i] /= m;

  // Covariance C = Xc^T Xc / (m - 1): the upper triangle, then mirrored. Centred rows go four at a time, so each
  // C entry is loaded and stored once per four rows (the loop is memory bound).
  const xc = new Float64Array(m * dims);
  for (let r = 0, q = 0; r < rows; r++) {
    if (!sel[r]) continue;
    for (let i = 0; i < dims; i++) xc[q * dims + i] = X[r * dims + i] - mean[i];
    q++;
  }
  const C = new Float64Array(dims * dims);
  let q = 0;
  for (; q + 4 <= m; q += 4) {
    const r0 = q * dims;
    const r1 = r0 + dims;
    const r2 = r1 + dims;
    const r3 = r2 + dims;
    for (let i = 0; i < dims; i++) {
      const a0 = xc[r0 + i];
      const a1 = xc[r1 + i];
      const a2 = xc[r2 + i];
      const a3 = xc[r3 + i];
      const row = i * dims;
      for (let j = i; j < dims; j++) {
        C[row + j] += a0 * xc[r0 + j] + a1 * xc[r1 + j] + a2 * xc[r2 + j] + a3 * xc[r3 + j];
      }
    }
  }
  for (; q < m; q++) {
    const r0 = q * dims;
    for (let i = 0; i < dims; i++) {
      const row = i * dims;
      for (let j = i; j < dims; j++) C[row + j] += xc[r0 + i] * xc[r0 + j];
    }
  }
  const scale = 1 / Math.max(m - 1, 1);
  for (let i = 0; i < dims; i++) {
    for (let j = i; j < dims; j++) {
      C[i * dims + j] *= scale;
      C[j * dims + i] = C[i * dims + j];
    }
  }
  const { values, vectors } = symmetricEigen(C, dims);
  return { mean, axes: vectors.slice(0, k * dims), variances: values.slice(0, k) };
}

/** Householder reduction to tridiagonal form (JAMA tred2). On return V holds the transform, d the diagonal, e the
 * subdiagonal in e[1..n-1]. */
function tred2(V: Float64Array, d: Float64Array, e: Float64Array, n: number): void {
  for (let j = 0; j < n; j++) d[j] = V[(n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    // Scale to avoid under/overflow.
    let scale = 0;
    let h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) {
        d[j] = V[(i - 1) * n + j];
        V[i * n + j] = 0;
        V[j * n + i] = 0;
      }
    } else {
      // Generate the Householder vector.
      for (let k = 0; k < i; k++) {
        d[k] /= scale;
        h += d[k] * d[k];
      }
      let f = d[i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g;
      h -= f * g;
      d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      // Apply the similarity transformation to the remaining columns.
      for (let j = 0; j < i; j++) {
        f = d[j];
        V[j * n + i] = f;
        g = e[j] + V[j * n + j] * f;
        for (let k = j + 1; k <= i - 1; k++) {
          g += V[k * n + j] * d[k];
          e[k] += V[k * n + j] * f;
        }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) {
        e[j] /= h;
        f += e[j] * d[j];
      }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j];
        g = e[j];
        for (let k = j; k <= i - 1; k++) V[k * n + j] -= f * e[k] + g * d[k];
        d[j] = V[(i - 1) * n + j];
        V[i * n + j] = 0;
      }
    }
    d[i] = h;
  }
  // Accumulate the transformations.
  for (let i = 0; i < n - 1; i++) {
    V[(n - 1) * n + i] = V[i * n + i];
    V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = V[k * n + i + 1] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += V[k * n + i + 1] * V[k * n + j];
        for (let k = 0; k <= i; k++) V[k * n + j] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) {
    d[j] = V[(n - 1) * n + j];
    V[(n - 1) * n + j] = 0;
  }
  V[(n - 1) * n + n - 1] = 1;
  e[0] = 0;
}

function transpose(a: Float64Array, n: number): Float64Array {
  const t = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) t[j * n + i] = a[i * n + j];
  return t;
}

/** Implicit QL iterations on the tridiagonal (JAMA tql2): eigenvalues into d (ascending), eigenvectors into the
 * rows of W, which enters holding tred2's transform transposed (JAMA's V with rows and columns swapped). */
function tql2(W: Float64Array, d: Float64Array, e: Float64Array, n: number): void {
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0;
  let tst1 = 0;
  const eps = 2 ** -52;
  for (let l = 0; l < n; l++) {
    // Find a small subdiagonal element.
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n) {
      if (Math.abs(e[m]) <= eps * tst1) break;
      m++;
    }
    // If m === l, d[l] is already an eigenvalue; otherwise iterate.
    if (m > l) {
      do {
        // Compute the implicit shift.
        let g = d[l];
        let p = (d[l + 1] - g) / (2 * e[l]);
        let r = Math.hypot(p, 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r);
        d[l + 1] = e[l] * (p + r);
        const dl1 = d[l + 1];
        let h = g - d[l];
        for (let i = l + 2; i < n; i++) d[i] -= h;
        f += h;
        // Implicit QL transformation.
        p = d[m];
        let c = 1;
        let c2 = c;
        let c3 = c;
        const el1 = e[l + 1];
        let s = 0;
        let s2 = 0;
        for (let i = m - 1; i >= l; i--) {
          c3 = c2;
          c2 = c;
          s2 = s;
          g = c * e[i];
          h = c * p;
          r = Math.hypot(p, e[i]);
          e[i + 1] = s * r;
          s = e[i] / r;
          c = p / r;
          p = c * d[i] - s * g;
          d[i + 1] = h + s * (c * g + s * d[i]);
          // Accumulate the transformation.
          const ri = i * n;
          const rj = ri + n;
          for (let k = 0; k < n; k++) {
            h = W[rj + k];
            W[rj + k] = s * W[ri + k] + c * h;
            W[ri + k] = c * W[ri + k] - s * h;
          }
        }
        p = (-s * s2 * c3 * el1 * e[l]) / dl1;
        e[l] = s * p;
        d[l] = c * p;
        // Check for convergence.
      } while (Math.abs(e[l]) > eps * tst1);
    }
    d[l] = d[l] + f;
    e[l] = 0;
  }
  // Sort eigenvalues and vectors ascending.
  for (let i = 0; i < n - 1; i++) {
    let k = i;
    let p = d[i];
    for (let j = i + 1; j < n; j++) {
      if (d[j] < p) {
        k = j;
        p = d[j];
      }
    }
    if (k !== i) {
      d[k] = d[i];
      d[i] = p;
      for (let j = 0; j < n; j++) {
        p = W[i * n + j];
        W[i * n + j] = W[k * n + j];
        W[k * n + j] = p;
      }
    }
  }
}
