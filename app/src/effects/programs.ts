// Effect -> shader program: which GLSL variant to compile and which uniforms to set for a Params object.
// Internal to effects/ + render/ (not a core contract). docs/spec/effects.md §2-4.
import { hex } from '@/core/color';
import type { EffectInfo } from '@/core/effects';
import { effectiveParams } from '@/core/params';
import type { EffectId, Params } from '@/core/renderer';
import bandsSrc from './shaders/bands.frag.glsl?raw';
import commonSrc from './shaders/common.glsl?raw';
import depthSrc from './shaders/depth.frag.glsl?raw';
import moireSrc from './shaders/moire.frag.glsl?raw';
import topoSrc from './shaders/topo.frag.glsl?raw';
import { BANDS, DEPTH, MOIRE, TOPO } from './meta';

/** A uniform value: float, bool, vec3 (colours), int (`{ int: n }`) or a vec4 array (`{ vec4: [x, y, z, w, ...] }`,
 * flat, e.g. a palette's `uRamp`: looks.md §2.3). */
export type UniformValue =
  number | boolean | [number, number, number] | { int: number } | { vec4: readonly number[] };

export interface ProgramVariant {
  /** Program cache key, one per (effect, style). */
  key: string;
  /** Fragment shader body (after the shared header and common.glsl). */
  fragment: string;
  defines: Record<string, string | number>;
}

export interface EffectProgram {
  info: EffectInfo;
  variant(params: Params): ProgramVariant;
  uniforms(params: Params): Record<string, UniformValue>;
}

/** render() was asked for an effect or style that has no shader. */
export class EffectNotImplemented extends Error {
  override name = 'EffectNotImplemented';
}

const num = (p: Params, k: string): number => {
  const v = p[k];
  if (typeof v !== 'number') throw new Error(`param ${k}: expected a number, got ${JSON.stringify(v)}`);
  return v;
};
const str = (p: Params, k: string): string => String(p[k]);
const col = (p: Params, k: string) => hex(str(p, k));
const int = (n: number) => ({ int: Math.round(n) });

/** One `#define NAME 0|1` per option, the chosen one 1 (GLSL ES errors on undefined names in #if). */
function oneHot(prefix: string, options: readonly string[], chosen: string, what: string) {
  if (!options.includes(chosen)) throw new EffectNotImplemented(`${what} "${chosen}" has no shader`);
  const name = (o: string) => `${prefix}_${o.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  return Object.fromEntries(options.map((o) => [name(o), o === chosen ? 1 : 0]));
}

/**
 * cos / sin of an angle in degrees, exact where they are a multiple of 1/2 (0, ±30, ±60, ±90 deg):
 * Math.cos(pi / 2) = 6e-17 would put the X = 0 column a hair inside a stripe. The reference snaps the same way
 * (appref.render.cos_sin), so both decide the exact boundaries alike.
 */
export function cosSin(deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  const snap = (x: number) => (Math.abs(2 * x - Math.round(2 * x)) < 2e-12 ? Math.round(2 * x) / 2 + 0 : x);
  return [snap(Math.cos(r)), snap(Math.sin(r))];
}

const MOIRE_STYLES = ['classic', 'radial', 'rgb', 'dots', 'woven'] as const;

const moire: EffectProgram = {
  info: MOIRE,
  variant(p) {
    const style = str(p, 'style');
    return {
      key: `moire:${style}`,
      fragment: moireSrc,
      defines: oneHot('STYLE', MOIRE_STYLES, style, 'moiré style'),
    };
  },
  uniforms(p) {
    const [c, s] = cosSin(num(p, 'angle'));
    return {
      uLambda: num(p, 'lambda'),
      uKs: num(p, 'Ks'),
      uKd: num(p, 'kd'),
      uKb: num(p, 'Kb'),
      uTilt: num(p, 'tilt'),
      uCosA: c,
      uSinA: s,
      uBgDim: num(p, 'bgDim'),
      uInkSolid: str(p, 'inkMode') === 'solid',
      uInk0: col(p, 'ink0'),
      uInk1: col(p, 'ink1'),
      uInk2: col(p, 'ink2'),
      uInkMid: num(p, 'inkMid'),
      uBg: col(p, 'bg'),
    };
  },
};

const bands: EffectProgram = {
  info: BANDS,
  variant: () => ({ key: 'bands', fragment: bandsSrc, defines: {} }),
  uniforms(p) {
    const k = Number(str(p, 'k'));
    if (![2, 3, 4].includes(k)) throw new EffectNotImplemented(`bands with k = ${str(p, 'k')} colours`);
    return {
      uN: num(p, 'n'),
      uK: int(k),
      uC1: col(p, 'c1'),
      uC2: col(p, 'c2'),
      uC3: col(p, 'c3'),
      uC4: col(p, 'c4'),
      uForm: num(p, 'form'),
      uBg: col(p, 'bg'),
      uBgInk: col(p, 'bgInk'),
      uBgAlpha: num(p, 'bgAlpha'),
    };
  },
};

const topo: EffectProgram = {
  info: TOPO,
  variant(p) {
    const mode = str(p, 'inkMode');
    return {
      key: `topo:${mode}`,
      fragment: topoSrc,
      defines: oneHot('INK', ['two-tone', 'ramp'], mode, 'topo ink'),
    };
  },
  uniforms(p) {
    return {
      uN: num(p, 'n'),
      uWidth: num(p, 'width'),
      uMinorWidth: num(p, 'minorWidth'),
      uMajorEvery: int(num(p, 'majorEvery')),
      uMinor: num(p, 'minor'),
      uSteep: num(p, 'steep'),
      uGain: num(p, 'gain'),
      uMajorInk: col(p, 'majorInk'),
      uMinorInk: col(p, 'minorInk'),
      uInk0: col(p, 'ink0'),
      uInk1: col(p, 'ink1'),
      uInk2: col(p, 'ink2'),
      uInkMid: num(p, 'inkMid'),
      uBg: col(p, 'bg'),
      uBgInk: col(p, 'bgInk'),
      uBgAlpha: num(p, 'bgAlpha'),
    };
  },
};

const depth: EffectProgram = {
  info: DEPTH,
  variant(p) {
    const style = str(p, 'style');
    return {
      key: `depth:${style}`,
      fragment: depthSrc,
      defines: oneHot('STYLE', ['scene', 'subject'], style, 'depth style'),
    };
  },
  uniforms(p) {
    const palette = str(p, 'palette');
    if (palette !== 'grey' && palette !== 'sunset')
      throw new EffectNotImplemented(`depth palette "${palette}"`);
    return { uSunset: palette === 'sunset', uInvert: p.invert === true };
  },
};

export const PROGRAMS: Record<EffectId, EffectProgram> = { depth, moire, bands, topo };

export function programFor(effect: EffectId): EffectProgram {
  const prog = PROGRAMS[effect];
  if (!prog) throw new EffectNotImplemented(`effect "${effect}" has no shader`);
  return prog;
}

/**
 * Params as the shader sees them (`when`, effects.md §4): a param that does not apply under the current params
 * (e.g. `angle` for any moiré style but classic, `c4` with 3 colours, moiré `ink2` with solid ink) is replaced by
 * its default, so it can never change the picture, whatever the URL or the UI holds. Missing params get their
 * defaults too. This is core's `effectiveParams`: the UI hides exactly what the shader ignores.
 */
export function shaderParams(info: EffectInfo, params: Params): Params {
  return effectiveParams(info, params);
}

/** Everything the renderer needs for one draw: the program variant and its uniform values. */
export function shaderInputs(effect: EffectId, params: Params) {
  const prog = programFor(effect);
  const p = shaderParams(prog.info, params);
  return { variant: prog.variant(p), uniforms: prog.uniforms(p) };
}

/** True if the renderer can draw this effect + params. */
export function isImplemented(effect: EffectId, params: Params): boolean {
  try {
    shaderInputs(effect, params);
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
