import { describe, expect, it } from 'vitest';
import type { EffectInfo, Param } from '@/core/effects';
import { encodeParams, isActive, resolveParams } from '@/core/params';
import { EFFECTS } from '@/effects/meta';
import {
  CUSTOM,
  decimals,
  groupParams,
  lookLabel,
  matchPreset,
  parseHex,
  readout,
  shuffle,
  snap,
  withParam,
} from './look';
import { lookFromHash } from './lib/url';

const byId = (id: string) => EFFECTS.find((e) => e.id === id)!;

/** Deterministic PRNG (mulberry32) so failures reproduce. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('groupParams', () => {
  it('never shows a param hidden by `when`, in either group', () => {
    for (const info of EFFECTS)
      for (const preset of info.presets) {
        const params = resolveParams(info, preset.id);
        const { main, advanced } = groupParams(info, params);
        const shown = [...main, ...advanced];
        for (const p of info.params) {
          expect(shown.includes(p), `${info.id}/${preset.id}/${p.id}`).toBe(isActive(p, params));
        }
        expect(main.length).toBeGreaterThan(0);
        expect(main.length).toBeLessThanOrEqual(4);
      }
  });

  it('moiré: angle only for classic; style first, then wavelength and the main inks', () => {
    const moire = byId('moire');
    const classic = groupParams(moire, resolveParams(moire, 'sunset'));
    expect(classic.main.map((p) => p.id)).toEqual(['style', 'lambda', 'ink0', 'ink1']);
    expect(classic.advanced.map((p) => p.id)).toContain('angle');
    const radial = groupParams(moire, resolveParams(moire, 'radial'));
    expect([...radial.main, ...radial.advanced].map((p) => p.id)).not.toContain('angle');
    const rgb = groupParams(moire, resolveParams(moire, 'rgb'));
    expect(rgb.main.map((p) => p.id)).toEqual(['style', 'lambda', 'Ks']); // inks hidden: depth cycles fills in
  });

  it('topo: the main inks follow the ink mode', () => {
    const topo = byId('topo');
    expect(groupParams(topo, resolveParams(topo, 'mono')).main.map((p) => p.id)).toEqual([
      'inkMode',
      'n',
      'majorInk',
      'minorInk',
    ]);
    expect(groupParams(topo, resolveParams(topo, 'accent')).main.map((p) => p.id)).toEqual([
      'inkMode',
      'n',
      'ink0',
      'ink1',
    ]);
  });

  it('an effect the UI has no ordering for shows its first four params first', () => {
    const info: EffectInfo = {
      ...byId('bands'),
      id: 'unknown' as EffectInfo['id'],
    };
    const g = groupParams(info, resolveParams(info));
    expect(g.main.map((p) => p.id)).toEqual(info.params.slice(0, 4).map((p) => p.id));
  });
});

describe('presets and Custom', () => {
  it('every preset is recognised from its own params', () => {
    for (const info of EFFECTS)
      for (const p of info.presets) expect(matchPreset(info, resolveParams(info, p.id))).toBe(p.id);
  });
  it('an edited look matches no preset', () => {
    const moire = byId('moire');
    const edited = withParam(moire, resolveParams(moire), 'lambda', 7.3)!;
    expect(matchPreset(moire, edited)).toBeUndefined();
  });
  it('withParam validates like any input', () => {
    const moire = byId('moire');
    const base = resolveParams(moire);
    expect(withParam(moire, base, 'lambda', 99)!.lambda).toBe(10); // clamped
    expect(withParam(moire, base, 'ink0', 'red')).toBeUndefined();
    expect(withParam(moire, base, 'style', 'nope')).toBeUndefined();
    expect(withParam(moire, base, 'nope', 1)).toBeUndefined();
  });
  it('labels', () => {
    const moire = byId('moire');
    expect(lookLabel(moire, 'accent', 'accent')).toBe('Accent');
    expect(lookLabel(moire, CUSTOM, 'mono')).toBe('Custom (from Mono)');
  });
});

describe('shuffle', () => {
  it('stays in range: numbers within +-25% of the range around the preset, the rest as the preset', () => {
    for (const info of EFFECTS)
      for (let seed = 1; seed <= 200; seed++) {
        const { presetId, params } = shuffle(info, rng(seed));
        const base = resolveParams(info, presetId);
        for (const p of info.params) {
          const v = params[p.id];
          if (p.kind === 'number') {
            expect(typeof v).toBe('number');
            const n = v as number;
            expect(n).toBeGreaterThanOrEqual(p.min);
            expect(n).toBeLessThanOrEqual(p.max);
            const window = 0.25 * (p.max - p.min) + p.step / 2 + 1e-9;
            expect(Math.abs(n - (base[p.id] as number))).toBeLessThanOrEqual(window);
            expect(Number(n.toFixed(decimals(p.step)))).toBe(n); // on the step grid's decimals
          } else {
            expect(v).toBe(base[p.id]);
          }
        }
      }
  });
  it('picks every preset eventually', () => {
    const moire = byId('moire');
    const seen = new Set<string>();
    const r = rng(7);
    for (let i = 0; i < 300; i++) seen.add(shuffle(moire, r).presetId);
    expect(seen.size).toBe(moire.presets.length);
  });
  it('handles rng() returning its extremes', () => {
    const moire = byId('moire');
    expect(() => shuffle(moire, () => 0)).not.toThrow();
    expect(() => shuffle(moire, () => 0.9999999999)).not.toThrow();
  });
});

describe('numbers and colours', () => {
  const num = (step: number, min = 0, max = 10): Extract<Param, { kind: 'number' }> => ({
    id: 'x',
    label: 'X',
    kind: 'number',
    min,
    max,
    step,
    default: min,
  });
  it('decimals from the step', () => {
    expect([decimals(1), decimals(0.5), decimals(0.01), decimals(0.001), decimals(1e-7)]).toEqual([
      0, 1, 2, 3, 7,
    ]);
  });
  it('snap rounds to the step and clamps', () => {
    expect(snap(num(0.1, 3, 10), 5.04999)).toBe(5);
    expect(snap(num(0.01), 0.123)).toBe(0.12);
    expect(snap(num(1), 11)).toBe(10);
    expect(snap(num(0.5, 4, 20), 3)).toBe(4);
  });
  it('readouts carry units where they have one', () => {
    const moire = byId('moire');
    const lambda = moire.params.find((p) => p.id === 'lambda') as Extract<Param, { kind: 'number' }>;
    const angle = moire.params.find((p) => p.id === 'angle') as Extract<Param, { kind: 'number' }>;
    expect(readout('moire', lambda, 5)).toBe('5.0 px');
    expect(readout('moire', lambda, 5, true)).toBe('5.0 pixels');
    expect(readout('moire', angle, -30, true)).toBe('-30 degrees');
    expect(readout('moire', moire.params[2] as Extract<Param, { kind: 'number' }>, 11)).toBe('11.0');
  });
  it('parseHex', () => {
    expect(parseHex('#58A6FF')).toBe('#58a6ff');
    expect(parseHex(' 58a6ff ')).toBe('#58a6ff');
    expect(parseHex('#abc')).toBe('#aabbcc');
    expect(parseHex('#abcd')).toBeUndefined();
    expect(parseHex('blue')).toBeUndefined();
  });
});

describe('URL hash round trip', () => {
  it('restores effect, params and the preset for every preset', () => {
    for (const info of EFFECTS)
      for (const p of info.presets) {
        const params = resolveParams(info, p.id);
        const look = lookFromHash('#' + encodeParams(info.id, params), EFFECTS)!;
        expect(look).toEqual({ effect: info.id, params, presetId: p.id, basePreset: p.id });
      }
  });
  it('restores a custom look as Custom (from the default look)', () => {
    const bands = byId('bands');
    const params = { ...resolveParams(bands, 'coral'), n: 33, c1: '#123456' };
    const look = lookFromHash(encodeParams('bands', params), EFFECTS)!;
    expect(look.params).toEqual(params);
    expect(look.presetId).toBe(CUSTOM);
    expect(look.basePreset).toBe('muted');
  });
  it('ignores hashes that are not ours, and cleans bad values', () => {
    expect(lookFromHash('', EFFECTS)).toBeNull();
    expect(lookFromHash('#section-2', EFFECTS)).toBeNull();
    expect(lookFromHash('#e=nope&p=e30', EFFECTS)).toBeNull();
    const moire = byId('moire');
    const look = lookFromHash(encodeParams('moire', { lambda: 1e9, ink0: 'bad' } as never), EFFECTS)!;
    expect(look.params.lambda).toBe(10);
    expect(look.params.ink0).toBe(resolveParams(moire).ink0);
  });
});
