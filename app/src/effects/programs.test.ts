import { describe, expect, it } from 'vitest';
import type { Param, ParamValue } from '@/core/effects';
import { isActive, resolveParams } from '@/core/params';
import type { Params } from '@/core/renderer';
import commonSrc from './shaders/common.glsl?raw';
import { EFFECTS, LOOKS } from './meta';
import { LOOK_LIB } from './program-kit';
import {
  cosSin,
  EffectNotImplemented,
  fragmentSource,
  isImplemented,
  PROGRAMS,
  shaderInputs,
} from './programs';

const V0 = new Set(EFFECTS.map((e) => e.id));

/** A valid value for the param that differs from `v`. */
function other(p: Param, v: ParamValue): ParamValue {
  switch (p.kind) {
    case 'number':
      return v === p.min ? p.max : p.min;
    case 'color':
      return v === '#123456' ? '#654321' : '#123456';
    case 'select':
      return p.options.find((o) => o.value !== v)!.value;
    case 'boolean':
      return !v;
  }
}

const inputs = (effect: (typeof LOOKS)[number], params: Params) =>
  JSON.stringify(shaderInputs(effect.id, params));

describe('shader inputs', () => {
  it('every look has exactly one program, and every program a look', () => {
    expect(Object.keys(PROGRAMS).sort()).toEqual(LOOKS.map((l) => l.id).sort());
    for (const info of LOOKS) expect(PROGRAMS[info.id].info).toBe(info);
  });

  for (const info of LOOKS)
    for (const preset of info.presets) {
      const params = resolveParams(info, preset.id);
      it(`${info.id}/${preset.id}: params that do not apply (when) never change the shader inputs`, () => {
        const base = inputs(info, params);
        for (const p of info.params.filter((q) => !isActive(info, q, params)))
          expect(inputs(info, { ...params, [p.id]: other(p, params[p.id]) }), p.id).toBe(base);
      });
      it(`${info.id}/${preset.id}: every param that applies is wired to the shader`, () => {
        const base = inputs(info, params);
        for (const p of info.params.filter((q) => isActive(info, q, params)))
          expect(inputs(info, { ...params, [p.id]: other(p, params[p.id]) }), p.id).not.toBe(base);
      });
    }

  it('every uniform a program sets is declared in its GLSL, and every declared one is set', () => {
    // `uniform [precision] type name;` at the start of a line
    const declared = (src: string) => [...src.matchAll(/^uniform\s[^;]*?(\w+)\s*;/gm)].map((m) => m[1]);
    // samplers are bound by the renderer by name (render/renderer.ts UNITS), not set as uniforms
    const samplers = [
      'uT0',
      'uT1',
      'uT2',
      'uT3',
      'uRelief',
      'uEdges',
      'uF0',
      'uF1',
      'uD0',
      'uD1',
      'uBlocks',
      'uTone',
    ];
    expect(declared(commonSrc)).toEqual(['uT0', 'uT1', 'uT2']);
    expect(declared(LOOK_LIB)).toEqual(['uT3']);
    const own = (src: string) => declared(src).filter((u) => !samplers.includes(u));
    for (const info of LOOKS)
      for (const preset of info.presets) {
        const { variant, uniforms } = shaderInputs(info.id, resolveParams(info, preset.id));
        expect(Object.keys(uniforms).sort(), `${info.id}/${preset.id}`).toEqual(own(variant.fragment).sort());
      }
  });

  it('looks after v0: one program each, no defines, the shared GLSL first', () => {
    for (const info of LOOKS.filter((l) => !V0.has(l.id)))
      for (const preset of info.presets) {
        const { variant } = shaderInputs(info.id, resolveParams(info, preset.id));
        expect(variant.key, `${info.id}/${preset.id}`).toBe(info.id);
        expect(variant.defines).toEqual({});
        expect(variant.fragment.startsWith(LOOK_LIB)).toBe(true);
      }
  });

  it('one program per (effect, style): exactly one style define is 1', () => {
    for (const info of LOOKS)
      for (const preset of info.presets) {
        const { variant } = shaderInputs(info.id, resolveParams(info, preset.id));
        const on = Object.entries(variant.defines).filter(([, v]) => v === 1);
        expect(on.length, `${info.id}/${preset.id}`).toBeLessThanOrEqual(1);
        const src = fragmentSource(variant, 1024);
        expect(src.startsWith('#version 300 es\n')).toBe(true);
        expect(src).toContain('#define N 1024');
      }
    const moire = EFFECTS.find((e) => e.id === 'moire')!;
    const dots = shaderInputs('moire', resolveParams(moire, 'dots')).variant;
    expect(dots.key).toBe('moire:dots');
    expect(dots.defines).toEqual({
      STYLE_CLASSIC: 0,
      STYLE_RADIAL: 0,
      STYLE_RGB: 0,
      STYLE_DOTS: 1,
      STYLE_WOVEN: 0,
    });
    const topo = EFFECTS.find((e) => e.id === 'topo')!;
    expect(shaderInputs('topo', resolveParams(topo, 'mono')).variant.defines).toEqual({
      INK_TWO_TONE: 1,
      INK_RAMP: 0,
    });
  });

  it('unknown styles and colour counts are not implemented', () => {
    const moire = EFFECTS.find((e) => e.id === 'moire')!;
    const bands = EFFECTS.find((e) => e.id === 'bands')!;
    const bad = { ...resolveParams(moire), style: 'fringes' };
    expect(() => shaderInputs('moire', bad)).toThrow(EffectNotImplemented);
    expect(isImplemented('moire', bad)).toBe(false);
    expect(isImplemented('bands', { ...resolveParams(bands), k: '5' })).toBe(false);
    expect(isImplemented('nope', {})).toBe(false);
    for (const info of LOOKS)
      for (const preset of info.presets)
        expect(isImplemented(info.id, resolveParams(info, preset.id))).toBe(true);
  });

  it('missing params fall back to their defaults', () => {
    const moire = EFFECTS.find((e) => e.id === 'moire')!;
    expect(JSON.stringify(shaderInputs('moire', {}))).toBe(
      JSON.stringify(shaderInputs('moire', resolveParams(moire))),
    );
  });

  it('grating cos / sin are exact where they are a multiple of 1/2 (as appref.render.cos_sin)', () => {
    expect(cosSin(0)).toEqual([1, 0]);
    expect(cosSin(90)).toEqual([0, 1]);
    expect(cosSin(-90)).toEqual([0, -1]);
    expect(Object.is(cosSin(90)[0], 0)).toBe(true); // +0, not -0
    expect(Math.sin(Math.PI / 6)).not.toBe(0.5); // what the snap is for
    expect(cosSin(30)).toEqual([Math.cos(Math.PI / 6), 0.5]);
    expect(cosSin(-60)).toEqual([0.5, -Math.sin(Math.PI / 3)]);
    expect(cosSin(45)).toEqual([Math.cos(Math.PI / 4), Math.sin(Math.PI / 4)]);
    const moire = EFFECTS.find((e) => e.id === 'moire')!;
    const u = shaderInputs('moire', { ...resolveParams(moire), angle: 90 }).uniforms;
    expect([u.uCosA, u.uSinA]).toEqual([0, 1]);
  });
});
