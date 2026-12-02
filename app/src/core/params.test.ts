import { describe, expect, it } from 'vitest';
import { BANDS, DEPTH, MOIRE, TOPO } from '@/effects/meta';
import type { LookInfo } from './effects';
import {
  checkParams,
  decodeParams,
  defaultParams,
  effectiveParams,
  encodeParams,
  isActive,
  resolveParams,
  validateParams,
  validateValue,
} from './params';

/** The four looks v0 shipped: their links must keep decoding. */
const V0 = [DEPTH, MOIRE, BANDS, TOPO];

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
  const CHAIN: LookInfo = {
    id: 'chain',
    label: 'Chain',
    family: 'test',
    fields: [],
    main: [],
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
    expect(decodeParams(hash, V0)?.params).toMatchObject({ majorEvery: 5, n: 60 });
  });
});

describe('URL hash', () => {
  it('round-trips every preset of every effect', () => {
    for (const info of V0) {
      for (const preset of info.presets) {
        const params = resolveParams(info, preset.id);
        const hash = encodeParams(info.id, params);
        expect(hash).toMatch(/^e=[a-z]+&p=[A-Za-z0-9_-]+$/);
        expect(decodeParams('#' + hash, V0)).toEqual({ effect: info.id, params, subject: 'person' });
      }
    }
  });
  it('carries the subject mode as s= only when it is not person, so v0 links decode unchanged', () => {
    const params = resolveParams(TOPO, 'accent');
    expect(encodeParams('topo', params, 'person')).toBe(encodeParams('topo', params));
    for (const subject of ['scene', 'object'] as const) {
      const hash = encodeParams('topo', params, subject);
      expect(hash).toMatch(new RegExp(`&s=${subject}$`));
      expect(decodeParams(hash, V0)).toEqual({ effect: 'topo', params, subject });
    }
    expect(decodeParams(encodeParams('topo', params) + '&s=martian', V0)?.subject).toBe('person');
  });
  it('round-trips non-ASCII-safe values and edits', () => {
    const params = { ...resolveParams(MOIRE), lambda: 3.3, angle: -45, bg: '#ffffff' };
    expect(decodeParams(encodeParams('moire', params), V0)?.params).toEqual(params);
  });
  it('validates what it decodes', () => {
    const evil = encodeParams('moire', { lambda: 1e9, bogus: 'x', ink0: 'javascript:' });
    expect(decodeParams(evil, V0)).toEqual({
      effect: 'moire',
      params: { ...defaultParams(MOIRE), lambda: 10 },
      subject: 'person',
    });
  });
  it('rejects unknown effects and survives garbage', () => {
    const topo = { effect: 'topo', params: defaultParams(TOPO), subject: 'person' };
    expect(decodeParams('e=nope&p=e30', V0)).toBeNull();
    expect(decodeParams('', V0)).toBeNull();
    expect(decodeParams('e=topo&p=%%%', V0)).toEqual(topo);
    expect(decodeParams('e=topo', V0)).toEqual(topo);
  });
});

describe('subject conditions', () => {
  const visible = (info: LookInfo, subject: 'person' | 'scene' | 'object') =>
    info.params.filter((p) => isActive(info, p, resolveParams(info), subject)).map((p) => p.id);

  it('hide background params in scene mode only, and reset them to their defaults there', () => {
    expect(visible(BANDS, 'person')).toEqual(expect.arrayContaining(['bg', 'bgInk', 'bgAlpha']));
    expect(visible(BANDS, 'object')).toEqual(visible(BANDS, 'person'));
    for (const id of ['bg', 'bgInk', 'bgAlpha']) expect(visible(BANDS, 'scene')).not.toContain(id);
    const edited = { ...resolveParams(BANDS), bgAlpha: 0.2, n: 30 };
    expect(effectiveParams(BANDS, edited, 'scene')).toMatchObject({ bgAlpha: 0.8, n: 30 });
    expect(effectiveParams(BANDS, edited, 'person')).toMatchObject({ bgAlpha: 0.2, n: 30 });
  });
  it('default to person mode, as v0 behaved', () => {
    const p = { ...resolveParams(TOPO), bgAlpha: 0.1 };
    expect(effectiveParams(TOPO, p)).toEqual(effectiveParams(TOPO, p, 'person'));
    const bgAlpha = TOPO.params.find((q) => q.id === 'bgAlpha')!;
    expect(isActive(TOPO, bgAlpha, p)).toBe(true);
  });
  it('combine with param conditions: moiré bgDim needs classic or radial and a background', () => {
    const bgDim = MOIRE.params.find((q) => q.id === 'bgDim')!;
    const p = resolveParams(MOIRE);
    expect(isActive(MOIRE, bgDim, p, 'person')).toBe(true);
    expect(isActive(MOIRE, bgDim, p, 'scene')).toBe(false);
    expect(isActive(MOIRE, bgDim, { ...p, style: 'dots' }, 'person')).toBe(false);
  });
});

describe('checkParams', () => {
  it('accepts valid params, including upper-case colours (the app lower-cases them)', () => {
    expect(checkParams(MOIRE, {})).toEqual([]);
    expect(checkParams(MOIRE, { lambda: 7.3, style: 'radial', bg: '#ABCDEF', ink0: '#000000' })).toEqual([]);
    expect(checkParams(TOPO, { majorEvery: 0, n: 120 })).toEqual([]);
  });
  it('reports every problem instead of dropping or snapping', () => {
    const problems = checkParams(MOIRE, {
      lambda: 12,
      Ks: 10.2,
      kd: '0.1',
      style: 'wavy',
      bg: 'red',
      bogus: 1,
    });
    expect(problems.map((p) => p.param)).toEqual(['lambda', 'Ks', 'kd', 'style', 'bg', 'bogus']);
    const by = (id: string) => problems.find((p) => p.param === id)!;
    expect(by('lambda')).toEqual({
      param: 'lambda',
      message: 'lambda: 12 is out of range 3..10 step 0.1; nearest valid value 10',
      nearest: 10,
    });
    expect(by('Ks')).toMatchObject({ message: expect.stringContaining('off the step grid'), nearest: 10 });
    expect(by('kd').message).toBe('kd: expected a number in 0..0.4 step 0.01, got "0.1"');
    expect(by('style').message).toBe(
      'style: expected one of classic, radial, rgb, dots, woven, fringes, got "wavy"',
    );
    expect(by('bg').message).toBe('bg: expected a colour #rrggbb, got "red"');
    expect(by('bogus').message).toMatch(/^bogus: unknown param of moire \(known: style, lambda, /);
  });
  it('checks booleans and non-finite numbers strictly', () => {
    const depth = V0[0];
    expect(checkParams(depth, { invert: 'true' })[0].message).toBe(
      'invert: expected true or false, got "true"',
    );
    expect(checkParams(MOIRE, { lambda: Number.NaN })[0].message).toBe(
      'lambda: expected a number in 3..10 step 0.1, got NaN',
    );
  });
  it('agrees with validateValue: no problem exactly when the app keeps the value as given', () => {
    const values: unknown[] = [0, 0.5, 1, 3, 5.05, 10, 99, -1, '#0d1117', 'classic', 'ramp', true, '3', null];
    for (const info of V0)
      for (const p of info.params)
        for (const v of values) {
          const kept = validateParams(info, { [p.id]: v })[p.id] === v;
          expect(checkParams(info, { [p.id]: v }).length === 0, `${info.id}.${p.id} = ${v}`).toBe(kept);
        }
  });
});
