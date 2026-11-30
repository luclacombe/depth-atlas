// Contract (docs/spec/README.md §3, M5: docs/spec/engine.md §4.3). Changing it needs a note in the PR and a spec
// update.
import type { LookId, ParamValue } from './effects';
import type { RawSignals } from './signals';
import type { Features } from './signals-api';

export type Params = Record<string, ParamValue>;

/** Fields a look may read beyond the base textures, derived per photo and mode only when a look first needs them. */
export type FieldGroup = 'relief' | 'tone' | 'fourier' | 'edges' | 'dino';
/** The model output each group is derived from (undefined: derived from the base fields alone). */
export interface FieldInputs {
  relief: undefined;
  tone: undefined;
  fourier: undefined;
  edges: Float32Array;
  dino: Features;
}

// One WebGL2 context per renderer, bound to the preview canvas it was created with.
// Every render happens at REF_SIZE off-screen; everything else is a downscale of that one image.
export type CreateRenderer = (canvas: HTMLCanvasElement) => Renderer; // throws WebGL2Unavailable
export interface Renderer {
  /** Derive (worker) + upload the base fields. Drops every field group. M5: resolves whether a subject was found. */
  setSignals(raw: RawSignals): Promise<{ subjectFound: boolean }>;
  /** M5: derive one field group for the current photo and mode (derive worker) and upload it. */
  addFields<G extends FieldGroup>(group: G, input: FieldInputs[G]): Promise<void>;
  hasFields(group: FieldGroup): boolean;
  /** Renders at REF_SIZE, draws a downscale into the canvas. M5: throws FieldsMissing if a group was not added. */
  render(look: LookId, params: Params): void;
  toBitmap(size: number): Promise<ImageBitmap>; // downscale of the last render (avatar rail)
  exportPNG(size: number): Promise<Blob>; // last render as PNG, size <= REF_SIZE
  dispose(): void;
}

/** Thrown by CreateRenderer when the browser has no WebGL2. The UI shows a plain message instead of the drop zone. */
export class WebGL2Unavailable extends Error {
  override name = 'WebGL2Unavailable';
  constructor(message = 'WebGL2 is not available in this browser.') {
    super(message);
  }
}

/** render() was asked for a look whose field groups were not added (yet, or since a context loss): prepare it. */
export class FieldsMissing extends Error {
  override name = 'FieldsMissing';
  constructor(
    readonly look: LookId,
    readonly groups: FieldGroup[],
  ) {
    super(`${look} needs ${groups.join(', ')}`);
  }
}

export type { EffectId } from './effects'; // kept: the v0 UI imports EffectId from here until M8
