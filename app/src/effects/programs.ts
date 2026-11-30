// Effect -> shader program: which GLSL variant to compile and which uniforms to set for a Params object.
// Internal to effects/ + render/ (not a core contract). M1 implements moiré classic; M2 adds the rest.
import { hex } from '@/core/color';
import type { EffectId, Params } from '@/core/renderer';
import commonSrc from './shaders/common.glsl?raw';
import moireSrc from './shaders/moire.frag.glsl?raw';

export type UniformValue = number | boolean | [number, number, number];

export interface ProgramVariant {
  /** Program cache key, one per (effect, style). */
  key: string;
  /** Fragment shader body (after the shared header and common.glsl). */
  fragment: string;
  defines: Record<string, string | number>;
}

export interface EffectProgram {
  variant(params: Params): ProgramVariant;
  uniforms(params: Params): Record<string, UniformValue>;
}

/** render() was asked for an effect or style that has no shader yet. */
export class EffectNotImplemented extends Error {
  override name = 'EffectNotImplemented';
}

const num = (p: Params, k: string): number => {
  const v = p[k];
  if (typeof v !== 'number') throw new Error(`param ${k}: expected a number, got ${JSON.stringify(v)}`);
  return v;
};
const str = (p: Params, k: string): string => String(p[k]);

const MOIRE_IMPLEMENTED = new Set(['classic']);

const moire: EffectProgram = {
  variant(p) {
    const style = str(p, 'style');
    if (!MOIRE_IMPLEMENTED.has(style))
      throw new EffectNotImplemented(`moiré style "${style}" is not implemented yet`);
    return { key: `moire:${style}`, fragment: moireSrc, defines: { [`STYLE_${style.toUpperCase()}`]: 1 } };
  },
  uniforms(p) {
    const angle = num(p, 'angle');
    const rad = (angle * Math.PI) / 180;
    return {
      uLambda: num(p, 'lambda'),
      uKs: num(p, 'Ks'),
      uKd: num(p, 'kd'),
      uKb: num(p, 'Kb'),
      uTilt: num(p, 'tilt'),
      // angle 0 must give exactly u = Y, v = X (the lab uses theta = 0.0 there)
      uCosA: angle === 0 ? 1 : Math.cos(rad),
      uSinA: angle === 0 ? 0 : Math.sin(rad),
      uBgDim: num(p, 'bgDim'),
      uInkSolid: str(p, 'inkMode') === 'solid',
      uInk0: hex(str(p, 'ink0')),
      uInk1: hex(str(p, 'ink1')),
      uInk2: hex(str(p, 'ink2')),
      uInkMid: num(p, 'inkMid'),
      uBg: hex(str(p, 'bg')),
    };
  },
};

export const PROGRAMS: Partial<Record<EffectId, EffectProgram>> = { moire };

/** True if the renderer can draw this effect + params today. */
export function isImplemented(effect: EffectId, params: Params): boolean {
  const prog = PROGRAMS[effect];
  if (!prog) return false;
  try {
    prog.variant(params);
    return true;
  } catch {
    return false;
  }
}

/** Full fragment source: header, defines, shared code, effect body. */
export function fragmentSource(v: ProgramVariant, size: number): string {
  const defines = Object.entries({ N: size, ...v.defines })
    .map(([k, val]) => `#define ${k} ${val}`)
    .join('\n');
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2D;',
    defines,
    commonSrc,
    v.fragment,
  ].join('\n');
}

export function programFor(effect: EffectId): EffectProgram {
  const prog = PROGRAMS[effect];
  if (!prog) throw new EffectNotImplemented(`effect "${effect}" is not implemented yet`);
  return prog;
}
