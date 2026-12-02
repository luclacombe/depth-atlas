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

/** M8 (engine.md §4.4): the fields a field view can show, each through a fixed colour map. */
export const FIELD_VIEWS = ['depth', 'eq', 'mask', 'normals', 'edges', 'dino', 'spectrum'] as const;
export type FieldView = (typeof FIELD_VIEWS)[number];

/** M8 (engine.md §6.5): how look B combines with look A, C = lerp(A, X, α·m). */
export const BLEND_MODES = ['chroma', 'multiply', 'over'] as const;
/** m = 1, the mask, or 1 - mask. */
export const BLEND_WHERE = ['all', 'subject', 'background'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export type BlendWhere = (typeof BLEND_WHERE)[number];
/** One look of a compose, with resolved params. */
export interface Layer {
  look: LookId;
  params: Params;
}
/** mix = α, 0..1. */
export interface Blend {
  mode: BlendMode;
  where: BlendWhere;
  mix: number;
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
  /** Downscale of the last render or render2 (avatar rail). M8: after render2, `layer` gives A or B alone. */
  toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap>;
  exportPNG(size: number): Promise<Blob>; // last render (or render2) as PNG, size <= REF_SIZE
  dispose(): void;
}

/**
 * Renderer with the M8 additions (engine.md §4.4, §6.5), which the engine needs. Apart from Renderer only while the
 * v0 UI draws without the engine: its test fake implements Renderer, and the M8 UI unit folds the two together.
 */
export interface EngineRenderer extends Renderer {
  /** A and B into two layer targets, then C = lerp(A, X, α·m) into the render target. Throws FieldsMissing for the
   * first look (A, then B) that reads a group not added. */
  render2(a: Layer, b: Layer, blend: Blend): void;
  /** Draws one field into the canvas; false, drawing nothing, when it cannot (its group is missing, no photo yet,
   * context lost). Never touches the last render, which toBitmap and exportPNG keep giving. */
  drawField(view: FieldView): boolean;
  /** Exactly the views drawField would draw now. */
  fieldViews(): FieldView[];
}
export type CreateEngineRenderer = (canvas: HTMLCanvasElement) => EngineRenderer; // throws WebGL2Unavailable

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
