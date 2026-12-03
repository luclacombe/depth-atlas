// Field group `relief` (engine.md 4.2): the lab's relief_depth (round2.py). Port of explore/appref/fourier.py.
import { blur, normalsFromDs, std, TINY } from '../derive';
import { clahe16 } from './clahe';
import { fft2 } from './fft';
import type { GroupFn } from './types';

const RELIEF_K = 0.08;

/**
 * lab integrate_normals: Frankot-Chellappa, the least-squares height Z whose gradients match the normals, solved in
 * Fourier space (so periodic at the borders). The slopes are -nx / nz, with nz clipped at 0.25 so that a
 * near-vertical normal (a steep silhouette) cannot send a slope to infinity; the clip is part of the lab's look.
 */
function integrateNormals(nx: Float32Array, ny: Float32Array, nz: Float32Array, n: number): Float64Array {
  const pRe = new Float64Array(n * n);
  const qRe = new Float64Array(n * n);
  for (let i = 0; i < pRe.length; i++) {
    const z = Math.min(Math.max(nz[i], 0.25), 1);
    pRe[i] = -nx[i] / z;
    qRe[i] = -ny[i] / z;
  }
  const pIm = new Float64Array(n * n);
  const qIm = new Float64Array(n * n);
  fft2(pRe, pIm, n);
  fft2(qRe, qIm, n);
  // Z = (-i wx P - i wy Q) / (wx^2 + wy^2 + 1e-9), w = 2 pi fftfreq; reuses pRe / pIm for Z
  const w = (k: number) => (2 * Math.PI * (k < n / 2 ? k : k - n)) / n;
  for (let y = 0; y < n; y++) {
    const wy = w(y);
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const wx = w(x);
      const d = wx * wx + wy * wy + 1e-9;
      const re = (wx * pIm[i] + wy * qIm[i]) / d;
      pIm[i] = -(wx * pRe[i] + wy * qRe[i]) / d;
      pRe[i] = re;
    }
  }
  pRe[0] = 0;
  pIm[0] = 0;
  fft2(pRe, pIm, n, true);
  return pRe;
}

/**
 * lab relief_depth: the detail is the high-pass of the integrated normals, d = clip(eq + 0.08 det / std(det over
 * the subject)), then CLAHE clip 2.5. The worker keeps ds, not the whole normal map, so the normals are derived
 * from it again (the base fields' normalsFromDs).
 */
export const relief: GroupFn<'relief'> = (f) => {
  const n = f.size;
  const [nx, ny, nz] = normalsFromDs(Float64Array.from(f.ds), n);
  const z = integrateNormals(nx, ny, nz, n);
  const low = blur(z, n, 10);
  const det = new Float64Array(n * n);
  let k = 0;
  for (let i = 0; i < det.length; i++) {
    det[i] = z[i] - low[i];
    if (f.mask[i] > 0.5) k++;
  }
  const subject = new Float64Array(k);
  for (let i = 0, j = 0; i < det.length; i++) if (f.mask[i] > 0.5) subject[j++] = det[i];
  const sd = std(subject);
  const u16 = new Uint16Array(n * n);
  for (let i = 0; i < u16.length; i++) {
    const d = f.eq[i] + RELIEF_K * (Math.abs(sd) < TINY ? 0 : det[i] / sd);
    u16[i] = Math.trunc((d < 0 ? 0 : d > 1 ? 1 : d) * 65535); // truncation, as the lab's astype(uint16)
  }
  const c = clahe16(u16, n, 2.5);
  const data = new Float32Array(n * n);
  for (let i = 0; i < data.length; i++) data[i] = c[i] / 65535;
  return [{ name: 'uRelief', format: 'R32F', size: n, data }];
};
