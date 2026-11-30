// EFFECTS: metadata for all four effect families (docs/spec/effects.md §4). Pure data, owned by the effects module.
// Param.default is the default look; presets[0] is that look with params {}; other presets list only what differs.
// The UI never imports this file: main.tsx passes EFFECTS in as a prop.
import type { Condition, EffectInfo, Param, Unit } from '@/core/effects';

const MOIRE_STYLES = ['classic', 'radial', 'rgb', 'dots', 'woven'] as const;
const opts = (...values: string[]) =>
  values.map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const num = (
  id: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  when?: Param['when'],
  unit?: Unit,
): Param => ({
  id,
  label,
  kind: 'number',
  min,
  max,
  step,
  default: def,
  ...(when ? { when } : {}),
  ...(unit ? { unit } : {}),
});
const col = (id: string, label: string, def: string, when?: Param['when']): Param => ({
  id,
  label,
  kind: 'color',
  default: def,
  ...(when ? { when } : {}),
});
// `when` conditions (all of a param's conditions must hold; core/params.ts effectiveParams).
const style = (...values: string[]): Condition => ({ param: 'style', in: values });
const ink = (...values: string[]): Condition => ({ param: 'inkMode', in: values });
const k = (...values: string[]): Condition => ({ param: 'k', in: values });

const PX: Unit = { short: ' px', long: ' pixels' };
const DEG: Unit = { short: '°', long: ' degrees' };

export const DEPTH: EffectInfo = {
  id: 'depth',
  label: 'Depth',
  params: [
    {
      id: 'style',
      label: 'Style',
      kind: 'select',
      options: [
        { value: 'scene', label: 'Scene' },
        { value: 'subject', label: 'Subject' },
      ],
      default: 'subject',
    },
    {
      id: 'palette',
      label: 'Palette',
      kind: 'select',
      options: [
        { value: 'grey', label: 'Grey' },
        { value: 'sunset', label: 'Sunset' },
      ],
      default: 'sunset',
    },
    { id: 'invert', label: 'Invert', kind: 'boolean', default: false },
  ],
  presets: [
    { id: 'sunset', label: 'Sunset', params: {} },
    { id: 'subject', label: 'Subject', params: { palette: 'grey' } },
    { id: 'raw', label: 'Raw', params: { style: 'scene', palette: 'grey' } },
  ],
};

export const MOIRE: EffectInfo = {
  id: 'moire',
  label: 'Moiré',
  params: [
    { id: 'style', label: 'Style', kind: 'select', options: opts(...MOIRE_STYLES), default: 'classic' },
    num('lambda', 'Wavelength', 3, 10, 0.1, 5, undefined, PX),
    num('Ks', 'Depth cycles', 4, 20, 0.5, 11),
    num('kd', 'Detail', 0, 0.4, 0.01, 0.12),
    num('Kb', 'Background cycles', 0, 12, 0.5, 6),
    num('tilt', 'Tilt', 0, 0.05, 0.001, 0.015, [style('classic', 'rgb', 'woven')]),
    num('angle', 'Angle', -90, 90, 1, 0, [style('classic')], DEG),
    num('bgDim', 'Background dim', 0, 1, 0.01, 0.35, [style('classic', 'radial')]),
    {
      id: 'inkMode',
      label: 'Ink',
      kind: 'select',
      options: [
        { value: 'ramp', label: 'Ramp' },
        { value: 'solid', label: 'Solid' },
      ],
      default: 'ramp',
      when: [style('classic', 'radial')],
    },
    // Solid ink uses ink0 only. Woven always uses ink0 and ink1: inkMode is hidden there, so it reads as its
    // default 'ramp' and ink1's conditions hold (programs.test.ts checks this).
    col('ink0', 'Ink 1', '#c2366e', [style('classic', 'radial', 'dots', 'woven')]),
    col('ink1', 'Ink 2', '#ff8a3d', [style('classic', 'radial', 'woven'), ink('ramp')]),
    col('ink2', 'Ink 3', '#ffe6c2', [style('classic', 'radial'), ink('ramp')]),
    num('inkMid', 'Ramp middle', 0.1, 0.9, 0.01, 0.5, [style('classic', 'radial'), ink('ramp')]),
    col('bg', 'Background', '#0d1117'),
  ],
  presets: [
    { id: 'sunset', label: 'Sunset', params: {} },
    { id: 'mono', label: 'Mono', params: { inkMode: 'solid', ink0: '#e6edf3' } },
    {
      id: 'accent',
      label: 'Accent',
      params: { ink0: '#58a6ff', ink1: '#bc8cff', ink2: '#f778ba', inkMid: 0.55 },
    },
    {
      id: 'radial',
      label: 'Radial',
      params: { style: 'radial', ink0: '#f6d77a', ink1: '#fbe6ae', ink2: '#fff5e1', inkMid: 0.5 },
    },
    { id: 'rgb', label: 'RGB', params: { style: 'rgb' } },
    { id: 'dots', label: 'Dots', params: { style: 'dots', inkMode: 'solid', ink0: '#f0883e', lambda: 7 } },
    { id: 'woven', label: 'Woven', params: { style: 'woven', ink0: '#f6d77a', ink1: '#58a6ff', lambda: 6 } },
  ],
};

export const BANDS: EffectInfo = {
  id: 'bands',
  label: 'Bands',
  params: [
    num('n', 'Bands', 20, 120, 1, 60),
    {
      id: 'k',
      label: 'Colours',
      kind: 'select',
      options: [
        { value: '2', label: '2' },
        { value: '3', label: '3' },
        { value: '4', label: '4' },
      ],
      default: '3',
    },
    col('c1', 'Colour 1', '#d6be88'),
    col('c2', 'Colour 2', '#9a4e3c'),
    col('c3', 'Colour 3', '#0d1117', [k('3', '4')]),
    col('c4', 'Colour 4', '#0d1117', [k('4')]),
    num('form', 'Form shading', 0, 0.5, 0.01, 0.12),
    col('bg', 'Background', '#0d1117'),
    col('bgInk', 'Background lines', '#8f5240'),
    num('bgAlpha', 'Background lines alpha', 0, 1, 0.01, 0.8),
  ],
  presets: [
    { id: 'muted', label: 'Muted', params: {} },
    {
      id: 'butter_brick',
      label: 'Butter brick',
      params: { c1: '#f6d77a', c2: '#b5452f', c3: '#0d1117', bgInk: '#7d8590', bgAlpha: 0.45 },
    },
    {
      id: 'sunset_cycle',
      label: 'Sunset cycle',
      params: {
        n: 64,
        k: '4',
        c1: '#0d1117',
        c2: '#c2366e',
        c3: '#ff8a3d',
        c4: '#ffe6c2',
        bgInk: '#7d8590',
        bgAlpha: 0.45,
      },
    },
    {
      id: 'coral',
      label: 'Coral',
      params: { k: '2', c1: '#ff6f59', c2: '#0d1117', bgInk: '#7d8590', bgAlpha: 0.45 },
    },
  ],
};

export const TOPO: EffectInfo = {
  id: 'topo',
  label: 'Topo',
  params: [
    {
      id: 'inkMode',
      label: 'Ink',
      kind: 'select',
      options: [
        { value: 'two-tone', label: 'Two-tone' },
        { value: 'ramp', label: 'Ramp' },
      ],
      default: 'two-tone',
    },
    num('n', 'Lines', 20, 120, 1, 60),
    num('width', 'Line width', 0.5, 3, 0.05, 1.4),
    num('minorWidth', 'Minor line width', 0.5, 3, 0.05, 1.2, [ink('two-tone')]),
    num('majorEvery', 'Major every', 0, 10, 1, 5),
    num('minor', 'Minor strength', 0, 1, 0.01, 0.6, [ink('ramp')]),
    num('steep', 'Steep cut-off', 0.3, 1.5, 0.01, 0.7),
    num('gain', 'Gain', 0.5, 1.5, 0.01, 1.0, [ink('ramp')]),
    col('majorInk', 'Major lines', '#e6edf3', [ink('two-tone')]),
    col('minorInk', 'Minor lines', '#7d8590', [ink('two-tone')]),
    col('ink0', 'Ink 1', '#58a6ff', [ink('ramp')]),
    col('ink1', 'Ink 2', '#bc8cff', [ink('ramp')]),
    col('ink2', 'Ink 3', '#f778ba', [ink('ramp')]),
    num('inkMid', 'Ramp middle', 0.1, 0.9, 0.01, 0.55, [ink('ramp')]),
    col('bg', 'Background', '#0d1117'),
    col('bgInk', 'Background lines', '#7d8590'),
    num('bgAlpha', 'Background lines alpha', 0, 1, 0.01, 0.5),
  ],
  presets: [
    { id: 'mono', label: 'Mono', params: {} },
    { id: 'accent', label: 'Accent', params: { inkMode: 'ramp', minor: 0.6, gain: 1.05, bgAlpha: 0.45 } },
  ],
};

/** Effect tabs in display order; moiré is the default effect (sunset its default look). */
export const EFFECTS: EffectInfo[] = [DEPTH, MOIRE, BANDS, TOPO];
export const DEFAULT_EFFECT: EffectInfo['id'] = 'moire';
