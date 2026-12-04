// Fourier family (docs/spec/looks.md §3.6): phase and band-pass images of the photo and its depth (field group
// `fourier`, computed once per photo; the params below only recolour it). Pure data, DOM-free.
import type { LookInfo, Param } from '@/core/effects';
import { numParam, paletteParams } from '../params-kit';

const PALETTES = ['sunset', 'accent', 'grey'];

const gamma = (def: number, [min, max]: [number, number]): Param =>
  numParam('gamma', 'Gamma', [min, max, 0.01], def, {
    symbol: 'γ',
    hint: 'Contrast curve: below 1 lifts the dark detail, above 1 deepens it.',
  });

export const FOURIER_RGB: LookInfo = {
  id: 'fourier-rgb',
  label: 'Phase',
  family: 'fourier',
  fields: ['fourier'],
  main: ['gamma', 'order'],
  formula: [
    'c_k = |IFFT(F_k / |F_k|)|^γ, for k = photo, depth, n_x',
    'phase only: every frequency keeps its angle and loses its size',
  ],
  params: [
    gamma(0.55, [0.3, 1]),
    {
      id: 'order',
      label: 'Channels',
      kind: 'select',
      options: [
        { value: 'rgb', label: 'Photo, depth, normals' },
        { value: 'gbr', label: 'Depth, normals, photo' },
        { value: 'brg', label: 'Normals, photo, depth' },
      ],
      default: 'rgb',
      hint: 'Which phase image goes to red, green and blue, in that order.',
    },
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'gbr', label: 'Shifted', params: { order: 'gbr' } },
  ],
};

export const FOURIER_SWAP: LookInfo = {
  id: 'fourier-swap',
  label: 'Swap',
  family: 'fourier',
  fields: ['fourier'],
  main: ['palette', 'gamma'],
  formula: ['x = IFFT(|F_photo| · F_depth / |F_depth|)', 'colour = palette(x^γ)'],
  params: [...paletteParams(PALETTES, 'sunset'), gamma(1, [0.5, 2])],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'accent', label: 'Accent', params: { palette: 'accent' } },
  ],
};

export const FOURIER_BAND: LookInfo = {
  id: 'fourier-band',
  label: 'Band-pass',
  family: 'fourier',
  fields: ['fourier'],
  main: ['band', 'palette', 'gain'],
  formula: [
    'b = IFFT(F_photo · exp(−((|f| − f_c) / w)²)), a ring of frequencies',
    'colour = b · palette(0.2 + 0.8 · eq) · gain',
  ],
  params: [
    {
      id: 'band',
      label: 'Band',
      kind: 'select',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'mid', label: 'Mid' },
        { value: 'high', label: 'High' },
      ],
      default: 'mid',
      // Precomputed (engine.md 4.2): a slider would need a new FFT per step.
      hint: 'Which ring of spatial frequencies is kept: low is broad swells, high is fine ripples.',
    },
    ...paletteParams(PALETTES, 'sunset'),
    numParam('gain', 'Gain', [0.5, 2, 0.01], 1.2, { hint: 'Brightness of the result.' }),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'fine', label: 'Fine', params: { band: 'high' } },
  ],
};

export const FOURIER_LOOKS: LookInfo[] = [FOURIER_RGB, FOURIER_SWAP, FOURIER_BAND];
