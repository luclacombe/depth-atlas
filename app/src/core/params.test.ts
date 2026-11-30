import { describe, expect, it } from 'vitest';
import { EFFECTS, MOIRE, TOPO } from '@/effects/meta';
import type { EffectInfo } from './effects';
import {
  decodeParams,
  defaultParams,
  effectiveParams,
  encodeParams,
  isActive,
  resolveParams,
  validateParams,
  validateValue,
} from './params';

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
    expect(isActive(MOIRE, angle, resolveParams(MOIRE))).toBe(true);
    expect(isActive(MOIRE, angle, resolveParams(MOIRE, 'radial'))).toBe(false);
    const gain = TOPO.params.find((p) => p.id === 'gain')!;
    expect(isActive(TOPO, gain, resolveParams(TOPO, 'mono'))).toBe(false);
    expect(isActive(TOPO, gain, resolveParams(TOPO, 'accent'))).toBe(true);
  });

  // a controls b; c needs a = x AND b = on; d needs b = on (b is hidden unless a = x)
  const CHAIN: EffectInfo = {
    id: 'depth',
    label: 'Chain',
    params: [
      {
        id: 'a',
        label: 'A',
        kind: 'select',
        options: [
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
        ],
        default: 'x',
      },
      {
        id: 'b',
        label: 'B',
        kind: 'select',
        options: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
        when: [{ param: 'a', in: ['x'] }],
      },
      {
        id: 'c',
        label: 'C',
        kind: 'number',
        min: 0,
        max: 1,
        step: 0.5,
        default: 0,
        when: [
          { param: 'a', in: ['x'] },
          { param: 'b', in: ['on'] },
        ],
      },
      {
        id: 'd',
        label: 'D',
        kind: 'number',
        min: 0,
        max: 1,
        step: 0.5,
        default: 0,
        when: [{ param: 'b', in: ['on'] }],
      },
    ],
    presets: [{ id: 'p', label: 'P', params: {} }],
  };
  const c = CHAIN.params[2];
  const d = CHAIN.params[3];

  it('several conditions must all hold', () => {
    expect(isActive(CHAIN, c, { a: 'x', b: 'on' })).toBe(true);
    expect(isActive(CHAIN, c, { a: 'x', b: 'off' })).toBe(false);
    expect(isActive(CHAIN, c, { a: 'y', b: 'on' })).toBe(false);
  });
  it('a hidden controller counts as its default', () => {
    // a = y hides b, so b reads as its default 'on' and d applies, whatever b holds
    expect(isActive(CHAIN, d, { a: 'y', b: 'off' })).toBe(true);
    expect(isActive(CHAIN, d, { a: 'x', b: 'off' })).toBe(false);
  });
  it('effectiveParams resets params that do not apply and fills in missing ones', () => {
    expect(effectiveParams(CHAIN, { a: 'x', b: 'off', c: 1, d: 1 })).toEqual({
      a: 'x',
      b: 'off',
      c: 0,
      d: 0,
    });
    expect(effectiveParams(CHAIN, { a: 'y', b: 'off', c: 1, d: 1 })).toEqual({ a: 'y', b: 'on', c: 0, d: 1 });
    expect(effectiveParams(CHAIN, {})).toEqual({ a: 'x', b: 'on', c: 0, d: 0 });
  });
  it('moiré: ramp-only inks hide with solid ink; woven keeps ink1 whatever the hidden ink mode', () => {
    const ids = (params: Record<string, unknown>) =>
      MOIRE.params
        .filter((p) => isActive(MOIRE, p, resolveParams(MOIRE, undefined, params)))
        .map((p) => p.id);
    expect(ids({ inkMode: 'solid' })).toEqual(expect.arrayContaining(['inkMode', 'ink0']));
    for (const id of ['ink1', 'ink2', 'inkMid']) expect(ids({ inkMode: 'solid' })).not.toContain(id);
    expect(ids({ inkMode: 'ramp' })).toEqual(expect.arrayContaining(['ink0', 'ink1', 'ink2', 'inkMid']));
    const woven = ids({ style: 'woven', inkMode: 'solid' });
    expect(woven).toEqual(expect.arrayContaining(['ink0', 'ink1']));
    for (const id of ['inkMode', 'ink2', 'inkMid']) expect(woven).not.toContain(id);
  });
});

describe('validateValue', () => {
  it('snaps numbers to the step grid (from min) and clamps them', () => {
    const p = (id: string) => [...MOIRE.params, ...TOPO.params].find((q) => q.id === id)!;
    expect(validateValue(p('majorEvery'), 2.6)).toBe(3);
    expect(validateValue(p('majorEvery'), 2.4)).toBe(2);
    expect(validateValue(p('lambda'), 5.04)).toBe(5);
    expect(validateValue(p('lambda'), 5.06)).toBe(5.1);
    expect(validateValue(p('Ks'), 10.8)).toBe(11);
    expect(validateValue(p('tilt'), 0.0151)).toBe(0.015);
    expect(validateValue(p('angle'), -200)).toBe(-90);
  });
  it('a hand-edited URL cannot give topo a fractional majorEvery', () => {
    const hash = encodeParams('topo', { ...resolveParams(TOPO), majorEvery: 4.5, n: 60.4 });
    expect(decodeParams(hash, EFFECTS)?.params).toMatchObject({ majorEvery: 5, n: 60 });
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
