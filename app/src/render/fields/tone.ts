// Field group `tone` (engine.md 4.2): CLAHE of the softened luminance. Port of explore/appref/fourier.py.
import { blur } from '../derive';
import { clahe16 } from './clahe';
import type { GroupFn } from './types';

/**
 * lab _clahe01(gaussian_filter(lum, 1.0)) (round3.py, the engraving looks' lum01), float32 as the lab; CLAHE clip 2.0.
 * Second channel blur(tone, 1): the line duty of moire-engraved.
 */
export const tone: GroupFn<'tone'> = (f) => {
  const n = f.size;
  const lb = blur(f.lum, n, 1);
  const u16 = new Uint16Array(n * n);
  for (let i = 0; i < u16.length; i++) {
    const v = lb[i] < 0 ? 0 : lb[i] > 1 ? 1 : lb[i];
    u16[i] = Math.trunc(Math.fround(v * 65535)); // a float32 product in the lab
  }
  const c = clahe16(u16, n, 2.0);
  const t = new Float32Array(n * n);
  for (let i = 0; i < t.length; i++) t[i] = c[i] / 65535;
  const tb = blur(t, n, 1);
  const data = new Float32Array(2 * n * n);
  for (let i = 0; i < t.length; i++) {
    data[2 * i] = t[i];
    data[2 * i + 1] = tb[i];
  }
  return [{ name: 'uTone', format: 'RG32F', size: n, data }];
};
