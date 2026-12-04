// The program kit (docs/spec/looks.md §2.5): what a look's program file (effects/families/<family>.gl.ts) builds
// on. A look after v0 is `lookProgram(info, shader)`: one program, no #defines, uniforms from its params by one rule
// (autoUniforms), plus optional extras. v0's four looks keep their hand-written programs and defines.
// Kept apart from effects/programs.ts (the index), which imports every family's .gl.ts: a family importing these
// helpers from the index would be an import cycle.
import { hex } from '@/core/color';
import type { LookInfo } from '@/core/effects';
import type { Params } from '@/core/renderer';
import colourSrc from './shaders/lib/colour.glsl?raw';
import fieldsSrc from './shaders/lib/fields.glsl?raw';
import lightSrc from './shaders/lib/light.glsl?raw';
import patternSrc from './shaders/lib/pattern.glsl?raw';
import { MAX_STOPS, PALETTES, type Palette } from './palettes';
import { CUSTOM, RAMP_STOPS } from './params-kit';

/** A uniform value: float, bool, vec3 (colours), int (`{ int: n }`) or a vec4 array (`{ vec4: [x, y, z, w, ...] }`,
 * flat, e.g. a palette's `uRamp`: looks.md §2.3). */
export type UniformValue =
  number | boolean | [number, number, number] | { int: number } | { vec4: readonly number[] };

export interface ProgramVariant {
  /** Program cache key, one per (look, style). */
  key: string;
  /** Fragment shader body (after the shared header and common.glsl). */
  fragment: string;
  defines: Record<string, string | number>;
}

export interface EffectProgram {
  info: LookInfo;
  variant(params: Params): ProgramVariant;
  uniforms(params: Params): Record<string, UniformValue>;
}

/** render() was asked for a look, style or option that has no shader. */
export class EffectNotImplemented extends Error {
  override name = 'EffectNotImplemented';
}

// ---- param readers, for hand-written uniforms (v0's programs, a look's extras) ----

export const num = (p: Params, k: string): number => {
  const v = p[k];
  if (typeof v !== 'number') throw new Error(`param ${k}: expected a number, got ${JSON.stringify(v)}`);
  return v;
};
export const str = (p: Params, k: string): string => String(p[k]);
export const col = (p: Params, k: string) => hex(str(p, k));
export const int = (n: number) => ({ int: Math.round(n) });

/** One `#define NAME 0|1` per option, the chosen one 1 (GLSL ES errors on undefined names in #if). v0 only. */
export function oneHot(prefix: string, options: readonly string[], chosen: string, what: string) {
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

/** L = (cos el · cos az, cos el · sin az, sin el): x right, y down, z toward the viewer (looks.md §2.2). */
export function lightVector(az: number, el: number): [number, number, number] {
  const [ca, sa] = cosSin(az);
  const [ce, se] = cosSin(el);
  return [ce * ca, ce * sa, se];
}

/**
 * First row of the rotation by `deg` about the grey axis (1, 1, 1) / sqrt(3) (Rodrigues). That rotation is a
 * circulant matrix, rows (a, b, c), (c, a, b), (b, c, a), so this row is all of it (GLSL recolour). 0 deg gives
 * exactly (1, 0, 0), the identity; +120 deg takes red to green.
 */
export function hueRotation(deg: number): [number, number, number] {
  const [c, s] = cosSin(deg);
  const k = (1 - c) / 3;
  const r = s / Math.sqrt(3);
  return [c + k, k - r, k + r];
}

/** A palette as `uRamp` (vec4[8]: rgb, position; unused stops 0) and `uRampN` (looks.md §2.3). */
export function rampUniforms(palette: string, custom?: string[]): Record<string, UniformValue> {
  const stops: Palette['stops'] | undefined =
    palette === CUSTOM && custom
      ? custom.map((c, i) => [i / (custom.length - 1), c])
      : PALETTES[palette]?.stops;
  if (!stops) throw new EffectNotImplemented(`palette "${palette}"`);
  const flat = stops.flatMap(([pos, c]) => [...hex(c), pos]);
  return {
    uRamp: { vec4: [...flat, ...Array<number>(4 * MAX_STOPS - flat.length).fill(0)] },
    uRampN: int(stops.length),
  };
}

/** Param `foo` -> uniform `uFoo`. */
export const uniformName = (id: string) => `u${id[0].toUpperCase()}${id.slice(1)}`;

/** Field samplers, bound by the renderer by name (render/renderer.ts UNITS): no param may become one. */
export const SAMPLERS = [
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

/**
 * The uniform rule (looks.md §2.5): param `foo` becomes `uFoo`: number -> float, colour -> vec3 in 0..1,
 * boolean -> bool, select -> int option index (a shader that needs the option's value maps the index itself).
 * Except: a palette select -> uRamp + uRampN (`custom`: from rampStart, rampMid, rampEnd, which set no uniform of
 * their own); `az` and `el` together -> uLight; `hue` (hueParam) -> uHue, the
 * rotation of recolour (a vec3, so hue 0 is exactly the identity).
 */
export function autoUniforms(info: LookInfo, p: Params): Record<string, UniformValue> {
  const out: Record<string, UniformValue> = {};
  const set = (name: string, v: UniformValue) => {
    // e.g. glow's `light` param next to az / el (both uLight), or a param `relief` (the uRelief sampler)
    if (name in out || SAMPLERS.includes(name))
      throw new Error(`${info.id}: ${name} is set twice or a sampler`);
    out[name] = v;
  };
  for (const param of info.params) {
    const { id } = param;
    if (id === 'az' || id === 'el' || (RAMP_STOPS as readonly string[]).includes(id)) continue;
    if (param.kind === 'select' && param.palette) {
      const pal = str(p, id);
      const custom = pal === CUSTOM ? RAMP_STOPS.map((s) => str(p, s)) : undefined;
      for (const [name, v] of Object.entries(rampUniforms(pal, custom))) set(name, v);
    } else if (param.kind === 'number') {
      set(uniformName(id), id === 'hue' ? hueRotation(num(p, id)) : num(p, id));
    } else if (param.kind === 'color') {
      set(uniformName(id), col(p, id));
    } else if (param.kind === 'boolean') {
      set(uniformName(id), p[id] === true);
    } else {
      const index = param.options.findIndex((o) => o.value === p[id]);
      if (index < 0) throw new EffectNotImplemented(`${info.id} ${id} "${str(p, id)}"`);
      set(uniformName(id), { int: index });
    }
  }
  const light = info.params.filter((q) => q.id === 'az' || q.id === 'el').length;
  if (light === 1) throw new Error(`${info.id}: az and el come as a pair`);
  if (light === 2) set('uLight', lightVector(num(p, 'az'), num(p, 'el')));
  return out;
}

/** The shared GLSL of looks after v0 (shaders/lib/), prepended to each one's shader. */
export const LOOK_LIB = [fieldsSrc, lightSrc, colourSrc, patternSrc].join('\n');

/**
 * The program of a look after v0: its shader after LOOK_LIB, uniforms by the rule, plus `extras` for what the rule
 * does not cover (chrome's sky ramps, ...). An extra may not reuse a name the rule sets.
 */
export function lookProgram(
  info: LookInfo,
  shader: string,
  extras?: (p: Params) => Record<string, UniformValue>,
): EffectProgram {
  return {
    info,
    variant: () => ({ key: info.id, fragment: `${LOOK_LIB}\n${shader}`, defines: {} }),
    uniforms(p) {
      const auto = autoUniforms(info, p);
      const more = extras?.(p) ?? {};
      for (const name of Object.keys(more))
        if (name in auto || SAMPLERS.includes(name))
          throw new Error(`${info.id}: extra uniform ${name} is set by the uniform rule or a sampler`);
      return { ...auto, ...more };
    },
  };
}
