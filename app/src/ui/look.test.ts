import { describe, expect, it } from 'vitest';
import { LOOKS } from '@/effects/meta';
import {
  MAIN_MAX,
  fileName,
  formulaRuns,
  groupParams,
  isEdited,
  matchPreset,
  newSeed,
  parseHex,
  presetParams,
  randomise,
  readout,
  spokenSymbol,
  withParam,
} from './look';
import { TEST_LOOK } from './test-look';

const ids = (ps: { id: string }[]) => ps.map((p) => p.id);

describe('groupParams', () => {
  it('shows the first MAIN_MAX visible ids of `main`, in `main` order; the rest in `params` order', () => {
    const params = presetParams(TEST_LOOK, 'first'); // mode a: onlyB hidden
    const { main, rest } = groupParams(TEST_LOOK, params, 'person');
    expect(MAIN_MAX).toBe(3);
    expect(ids(main)).toEqual(['size', 'outside', 'mode']);
    expect(ids(rest)).toEqual(['flip']);
  });

  it('colours are their own group, never folded: palettes first, then in `params` order', () => {
    const look = LOOKS.find((l) => l.id === 'terrain')!;
    const params = { ...presetParams(look, 'default'), palette: 'custom' };
    const { main, colours, rest } = groupParams(look, params, 'person');
    expect(ids(colours)).toEqual(['palette', 'rampStart', 'rampMid', 'rampEnd', 'bg']);
    expect([...main, ...rest].filter((p) => p.kind === 'color')).toEqual([]);
    // without the custom palette its colours hide; in scene mode the background too
    expect(ids(groupParams(look, presetParams(look, 'default'), 'scene').colours)).toEqual(['palette']);
  });

  it('a param whose `when` names another param shows once that param matches', () => {
    const params = presetParams(TEST_LOOK, 'second'); // mode b
    expect(ids(groupParams(TEST_LOOK, params, 'person').main)).toEqual(['onlyB', 'size', 'outside']);
  });

  it('a param whose `when` names subject modes hides in the others', () => {
    const params = presetParams(TEST_LOOK, 'first');
    const { main, rest } = groupParams(TEST_LOOK, params, 'scene');
    expect([...ids(main), ...ids(rest)]).not.toContain('outside');
    expect(ids(main)).toEqual(['size', 'mode']);
  });

  it('every real look gets between 1 and MAIN_MAX main params at its first preset', () => {
    for (const l of LOOKS) {
      const n = groupParams(l, presetParams(l, l.presets[0].id), 'person').main.length;
      expect(n, l.id).toBeGreaterThan(0);
      expect(n, l.id).toBeLessThanOrEqual(MAIN_MAX);
    }
  });
});

describe('presets and the edited mark', () => {
  it('a preset applies over the defaults; an edit marks it edited; matchPreset finds an exact one', () => {
    const second = presetParams(TEST_LOOK, 'second');
    expect(second).toMatchObject({ mode: 'b', size: 0.8, ink: '#112233' });
    expect(isEdited(TEST_LOOK, 'second', second)).toBe(false);
    const edited = withParam(TEST_LOOK, second, 'size', 0.3)!;
    expect(isEdited(TEST_LOOK, 'second', edited)).toBe(true);
    expect(matchPreset(TEST_LOOK, second)).toBe('second');
    expect(matchPreset(TEST_LOOK, edited)).toBeUndefined();
  });

  it('withParam validates like any input: snapped and clamped, unusable values refused', () => {
    const p = presetParams(TEST_LOOK, 'first');
    expect(withParam(TEST_LOOK, p, 'size', 0.123)!.size).toBe(0.12);
    expect(withParam(TEST_LOOK, p, 'size', 7)!.size).toBe(1);
    expect(withParam(TEST_LOOK, p, 'ink', 'red')).toBeUndefined();
    expect(withParam(TEST_LOOK, p, 'nope', 1)).toBeUndefined();
  });
});

describe('randomise', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    expect(randomise(TEST_LOOK, 'first', 4821)).toEqual(randomise(TEST_LOOK, 'first', 4821));
    expect(randomise(TEST_LOOK, 'first', 4821)).not.toEqual(randomise(TEST_LOOK, 'first', 4822));
  });

  it('draws numbers within ±25% of the range around the preset value, on the step grid; keeps the rest', () => {
    const base = presetParams(TEST_LOOK, 'second');
    for (let seed = 1000; seed < 1200; seed++) {
      const r = randomise(TEST_LOOK, 'second', seed);
      for (const p of TEST_LOOK.params) {
        if (p.kind !== 'number') {
          expect(r[p.id]).toBe(base[p.id]);
          continue;
        }
        const v = r[p.id] as number;
        const span = 0.25 * (p.max - p.min);
        expect(v).toBeGreaterThanOrEqual(Math.max(p.min, (base[p.id] as number) - span) - 1e-9);
        expect(v).toBeLessThanOrEqual(Math.min(p.max, (base[p.id] as number) + span) + 1e-9);
        const steps = (v - p.min) / p.step;
        expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
      }
    }
  });

  it('a new seed has four digits', () => {
    expect(newSeed(() => 0)).toBe(1000);
    expect(newSeed(() => 0.99999)).toBe(9999);
  });
});

describe('text', () => {
  it('file name: the preset, or custom once edited', () => {
    expect(fileName('moire', 'sunset', false)).toBe('depth-atlas-moire-sunset.png');
    expect(fileName('moire', 'sunset', true)).toBe('depth-atlas-moire-custom.png');
  });

  it('formula runs: `_x` subscripts and `^x` superscripts, the rest as written', () => {
    expect(formulaRuns('F = K_s · d^γ')).toEqual([
      { text: 'F = K' },
      { text: 's', kind: 'sub' },
      { text: ' · d' },
      { text: 'γ', kind: 'sup' },
    ]);
    expect(formulaRuns('(1 − n_z)^2.5')).toEqual([
      { text: '(1 − n' },
      { text: 'z', kind: 'sub' },
      { text: ')' },
      { text: '2.5', kind: 'sup' },
    ]);
  });

  it('symbols read aloud, readouts carry units', () => {
    expect(spokenSymbol('λ')).toBe('lambda');
    expect(spokenSymbol('K_s')).toBe('K sub s');
    const outside = TEST_LOOK.params.find((p) => p.id === 'outside')!;
    if (outside.kind !== 'number') throw new Error('number param expected');
    expect(readout(outside, 6)).toBe('6.0 px');
    expect(readout(outside, 6, true)).toBe('6.0 pixels');
  });

  it('hex colours: short forms expand, anything else is refused', () => {
    expect(parseHex('#ABC')).toBe('#aabbcc');
    expect(parseHex('a1b2c3')).toBe('#a1b2c3');
    expect(parseHex('red')).toBeUndefined();
  });
});
