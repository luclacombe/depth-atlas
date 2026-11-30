import { describe, expect, it } from 'vitest';
import { GH, hex, isHex } from './color';

describe('hex', () => {
  it('parses #rrggbb to 0..1 floats', () => {
    expect(hex('#000000')).toEqual([0, 0, 0]);
    expect(hex('#ffffff')).toEqual([1, 1, 1]);
    expect(hex('#0d1117')).toEqual([13 / 255, 17 / 255, 23 / 255]);
    expect(hex('#C2366E')).toEqual([194 / 255, 54 / 255, 110 / 255]);
  });
  it('rejects anything else', () => {
    for (const bad of ['', '#fff', '0d1117', '#0d111', '#0d11177', '#gggggg', 'red']) {
      expect(isHex(bad)).toBe(false);
      expect(() => hex(bad)).toThrow();
    }
  });
  it('palette constants are the GitHub dark colours', () => {
    expect(GH).toEqual({
      canvas: '#0d1117',
      subtle: '#161b22',
      border: '#30363d',
      fg: '#e6edf3',
      muted: '#7d8590',
      blue: '#58a6ff',
      purple: '#bc8cff',
      pink: '#f778ba',
      green: '#3fb950',
      orange: '#f0883e',
    });
    for (const c of Object.values(GH)) expect(isHex(c)).toBe(true);
  });
});
