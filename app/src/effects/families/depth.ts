// Depth family (docs/spec/looks.md §3.1): looks that show depth itself. Pure data, DOM-free (the CLI imports it).
// `normals` is the pattern for looks after v0 (effects/README.md): params from effects/params-kit.ts, uniforms by
// the rule, shader in shaders/normals.frag.glsl, program in depth.gl.ts, twin in explore/appref/looks_depth.py.
import type { LookInfo } from '@/core/effects';
import { bgParam, bumpParam, paletteParam } from '../params-kit';

export const DEPTH: LookInfo = {
  id: 'depth',
  label: 'Depth',
  family: 'depth',
  fields: [],
  main: ['style', 'palette', 'invert'],
  formula: [
    't = eq · mask (subject) or t = depth (scene)',
    'colour = palette(t), or palette(1 − t) inverted',
  ],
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
      hint: 'Subject: depth equalised over the subject, which fills the range; scene: the raw depth of the frame.',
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
      // The ids are PALETTES ids; the depth shader keeps its own constants (its goldens must not change).
      palette: true,
      hint: 'Colour ramp from far (0) to near (1).',
    },
    { id: 'invert', label: 'Invert', kind: 'boolean', default: false, hint: 'Swaps near and far.' },
  ],
  presets: [
    { id: 'sunset', label: 'Sunset', params: {} },
    { id: 'subject', label: 'Subject', params: { palette: 'grey' } },
    { id: 'raw', label: 'Raw', params: { style: 'scene', palette: 'grey' } },
  ],
};

export const NORMALS: LookInfo = {
  id: 'normals',
  label: 'Normals',
  family: 'depth',
  fields: [],
  main: ['bump', 'bg'],
  formula: ['n′ = normalize(b · n_x, b · n_y, n_z)', 'colour = n′ / 2 + ½ on the subject'],
  params: [bumpParam(), bgParam('#000000')],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'soft', label: 'Soft', params: { bump: 0.5, bg: '#0d1117' } },
  ],
};

export const RELIEF: LookInfo = {
  id: 'relief',
  label: 'Relief',
  family: 'depth',
  fields: ['relief'],
  main: ['palette', 'invert', 'bg'],
  formula: ['R = CLAHE(eq + 0.08 · detail(depth))', 'colour = palette(R), or palette(1 − R) inverted'],
  params: [
    paletteParam(['grey', 'sunset'], 'grey'),
    {
      id: 'invert',
      label: 'Invert',
      kind: 'boolean',
      default: false,
      hint: 'Swaps near and far.',
    },
    bgParam('#000000'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'sunset', label: 'Sunset', params: { palette: 'sunset', bg: '#0e0c22' } },
  ],
};

export const DEPTH_LOOKS: LookInfo[] = [DEPTH, NORMALS, RELIEF];
