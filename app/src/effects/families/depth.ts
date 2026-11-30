// Depth family (docs/spec/looks.md §3.1): looks that show depth itself. Pure data, DOM-free (the CLI imports it).
import type { LookInfo } from '@/core/effects';

export const DEPTH: LookInfo = {
  id: 'depth',
  label: 'Depth',
  family: 'depth',
  fields: [],
  main: ['style', 'palette', 'invert'],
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

export const DEPTH_LOOKS: LookInfo[] = [DEPTH];
