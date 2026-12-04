// Shading family (docs/spec/looks.md §3.3): a lit material on the subject, over a background colour. Pure data,
// DOM-free (the CLI imports it). Shaders in shaders/<look>.frag.glsl, programs in shading.gl.ts, twins in
// explore/appref/looks_shading.py. All but glow take `bump` (advanced); `az` and `el` are the light (uLight).
import type { LookInfo } from '@/core/effects';
import { azParam, bgParam, bumpParam, colorParam, elParam, numParam, paletteParams, PX } from '../params-kit';

/** The light dial: every look here has the same pair, only the defaults differ. */
const light = (az = -144, el = 33) => [azParam(az), elParam(el)];

export const CLAY: LookInfo = {
  id: 'clay',
  label: 'Clay',
  family: 'shading',
  fields: [],
  main: ['az', 'el', 'tint'],
  formula: ['L = (cos θ cos φ, cos θ sin φ, sin θ)', 'colour = tint · (a + (1 − a) · max(0, n · L))'],
  params: [
    ...light(),
    colorParam('tint', 'Clay colour', '#f5ebdb', {
      hint: 'Colour of the material where it faces the light.',
    }),
    numParam('ambient', 'Ambient', [0, 0.5, 0.01], 0.12, {
      symbol: 'a',
      hint: 'Light the shadowed side keeps, as a fraction of the lit colour.',
    }),
    bumpParam(),
    bgParam('#000000'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'terracotta', label: 'Terracotta', params: { tint: '#e0875f', bg: '#0d1117', az: -120 } },
  ],
};

export const STUDIO: LookInfo = {
  id: 'studio',
  label: 'Studio',
  family: 'shading',
  fields: [],
  main: ['key', 'fill', 'rimColour'],
  formula: ['colour = key · max(0, n · L_k) + fill · max(0, n · L_f)', '+ rim · g · (1 − n_z)^2.5'],
  params: [
    colorParam('key', 'Key light', '#ff9e52', {
      hint: 'Colour of the main light, set by the light direction.',
    }),
    colorParam('fill', 'Fill light', '#731f6b', {
      hint: 'Colour of the second light, fixed on the opposite side of the key.',
    }),
    colorParam('rimColour', 'Rim light', '#33d9ff', {
      hint: 'Colour of the edge glow, strongest where the surface turns away from the viewer.',
    }),
    ...light(-153, 27),
    numParam('rimGain', 'Rim strength', [0, 2, 0.05], 1.3, {
      symbol: 'g',
      hint: 'Brightness of the rim light.',
    }),
    bumpParam(),
    bgParam('#080610'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'cool', label: 'Cool', params: { key: '#9ecbff', fill: '#3b1f73', rimColour: '#f778ba' } },
  ],
};

export const CHROME: LookInfo = {
  id: 'chrome',
  label: 'Chrome',
  family: 'shading',
  fields: [],
  main: ['sky', 'glare', 'horizon'],
  formula: [
    'r = 2 n_z · n − (0, 0, 1);  t = −r_y',
    'colour = sky(t) or ground(−t), + horizon line + glare · (r · L)^80',
  ],
  params: [
    {
      id: 'sky',
      label: 'Sky',
      kind: 'select',
      options: [
        { value: 'sunset', label: 'Sunset' },
        { value: 'ice', label: 'Ice' },
      ],
      default: 'sunset',
      hint: 'The environment the mirror reflects.',
    },
    numParam('glare', 'Glare', [0, 3, 0.05], 1.5, {
      hint: 'Brightness of the highlight of the fixed light.',
    }),
    colorParam('horizon', 'Horizon', '#ffe6b3', { hint: 'Colour of the thin line where sky meets ground.' }),
    bumpParam(),
    bgParam('#0a0814'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'ice', label: 'Ice', params: { sky: 'ice', horizon: '#ffffff', bg: '#05070c' } },
  ],
};

export const FOIL: LookInfo = {
  id: 'foil',
  label: 'Foil',
  family: 'shading',
  fields: [],
  main: ['hueScale', 'saturation', 'az'],
  formula: [
    'a = 0.6 n_x + 0.4 n_y + 1.8 (1 − n_z) + 0.5 · eq',
    'colour = HSV(fract(k · a), s, 0.35 + 0.75 · max(0, n · L))',
  ],
  params: [
    numParam('hueScale', 'Hue cycles', [0.5, 3, 0.05], 1.3, {
      symbol: 'k',
      hint: 'How many times the hue goes round as the surface turns.',
    }),
    numParam('saturation', 'Saturation', [0, 1, 0.01], 0.55, {
      symbol: 's',
      hint: 'Colour strength of the film.',
    }),
    ...light(),
    bumpParam(),
    bgParam('#0c0c12'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'pastel', label: 'Pastel', params: { saturation: 0.3, hueScale: 0.8 } },
  ],
};

export const SCAN: LookInfo = {
  id: 'scan',
  label: 'Scan',
  family: 'shading',
  fields: [],
  main: ['lambda', 'K', 'colour'],
  formula: [
    'stripe = sin(2π (x / λ + K · ds)) > 0',
    'colour = c · (0.25 + 0.75 · max(0, n · L)) · stripe + r · (1 − n_z)^3',
  ],
  params: [
    numParam('lambda', 'Stripe width', [4, 16, 0.1], 9, {
      unit: PX,
      symbol: 'λ',
      hint: 'Distance between stripes on the flat parts of the picture.',
    }),
    numParam('K', 'Bend', [10, 60, 0.5], 30, {
      symbol: 'K',
      hint: 'How far the stripes bend with the depth gradient, like a projector off the camera axis.',
    }),
    colorParam('colour', 'Light colour', '#8cd9ff', {
      symbol: 'c',
      hint: 'Colour of the projected stripes.',
    }),
    numParam('rimLevel', 'Rim', [0, 0.5, 0.01], 0.15, {
      symbol: 'r',
      hint: 'Brightness of the glow along the silhouette, stripes or not.',
    }),
    ...light(),
    bumpParam(),
    bgParam('#04060c'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'fine', label: 'Fine', params: { lambda: 5, K: 45, colour: '#e6edf3' } },
  ],
};

export const ENGRAVED: LookInfo = {
  id: 'engraved',
  label: 'Engraved',
  family: 'shading',
  fields: [],
  main: ['n', 'lineDepth', 'tint'],
  formula: [
    'base = tint · (0.2 + 0.8 · max(0, n · L));  l = contour(eq · n)',
    'colour = base · (1 − d · l) + ink · l',
  ],
  params: [
    numParam('n', 'Lines', [20, 90, 1], 45, {
      symbol: 'n',
      hint: 'Number of contour lines across the depth range.',
    }),
    numParam('lineDepth', 'Line depth', [0, 1, 0.01], 0.75, {
      symbol: 'd',
      hint: 'How far the lines darken the surface under them.',
    }),
    colorParam('tint', 'Paper', '#f7e6c7', { hint: 'Colour of the lit surface.' }),
    colorParam('lineInk', 'Ink', '#57380f', { hint: 'Colour added along the lines.' }),
    ...light(),
    bumpParam(),
    bgParam('#14100e'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    {
      id: 'etching',
      label: 'Etching',
      params: { tint: '#e6edf3', lineInk: '#000000', lineDepth: 0.9, bg: '#0d1117' },
    },
  ],
};

export const XRAY: LookInfo = {
  id: 'xray',
  label: 'X-ray',
  family: 'shading',
  fields: [],
  main: ['colour', 'power', 'fill'],
  formula: ['e = 0.9 · (1 − n_z)^p + f · max(0, n · L)', 'colour = c · g · e'],
  params: [
    colorParam('colour', 'Colour', '#66ffe6', { symbol: 'c', hint: 'Colour of the glow.' }),
    numParam('power', 'Edge falloff', [0.5, 4, 0.05], 1.4, {
      symbol: 'p',
      hint: 'Higher keeps the glow to the very edge; lower lets it spread inwards.',
    }),
    numParam('fill', 'Fill', [0, 0.5, 0.01], 0.12, {
      symbol: 'f',
      hint: 'How much the directional light adds to the edge glow.',
    }),
    numParam('gain', 'Gain', [0.5, 2, 0.05], 1.2, { symbol: 'g', hint: 'Overall brightness.' }),
    ...light(),
    bumpParam(),
    bgParam('#02060a'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'amber', label: 'Amber', params: { colour: '#ffb347' } },
  ],
};

export const GLOW: LookInfo = {
  id: 'glow',
  label: 'Glow',
  family: 'shading',
  fields: [],
  main: ['palette', 'lightGain', 'az'],
  formula: ['colour = palette(eq) · (b + l · max(0, n · L))'],
  params: [
    ...paletteParams(['sunset', 'accent', 'terrain'], 'sunset'),
    // not `light`: the uniform rule would map it onto uLight, which az / el set
    numParam('lightGain', 'Light', [0, 1, 0.01], 0.4, {
      symbol: 'l',
      hint: 'How much the directional light modulates the colours.',
    }),
    numParam('base', 'Base', [0, 1, 0.01], 0.7, {
      symbol: 'b',
      hint: 'Brightness the colours keep without light.',
    }),
    ...light(),
    bgParam('#0e0c22'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'accent', label: 'Accent', params: { palette: 'accent', bg: '#0d1117' } },
  ],
};

export const SHADING_LOOKS: LookInfo[] = [CLAY, STUDIO, CHROME, FOIL, SCAN, ENGRAVED, XRAY, GLOW];
