// Lines family (docs/spec/looks.md §3.2): looks that draw lines from depth. Pure data, DOM-free (the CLI imports
// it). Param.default is the default look; presets[0] is that look with params {}; other presets list only what
// differs. v0's looks keep their ids, params and presets, so existing share links keep working (their display
// text is added by `withText`, which leaves the params alone). Looks after v0 (terrain, ...) are built with the
// kit in params-kit.ts, as in effects/README.md.
import type { Condition, LookInfo, Param, Unit } from '@/core/effects';
import {
  azParam,
  bgParam,
  colorParam,
  DEG,
  elParam,
  HAS_BACKGROUND,
  numParam,
  paletteParams,
  PX,
} from '../params-kit';

const MOIRE_STYLES = ['classic', 'radial', 'rgb', 'dots', 'woven', 'fringes'] as const;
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
/**
 * Adds display text (engine.md 6.2) to v0's params: id -> [hint, symbol?]. A key that names no param throws, so a
 * renamed param cannot lose its text silently.
 */
function withText(params: Param[], text: Record<string, [hint: string, symbol?: string]>): Param[] {
  for (const id of Object.keys(text))
    if (!params.some((p) => p.id === id)) throw new Error(`withText: no param "${id}"`);
  return params.map((p) => {
    const t = text[p.id];
    return t ? { ...p, hint: t[0], ...(t[1] ? { symbol: t[1] } : {}) } : p;
  });
}

export const MOIRE: LookInfo = {
  id: 'moire',
  label: 'Moiré',
  family: 'lines',
  fields: [],
  main: ['style', 'lambda', 'ink0', 'ink1', 'Ks'],
  formula: [
    'F = K_b · depth + m · (K_s · eq + k_d · detail)',
    'ink where sin(2πu/λ) > 0 and sin(2π(u/λ + F)) > 0',
  ],
  params: withText(
    [
      { id: 'style', label: 'Style', kind: 'select', options: opts(...MOIRE_STYLES), default: 'classic' },
      num('lambda', 'Wavelength', 3, 10, 0.1, 5, undefined, PX),
      num('Ks', 'Depth cycles', 4, 20, 0.5, 11),
      num('kd', 'Detail', 0, 0.4, 0.01, 0.12),
      num('Kb', 'Background cycles', 0, 12, 0.5, 6),
      num('tilt', 'Tilt', 0, 0.05, 0.001, 0.015, [style('classic', 'rgb', 'woven', 'fringes')]),
      num('angle', 'Angle', -90, 90, 1, 0, [style('classic', 'fringes')], DEG),
      // dim = bgDim + (1 - bgDim) * m15, and m15 = 1 everywhere in scene mode
      num('bgDim', 'Background dim', 0, 1, 0.01, 0.35, [
        style('classic', 'radial', 'fringes'),
        HAS_BACKGROUND,
      ]),
      {
        id: 'inkMode',
        label: 'Ink',
        kind: 'select',
        options: [
          { value: 'ramp', label: 'Ramp' },
          { value: 'solid', label: 'Solid' },
        ],
        default: 'ramp',
        when: [style('classic', 'radial', 'fringes')],
      },
      // Solid ink uses ink0 only. Woven always uses ink0 and ink1: inkMode is hidden there, so it reads as its
      // default 'ramp' and ink1's conditions hold (programs.test.ts checks this).
      col('ink0', 'Ink 1', '#c2366e', [style('classic', 'radial', 'dots', 'woven', 'fringes')]),
      col('ink1', 'Ink 2', '#ff8a3d', [style('classic', 'radial', 'woven', 'fringes'), ink('ramp')]),
      col('ink2', 'Ink 3', '#ffe6c2', [style('classic', 'radial', 'fringes'), ink('ramp')]),
      num('inkMid', 'Ramp middle', 0.1, 0.9, 0.01, 0.5, [style('classic', 'radial', 'fringes'), ink('ramp')]),
      col('bg', 'Background', '#0d1117'),
    ],
    {
      style: [
        'The pattern drawn: line gratings (classic, radial, RGB, woven), dot screens, or the soft fringes between two gratings.',
      ],
      lambda: ['Wavelength of the base pattern in pixels: smaller is finer.', 'λ'],
      Ks: ['How many fringes the subject’s depth range adds to the second pattern: more is busier.', 'K_s'],
      kd: ['Weight of fine depth detail in the phase: breaks the smooth fringes up with texture.', 'k_d'],
      Kb: ['Phase added per unit of raw depth, so the pattern bends across the background too.', 'K_b'],
      tilt: ['Small angle between the two patterns: it sets how wide the beat fringes are.'],
      angle: ['Rotation of the gratings.', 'α'],
      bgDim: ['Strength of the pattern outside the subject: 0 fades it out, 1 keeps it full.'],
      inkMode: ['Ramp colours the lines by depth with three inks; solid uses the first ink only.'],
      ink0: ['Ink at the far end of depth; the only ink when solid, and the horizontal threads in woven.'],
      ink1: ['Ink at the middle of depth; the vertical threads in woven.'],
      ink2: ['Ink at the near end of depth.'],
      inkMid: ['Where along depth the middle ink sits: 0 is far, 1 is near.'],
      bg: ['Colour behind the pattern.'],
    },
  ),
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
    // The lab's moire4.fringes: mostly the beat between the two gratings, a hint of the carrier lines.
    {
      id: 'fringes',
      label: 'Fringes',
      params: {
        style: 'fringes',
        ink0: '#b5452f',
        ink1: '#f6d77a',
        ink2: '#fff5e1',
        inkMid: 0.6,
        bgDim: 0.3,
      },
    },
    {
      id: 'fringes-accent',
      label: 'Fringes cool',
      params: { style: 'fringes', ink0: '#58a6ff', ink1: '#bc8cff', ink2: '#f778ba', inkMid: 0.55 },
    },
  ],
};

export const BANDS: LookInfo = {
  id: 'bands',
  label: 'Bands',
  family: 'lines',
  fields: [],
  main: ['n', 'k', 'c1', 'c2'],
  formula: ['V = eq · n + ½, band = ⌊V⌋ mod k', 'colour = c_band · (1 − f + f · shade(n))'],
  params: withText(
    [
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
      // the three background params only reach the picture through finish()'s background term
      col('bg', 'Background', '#0d1117', [HAS_BACKGROUND]),
      col('bgInk', 'Background lines', '#8f5240', [HAS_BACKGROUND]),
      num('bgAlpha', 'Background lines alpha', 0, 1, 0.01, 0.8, [HAS_BACKGROUND]),
    ],
    {
      n: ['Number of depth bands across the subject.', 'n'],
      k: ['How many colours the bands cycle through.', 'k'],
      c1: ['First band colour.'],
      c2: ['Second band colour.'],
      c3: ['Third band colour.'],
      c4: ['Fourth band colour.'],
      form: ['How much the surface shading darkens bands that face away from the light.', 'f'],
      bg: ['Colour outside the subject.'],
      bgInk: ['Colour of the line work behind the subject.'],
      bgAlpha: ['Strength of the line work behind the subject.'],
    },
  ),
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

export const TOPO: LookInfo = {
  id: 'topo',
  label: 'Topo',
  family: 'lines',
  fields: [],
  main: ['inkMode', 'n', 'majorInk', 'minorInk', 'ink0', 'ink1'],
  formula: [
    'V = eq · n + ½, a line wherever V is a whole number',
    'line width w follows the slope of V; steep parts fade out',
  ],
  params: withText(
    [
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
      col('bg', 'Background', '#0d1117'), // also the paper under the subject's lines
      col('bgInk', 'Background lines', '#7d8590', [HAS_BACKGROUND]),
      num('bgAlpha', 'Background lines alpha', 0, 1, 0.01, 0.5, [HAS_BACKGROUND]),
    ],
    {
      inkMode: ['Two-tone draws major and minor lines in fixed inks; ramp colours every line by depth.'],
      n: ['Number of contour levels across the depth range.', 'n'],
      width: ['Width of the major lines (of every line with ramp ink), relative to the local slope.', 'w'],
      minorWidth: ['Width of the minor lines.'],
      majorEvery: ['Every how many lines is a major one; 0 makes every line major.'],
      minor: ['Strength of the minor lines against the major ones.'],
      steep: ['Lines fade out where depth changes faster than this, which clears steep edges.'],
      gain: ['Overall strength of the ramp ink.'],
      majorInk: ['Colour of the major lines.'],
      minorInk: ['Colour of the minor lines.'],
      ink0: ['Ink at the far end of depth.'],
      ink1: ['Ink at the middle of depth.'],
      ink2: ['Ink at the near end of depth.'],
      inkMid: ['Where along depth the middle ink sits: 0 is far, 1 is near.'],
      bg: ['Paper colour, under the subject’s lines and outside it.'],
      bgInk: ['Colour of the line work behind the subject.'],
      bgAlpha: ['Strength of the line work behind the subject.'],
    },
  ),
  presets: [
    { id: 'mono', label: 'Mono', params: {} },
    { id: 'accent', label: 'Accent', params: { inkMode: 'ramp', minor: 0.6, gain: 1.05, bgAlpha: 0.45 } },
    // The lab's topo_hd (looks.md §3.2): ramp ink over a night sky. An approximation, since the lab's sunset
    // ramp has five stops and v0's has three.
    {
      id: 'sunset',
      label: 'Sunset',
      params: {
        inkMode: 'ramp',
        n: 70,
        width: 1.1,
        minor: 0.6,
        gain: 1.15,
        ink0: '#6e1e5a',
        ink1: '#e65a3c',
        ink2: '#fff0d2',
        inkMid: 0.55,
        bg: '#0e0c22',
        bgAlpha: 0,
      },
    },
  ],
};

export const TERRAIN: LookInfo = {
  id: 'terrain',
  label: 'Terrain',
  family: 'lines',
  fields: [],
  main: ['n', 'contour', 'palette'],
  formula: [
    't = ⌊eq · n⌋ / n,  colour = palette(t) · (0.4 + 0.8 · shade(n, L))',
    'darkened by c · contour(eq · n) at each step',
  ],
  params: [
    numParam('n', 'Steps', [8, 48, 1], 24, {
      symbol: 'n',
      hint: 'Number of height steps: each is one flat tint with a contour line at its edge.',
    }),
    numParam('contour', 'Contour', [0, 1, 0.01], 0.55, {
      symbol: 'c',
      hint: 'How much the contour lines darken the tint.',
    }),
    ...paletteParams(['terrain', 'sunset', 'grey'], 'terrain'),
    numParam('width', 'Line width', [0.5, 2, 0.01], 0.9, {
      hint: 'Width of the contour lines, relative to the local slope.',
    }),
    azParam(-144),
    elParam(33),
    bgParam('#ede6d1'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'night', label: 'Night', params: { palette: 'sunset', bg: '#0d1117', contour: 0.7 } },
  ],
};

export const MOIRE_ENGRAVED: LookInfo = {
  id: 'moire-engraved',
  label: 'Moiré engraved',
  family: 'lines',
  fields: ['tone'],
  main: ['lambda', 'lineGain', 'ink'],
  formula: [
    'D = m + g · (1 − tone),  F = K_b · depth + K_s · eq + k_d · detail',
    'ink where fract(Y/λ) < D and fract(Y/λ + X/λ · tilt + F) < D',
  ],
  params: [
    numParam('lambda', 'Wavelength', [3, 10, 0.1], 5, {
      unit: PX,
      symbol: 'λ',
      hint: 'Wavelength of the two line gratings in pixels: smaller is finer.',
    }),
    numParam('lineGain', 'Line gain', [0, 0.7, 0.01], 0.45, {
      symbol: 'g',
      hint: 'How much the photo’s darkness thickens the lines: 0 leaves them uniform.',
    }),
    colorParam('ink', 'Ink', '#e6edf3', { hint: 'Colour of the lines.' }),
    numParam('lineMin', 'Line minimum', [0, 0.5, 0.01], 0.25, {
      symbol: 'm',
      hint: 'Share of each period the lines fill where the photo is brightest.',
    }),
    numParam('Ks', 'Depth cycles', [4, 20, 0.5], 11, {
      symbol: 'K_s',
      hint: 'How many fringes the subject’s depth range adds to the second grating: more is busier.',
    }),
    numParam('kd', 'Detail', [0, 0.4, 0.01], 0.12, {
      symbol: 'k_d',
      hint: 'Weight of fine depth detail in the phase: breaks the smooth fringes up with texture.',
    }),
    numParam('Kb', 'Background cycles', [0, 12, 0.5], 6, {
      symbol: 'K_b',
      hint: 'Phase added per unit of raw depth, so the pattern bends across the background too.',
    }),
    numParam('tilt', 'Tilt', [0, 0.05, 0.001], 0.015, {
      hint: 'Small angle between the two gratings: it sets how wide the beat fringes are.',
    }),
    numParam('bgDim', 'Background dim', [0, 1, 0.01], 0.35, {
      when: [HAS_BACKGROUND],
      hint: 'Strength of the pattern outside the subject: 0 fades it out, 1 keeps it full.',
    }),
    colorParam('bg', 'Background', '#0d1117', { hint: 'Colour behind the lines.' }),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'paper', label: 'Paper', params: { ink: '#2a1d2e', bg: '#f1e8d6', bgDim: 0.5 } },
  ],
};

export const TOPO_ENGRAVING: LookInfo = {
  id: 'topo-engraving',
  label: 'Topo engraving',
  family: 'lines',
  fields: ['tone'],
  main: ['n', 'widthGain', 'ink'],
  formula: [
    'V = eq · n + ½,  width = w_0 + g · (1 − tone)',
    'a line wherever V is a whole number, as thick as width times the local slope',
  ],
  params: [
    numParam('n', 'Lines', [20, 120, 1], 75, {
      symbol: 'n',
      hint: 'Number of contour levels across the depth range.',
    }),
    numParam('widthGain', 'Width gain', [0, 4, 0.01], 2.6, {
      symbol: 'g',
      hint: 'How much the photo’s darkness thickens the lines: 0 leaves them at the minimum width.',
    }),
    colorParam('ink', 'Ink', '#2a1d2e', { hint: 'Colour of the lines.' }),
    numParam('widthMin', 'Minimum width', [0.2, 2, 0.01], 0.5, {
      symbol: 'w_0',
      hint: 'Width of the lines where the photo is brightest, relative to the local slope.',
    }),
    {
      id: 'invertTone',
      label: 'Invert tone',
      kind: 'boolean',
      default: false,
      hint: 'Thicken the lines where the photo is bright instead of dark, for light ink on a dark ground.',
    },
    colorParam('bg', 'Background', '#f1e8d6', {
      hint: 'Paper colour, under the subject’s lines and outside it.',
    }),
    colorParam('bgInk', 'Background lines', '#8f8270', {
      when: [HAS_BACKGROUND],
      hint: 'Colour of the line work behind the subject.',
    }),
    numParam('bgAlpha', 'Background lines alpha', [0, 1, 0.01], 0.5, {
      when: [HAS_BACKGROUND],
      hint: 'Strength of the line work behind the subject.',
    }),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    {
      id: 'dark',
      label: 'Dark',
      params: { invertTone: true, ink: '#e6edf3', bg: '#0d1117', bgInk: '#7d8590' },
    },
  ],
};

// v0 tab order, then the looks after v0 (new looks go at the end)
export const LINES_LOOKS: LookInfo[] = [MOIRE, BANDS, TOPO, TERRAIN, MOIRE_ENGRAVED, TOPO_ENGRAVING];
