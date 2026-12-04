// The uniform rule and its helpers (docs/spec/looks.md §2.2-2.5), on a made-up look that has one param of each kind.
import { describe, expect, it } from 'vitest';
import type { LookInfo } from '@/core/effects';
import { resolveParams } from '@/core/params';
import { PALETTES } from './palettes';
import {
  autoUniforms,
  EffectNotImplemented,
  hueRotation,
  lightVector,
  lookProgram,
  rampUniforms,
} from './program-kit';
import {
  azParam,
  bgParam,
  bumpParam,
  elParam,
  hueParam,
  numParam,
  paletteParams,
  satParam,
} from './params-kit';

const LOOK: LookInfo = {
  id: 'kit',
  label: 'Kit',
  family: 'depth',
  fields: [],
  main: ['lambda'],
  params: [
    numParam('lambda', 'Wavelength', [4, 16, 0.01], 9),
    {
      id: 'source',
      label: 'Source',
      kind: 'select',
      options: ['depth', 'light'].map((value) => ({ value, label: value })),
      default: 'light',
    },
    { id: 'invert', label: 'Invert', kind: 'boolean', default: true },
    ...paletteParams(['sunset', 'grey'], 'grey'),
    azParam(-144),
    elParam(33),
    hueParam(),
    satParam(),
    bumpParam(),
    bgParam('#0d1117'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'other', label: 'Other', params: { lambda: 5 } },
  ],
};

const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 12));

describe('autoUniforms', () => {
  it('maps every param by the rule: uFoo by kind, palette, light and hue by their own', () => {
    const u = autoUniforms(LOOK, resolveParams(LOOK));
    expect(Object.keys(u).sort()).toEqual(
      [
        'uLambda',
        'uSource',
        'uInvert',
        'uRamp',
        'uRampN',
        'uHue',
        'uSaturation',
        'uBump',
        'uBg',
        'uLight',
      ].sort(),
    );
    expect(u.uLambda).toBe(9);
    expect(u.uSource).toEqual({ int: 1 }); // option index
    expect(u.uInvert).toBe(true);
    expect(u.uRampN).toEqual({ int: 2 });
    expect(u.uRamp).toEqual({ vec4: [0, 0, 0, 0, 1, 1, 1, 1, ...Array<number>(24).fill(0)] });
    expect(u.uHue).toEqual([1, 0, 0]);
    expect(u.uSaturation).toBe(1);
    expect(u.uBump).toBe(1);
    expect(u.uBg).toEqual([13 / 255, 17 / 255, 23 / 255]);
    expect(u.uLight).toEqual(lightVector(-144, 33));
  });

  it('rejects an option the look does not have, a lone az or el, and two palettes', () => {
    expect(() => autoUniforms(LOOK, { ...resolveParams(LOOK), source: 'nope' })).toThrow(
      EffectNotImplemented,
    );
    const lone = { ...LOOK, params: LOOK.params.filter((p) => p.id !== 'el') };
    expect(() => autoUniforms(lone, resolveParams(lone))).toThrow(/az and el/);
    const two = {
      ...LOOK,
      params: [...LOOK.params, { ...paletteParams(['grey'], 'grey')[0], id: 'palette2' }],
    };
    expect(() => autoUniforms(two, resolveParams(two))).toThrow(/uRamp/);
    // a param named like a rule uniform (glow's `light` next to az / el) or a field sampler
    for (const id of ['light', 'relief']) {
      const bad = { ...LOOK, params: [...LOOK.params, numParam(id, id, [0, 1, 0.01], 0.4)] };
      expect(() => autoUniforms(bad, resolveParams(bad)), id).toThrow(/sampler/);
    }
  });
});

describe('lookProgram', () => {
  it('one program per look, no defines; extras join the rule but may not replace it', () => {
    const prog = lookProgram(LOOK, 'void main() {}', () => ({ uSky: [1, 2, 3] }));
    const p = resolveParams(LOOK, 'other');
    expect(prog.variant(p)).toMatchObject({ key: 'kit', defines: {} });
    expect(prog.uniforms(p)).toMatchObject({ uLambda: 5, uSky: [1, 2, 3] });
    const clash = lookProgram(LOOK, '', () => ({ uLambda: 1 }));
    expect(() => clash.uniforms(p)).toThrow(/uLambda/);
    expect(() => lookProgram(LOOK, '', () => ({ uT3: 1 })).uniforms(p)).toThrow(/uT3/);
  });
});

describe('light', () => {
  it('L = (cos el cos az, cos el sin az, sin el), a unit vector, y down', () => {
    close(lightVector(0, 90), [0, 0, 1]);
    close(lightVector(-90, 0), [0, -1, 0]); // from the top
    close(lightVector(180, 0), [-1, 0, 0]);
    expect(lightVector(-90, 0)).toEqual([0, -1, 0]); // exact at multiples of 30 degrees (cosSin)
    const L = lightVector(-144, 33);
    expect(Math.hypot(...L)).toBeCloseTo(1, 15);
  });

  it('the spec defaults are the lab vectors to under 0.01 (looks.md §2.2)', () => {
    const unit = (v: number[]) => v.map((x) => x / Math.hypot(...v));
    const dist = (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i]));
    expect(dist(lightVector(-144, 33), unit([-0.7, -0.5, 0.55]))).toBeLessThan(0.01);
    expect(dist(lightVector(-153, 27), unit([-0.8, -0.4, 0.45]))).toBeLessThan(0.01);
  });
});

describe('hueRotation', () => {
  const rotate = (deg: number, c: number[]) => {
    const [a, b, d] = hueRotation(deg);
    return [a * c[0] + b * c[1] + d * c[2], d * c[0] + a * c[1] + b * c[2], b * c[0] + d * c[1] + a * c[2]];
  };

  it('is exactly the identity at 0 and a rotation about the grey axis otherwise', () => {
    expect(hueRotation(0)).toEqual([1, 0, 0]);
    close(rotate(120, [1, 0, 0]), [0, 1, 0]); // red -> green, as HSV hue
    close(rotate(240, [1, 0, 0]), [0, 0, 1]);
    close(rotate(77, [0.4, 0.4, 0.4]), [0.4, 0.4, 0.4]); // grey stays
    const c = [0.9, 0.2, 0.5];
    const r = rotate(77, c);
    expect(Math.hypot(...r)).toBeCloseTo(Math.hypot(...c), 12); // lengths kept
    expect(r.reduce((s, x) => s + x)).toBeCloseTo(
      c.reduce((s, x) => s + x),
      12,
    ); // so is the grey level
  });
});

describe('rampUniforms', () => {
  it('packs rgb and position per stop, padded to 8 stops', () => {
    for (const [id, pal] of Object.entries(PALETTES)) {
      const { uRamp, uRampN } = rampUniforms(id) as { uRamp: { vec4: number[] }; uRampN: { int: number } };
      expect(uRamp.vec4).toHaveLength(32);
      expect(uRampN.int).toBe(pal.stops.length);
      expect(uRamp.vec4.filter((_, i) => i % 4 === 3).slice(0, pal.stops.length)).toEqual(
        pal.stops.map(([pos]) => pos),
      );
    }
    expect(() => rampUniforms('nope')).toThrow(EffectNotImplemented);
  });
});

describe('the custom palette', () => {
  it('three evenly spaced colours make the same uRamp as a palette with those stops', () => {
    const bayer = PALETTES.bayer.stops.map(([, c]) => c); // positions 0, 0.5, 1
    expect(rampUniforms('custom', bayer)).toEqual(rampUniforms('bayer'));
  });
});
