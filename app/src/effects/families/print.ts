// Print family (docs/spec/looks.md §3.4): looks that imitate a printing process. Pure data, DOM-free (the CLI
// imports it). Built with the kit in params-kit.ts; shaders in shaders/, programs in print.gl.ts, twins in
// explore/appref/looks_print.py.
import type { Condition, LookInfo } from '@/core/effects';
import { azParam, colorParam, elParam, HAS_BACKGROUND, numParam, paletteParams } from '../params-kit';

const source = (...values: string[]): Condition => ({ param: 'source', in: values });

export const DITHER: LookInfo = {
  id: 'dither',
  label: 'Bayer dither',
  family: 'print',
  fields: [],
  main: ['palette', 'levels', 'cell'],
  formula: [
    't = (1 − m) · eq + m · lum_n  or  a + (1 − a) · shade(n, L), times the subject mask',
    'q = ⌊mean(t) · (k − 1) + bayer(x, y)⌋ / (k − 1) over each cell, then palette(q)',
  ],
  params: [
    ...paletteParams(['bayer', 'ember', 'gameboy', 'mono'], 'bayer'),
    numParam('levels', 'Levels', [2, 6, 1], 3, {
      symbol: 'k',
      hint: 'Number of tones the dither can print: 2 is pure black and white of the palette.',
    }),
    {
      id: 'cell',
      label: 'Cell size',
      kind: 'select',
      options: [
        { value: '1', label: '1 px' },
        { value: '2', label: '2 px' },
        { value: '4', label: '4 px' },
      ],
      default: '2',
      hint: 'Side of one printed dot in pixels: the picture is averaged over each cell before it is dithered.',
    },
    {
      id: 'source',
      label: 'Source',
      kind: 'select',
      options: [
        { value: 'depth', label: 'Depth' },
        { value: 'light', label: 'Light' },
      ],
      default: 'depth',
      hint: 'What is printed: depth mixed with the photo’s brightness, or a lit surface.',
    },
    numParam('lumMix', 'Photo brightness', [0, 1, 0.01], 0.25, {
      when: [source('depth')],
      symbol: 'm',
      hint: 'How much of the photo’s own brightness is mixed into the depth.',
    }),
    numParam('ambient', 'Ambient', [0, 0.5, 0.01], 0.08, {
      when: [source('light')],
      symbol: 'a',
      hint: 'Light the surface keeps where the key light does not reach.',
    }),
    { ...azParam(-144), when: [source('light')] },
    { ...elParam(33), when: [source('light')] },
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'clay', label: 'Clay', params: { source: 'light', levels: 2, palette: 'ember' } },
    { id: 'gameboy', label: 'Game Boy', params: { levels: 4, palette: 'gameboy', cell: '4' } },
  ],
};

export const INK: LookInfo = {
  id: 'ink',
  label: 'Ink',
  family: 'print',
  fields: ['edges'],
  main: ['weight', 'depth', 'ink'],
  formula: ['e = clamp(edges · w) · (1 − d + d · eq) · clamp(mask + o)', 'colour = mix(ink, paper, 1 − e)'],
  params: [
    numParam('weight', 'Line weight', [0.5, 3, 0.01], 1.6, {
      symbol: 'w',
      hint: 'How strongly the detected edges print.',
    }),
    numParam('depth', 'Depth weighting', [0, 1, 0.01], 0.65, {
      symbol: 'd',
      hint: 'Makes lines heavier where the subject is closer: 0 prints every edge alike.',
    }),
    colorParam('ink', 'Ink', '#14121e', { hint: 'Colour of the lines.' }),
    colorParam('paper', 'Paper', '#f4ecdc', { hint: 'Colour of the page.' }),
    numParam('outside', 'Background lines', [0, 1, 0.01], 0.25, {
      when: [HAS_BACKGROUND],
      symbol: 'o',
      hint: 'How much of the edges outside the subject still print.',
    }),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'night', label: 'Night', params: { ink: '#f4ecdc', paper: '#14121e' } },
  ],
};

export const INK_TOPO: LookInfo = {
  id: 'ink-topo',
  label: 'Ink topo',
  family: 'print',
  fields: ['edges'],
  main: ['n', 'weight', 'palette'],
  formula: ['c = k · contour(eq · n) · mask,  e = clamp(edges · w)', 'colour = palette(max(c, e))'],
  params: [
    numParam('n', 'Lines', [10, 80, 1], 40, {
      symbol: 'n',
      hint: 'Number of depth contour lines across the subject.',
    }),
    numParam('weight', 'Edge weight', [0.5, 3, 0.01], 1.4, {
      symbol: 'w',
      hint: 'How strongly the detected edges print.',
    }),
    ...paletteParams(['ink-topo', 'mono', 'sunset'], 'ink-topo'),
    numParam('contour', 'Contour', [0, 1, 0.01], 0.55, {
      symbol: 'k',
      hint: 'Strength of the contour lines against the edges.',
    }),
    numParam('width', 'Line width', [0.5, 2, 0.01], 0.9, {
      hint: 'Width of the contour lines, relative to the local slope.',
    }),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'mono', label: 'Mono', params: { palette: 'mono' } },
  ],
};

export const PRINT_LOOKS: LookInfo[] = [DITHER, INK, INK_TOPO];
