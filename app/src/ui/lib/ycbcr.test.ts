import { describe, expect, it } from 'vitest';
import { splitYCbCr } from './ycbcr';

const px = (...rgb: number[]) => new Uint8ClampedArray([...rgb, 255]);

describe('splitYCbCr', () => {
  it('luma: BT.601 grey, alpha kept', () => {
    const p = px(255, 0, 0);
    splitYCbCr(p, 'luma');
    expect([...p]).toEqual([76, 76, 76, 255]);
  });

  it('chroma: grey stays mid grey; a colour keeps its hue at Y = 128', () => {
    const grey = px(30, 30, 30);
    splitYCbCr(grey, 'chroma');
    expect([...grey]).toEqual([128, 128, 128, 255]);
    const red = px(200, 40, 40);
    splitYCbCr(red, 'chroma');
    expect(red[0]).toBeGreaterThan(red[1]);
    expect(Math.round(0.299 * red[0] + 0.587 * red[1] + 0.114 * red[2])).toBeCloseTo(128, -1);
  });
});
