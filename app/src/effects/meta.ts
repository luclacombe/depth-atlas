// The look index (docs/spec/engine.md §6.2): concatenates effects/families/*.ts, where the looks live. Pure data and
// DOM-free, so the CLI can import it in Node (meta.test.ts runs in the node environment to keep it so).
// The v0 UI never imports this file: main.tsx passes the looks in as a prop.
import type { Family, LookId, LookInfo } from '@/core/effects';
import { DEPTH, DEPTH_LOOKS } from './families/depth';
import { FEATURES_LOOKS } from './families/features';
import { FOURIER_LOOKS } from './families/fourier';
import { BANDS, LINES_LOOKS, MOIRE, TOPO } from './families/lines';
import { PRINT_LOOKS } from './families/print';
import { SHADING_LOOKS } from './families/shading';

// effects/programs.ts and the v0 tests import the v0 looks from here
export { BANDS, DEPTH, MOIRE, TOPO };

/** Display order = array order. Names settled in docs/spec/ui.md (decision 11). */
export const FAMILIES: Family[] = [
  { id: 'depth', label: 'Depth' },
  { id: 'lines', label: 'Lines' },
  { id: 'shading', label: 'Shading' },
  { id: 'print', label: 'Print' },
  { id: 'features', label: 'Features' },
  { id: 'fourier', label: 'Fourier' },
];

/** Every look, grouped by family in FAMILIES order. */
export const LOOKS: LookInfo[] = [
  ...DEPTH_LOOKS,
  ...LINES_LOOKS,
  ...SHADING_LOOKS,
  ...PRINT_LOOKS,
  ...FEATURES_LOOKS,
  ...FOURIER_LOOKS,
];

/** For ids from outside (URL, CLI): LookId is a plain string. */
export const isLookId = (id: unknown): id is LookId => LOOKS.some((l) => l.id === id);

/** @deprecated M5 transition only: the v0 four in v0 tab order, which the v0 UI lists. Removed in M8. */
export const EFFECTS: LookInfo[] = [DEPTH, MOIRE, BANDS, TOPO];
