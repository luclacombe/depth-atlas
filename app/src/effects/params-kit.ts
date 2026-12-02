// Param factories for looks after v0 (docs/spec/looks.md §2.6). Plain functions returning `Param` objects: about
// 20 looks repeat these exact params, and the auto-uniform rule (effects/program-kit.ts) gives several of them a
// special uniform (`az` + `el` -> uLight, a palette select -> uRamp / uRampN, `hue` -> uHue). Pure data, DOM-free.
import type { Condition, Param, Unit } from '@/core/effects';
import { PALETTES } from './palettes';

export const PX: Unit = { short: ' px', long: ' pixels' };
export const DEG: Unit = { short: '°', long: ' degrees' };

/** Params that only colour the area outside the subject: in scene mode (mask = 1) the shader never shows them. */
export const HAS_BACKGROUND: Condition = { subject: ['person', 'object'] };

/** Optional fields of any param. */
type Extra = Pick<Param, 'when' | 'hint' | 'symbol'>;

/** A number param; `step` 0.01 unless the param is a count or in degrees (looks.md §3). */
export function numParam(
  id: string,
  label: string,
  [min, max, step]: [number, number, number],
  def: number,
  extra: Extra & { unit?: Unit } = {},
): Param {
  return { id, label, kind: 'number', min, max, step, default: def, ...extra };
}

export function colorParam(id: string, label: string, def: string, extra: Extra = {}): Param {
  return { id, label, kind: 'color', default: def, ...extra };
}

/** Light azimuth in degrees, 0 = from the right, -90 = from the top (y is down). */
export function azParam(def: number): Param {
  return numParam('az', 'Light azimuth', [-180, 180, 1], def, {
    unit: DEG,
    symbol: 'φ',
    hint: 'Direction the light comes from, around the view axis.',
  });
}

export function elParam(def: number): Param {
  return numParam('el', 'Light elevation', [5, 90, 1], def, {
    unit: DEG,
    symbol: 'θ',
    hint: 'Height of the light above the picture plane: 90 is straight on, low values rake across.',
  });
}

/** Scales nx, ny before renormalising: the normals as if derived with k = 500 · bump (looks.md §2.2). */
export function bumpParam(): Param {
  return numParam('bump', 'Bump', [0.25, 2, 0.05], 1, {
    symbol: 'b',
    hint: 'Steepness of the surface normals: below 1 flattens the relief, above 1 deepens it.',
  });
}

export function bgParam(def: string): Param {
  return colorParam('bg', 'Background', def, {
    when: [HAS_BACKGROUND],
    hint: 'Colour outside the subject.',
  });
}

export function paletteParam(ids: string[], def: string): Param {
  for (const id of ids) if (!PALETTES[id]) throw new Error(`unknown palette ${id}`);
  return {
    id: 'palette',
    label: 'Palette',
    kind: 'select',
    options: ids.map((value) => ({ value, label: PALETTES[value].label })),
    default: def,
    palette: true,
    hint: 'Colour ramp the look maps its values through.',
  };
}

export function hueParam(): Param {
  return numParam('hue', 'Hue', [0, 359, 1], 0, {
    unit: DEG,
    hint: 'Rotates the colours around the grey axis.',
  });
}

export function satParam(): Param {
  return numParam('saturation', 'Saturation', [0, 2, 0.05], 1, {
    hint: 'Scales the colours away from (above 1) or towards (below 1) their grey.',
  });
}
