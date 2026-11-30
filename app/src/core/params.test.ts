import { describe, expect, it } from 'vitest';
import { EFFECTS, MOIRE, TOPO } from '@/effects/meta';
import { decodeParams, defaultParams, encodeParams, isActive, resolveParams, validateParams } from './params';

describe('resolveParams', () => {
  it('defaults <- preset <- overrides', () => {
    const p = resolveParams(MOIRE, 'mono', { lambda: 7 });
    expect(p.inkMode).toBe('solid');
    expect(p.ink0).toBe('#e6edf3');
    expect(p.lambda).toBe(7);
    expect(p.Ks).toBe(11);
    expect(Object.keys(p).sort()).toEqual(MOIRE.params.map((x) => x.id).sort());
  });
  it('no preset or an unknown one gives the default look', () => {
    expect(resolveParams(MOIRE)).toEqual(defaultParams(MOIRE));
    expect(resolveParams(MOIRE, 'nope')).toEqual(defaultParams(MOIRE));
  });
  it('clamps numbers and drops unknown keys and bad values', () => {
    const p = resolveParams(MOIRE, undefined, {
      lambda: 99,
      Ks: -5,
      kd: Number.NaN,
      style: 'nope',
      ink0: 'red',
      bogus: 1,
    });
    expect(p.lambda).toBe(10);
    expect(p.Ks).toBe(4);
    expect(p.kd).toBe(0.12);
    expect(p.style).toBe('classic');
    expect(p.ink0).toBe('#c2366e');
    expect('bogus' in p).toBe(false);
  });
  it('lower-cases colours', () => {
    expect(validateParams(MOIRE, { bg: '#ABCDEF' })).toEqual({ bg: '#abcdef' });
  });
  it('checks kinds strictly', () => {
    expect(validateParams(MOIRE, { lambda: '5', inkMode: 3 })).toEqual({});
    expect(validateParams(MOIRE, null)).toEqual({});
    expect(validateParams(MOIRE, [1, 2])).toEqual({});
  });
});

describe('when', () => {
  it('follows the controlling param', () => {
    const angle = MOIRE.params.find((p) => p.id === 'angle')!;
    expect(isActive(angle, resolveParams(MOIRE))).toBe(true);
    expect(isActive(angle, resolveParams(MOIRE, 'radial'))).toBe(false);
    const gain = TOPO.params.find((p) => p.id === 'gain')!;
    expect(isActive(gain, resolveParams(TOPO, 'mono'))).toBe(false);
    expect(isActive(gain, resolveParams(TOPO, 'accent'))).toBe(true);
  });
});

describe('URL hash', () => {
  it('round-trips every preset of every effect', () => {
    for (const info of EFFECTS) {
      for (const preset of info.presets) {
        const params = resolveParams(info, preset.id);
        const hash = encodeParams(info.id, params);
        expect(hash).toMatch(/^e=[a-z]+&p=[A-Za-z0-9_-]+$/);
        expect(decodeParams('#' + hash, EFFECTS)).toEqual({ effect: info.id, params });
      }
    }
  });
  it('round-trips non-ASCII-safe values and edits', () => {
    const params = { ...resolveParams(MOIRE), lambda: 3.3, angle: -45, bg: '#ffffff' };
    expect(decodeParams(encodeParams('moire', params), EFFECTS)?.params).toEqual(params);
  });
  it('validates what it decodes', () => {
    const evil = encodeParams('moire', { lambda: 1e9, bogus: 'x', ink0: 'javascript:' });
    expect(decodeParams(evil, EFFECTS)).toEqual({
      effect: 'moire',
      params: { ...defaultParams(MOIRE), lambda: 10 },
    });
  });
  it('rejects unknown effects and survives garbage', () => {
    expect(decodeParams('e=nope&p=e30', EFFECTS)).toBeNull();
    expect(decodeParams('', EFFECTS)).toBeNull();
    expect(decodeParams('e=topo&p=%%%', EFFECTS)).toEqual({ effect: 'topo', params: defaultParams(TOPO) });
    expect(decodeParams('e=topo', EFFECTS)).toEqual({ effect: 'topo', params: defaultParams(TOPO) });
  });
});
