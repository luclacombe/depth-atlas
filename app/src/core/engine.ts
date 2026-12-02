// Contract (docs/spec/engine.md §5): the engine sits between a UI (the app, ?dev=looks, the ?cli=1 page) and the
// two workers. It owns one photo's state and the subject mode, and knows what each look needs.
import type { LookId } from './effects';
import type { ModelStore, VariantRef } from './models';
import type { Blend, CreateEngineRenderer, FieldGroup, FieldView, Layer, Params } from './renderer';
import type { CropBox } from './signals';
import type { Progress, SignalsApi } from './signals-api';

/** Where the mask comes from: MODNet, BiRefNet_lite, or nothing (mask = 1 everywhere). */
export const SUBJECT_MODES = ['person', 'scene', 'object'] as const;
export type SubjectMode = (typeof SUBJECT_MODES)[number];

export type EngineProgress = Progress | { stage: 'fields'; group: 'base' | FieldGroup; done: boolean };

export interface Readiness {
  ready: boolean; // render() would work now
  /**
   * Missing models, each with the variant this device needs, ready for store.download. optional = web-optional,
   * which needs the user's consent first.
   */
  downloads: (VariantRef & { label: string; bytes: number; optional: boolean })[];
}

export interface Engine {
  /** New photo or new crop: crop, depth, the mode's mask, base fields. Replaces everything cached. */
  setPhoto(
    bitmap: ImageBitmap,
    crop: CropBox,
    subject: SubjectMode,
    onProgress: (p: EngineProgress) => void,
    signal?: AbortSignal,
  ): Promise<{ subjectFound: boolean }>;
  /** Same photo, other mode: runs the mask model if this mode has no cached mask, then re-derives. */
  setSubject(
    subject: SubjectMode,
    onProgress: (p: EngineProgress) => void,
    signal?: AbortSignal,
  ): Promise<{ subjectFound: boolean }>;
  readonly subject: SubjectMode;
  /** What a look (and optionally another mode) still needs on this device. Never downloads. */
  readiness(target: { look?: LookId; subject?: SubjectMode }): Promise<Readiness>;
  /** Runs the models and derives the field groups the look needs, downloading web-default models if absent. */
  prepare(look: LookId, onProgress: (p: EngineProgress) => void, signal?: AbortSignal): Promise<void>;
  render(look: LookId, params: Params): void; // throws FieldsMissing until prepare(look) resolved
  /** M8, compose (§6.5): looks A and B combined by a blend. Throws FieldsMissing until both looks are prepared. */
  render2(a: Layer, b: Layer, blend: Blend): void;
  /** M8, field views (§4.4): draws one field into the canvas. False, drawing nothing, when its group is not computed. */
  renderField(view: FieldView): boolean;
  /** M8: the views renderField can draw now (the base views once a photo is set, plus those of computed groups). */
  fieldViews(): FieldView[];
  /** The last render or render2 (never a field view); after render2, `layer` gives A or B alone (M8, compose tiles). */
  toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap>;
  exportPNG(size: number): Promise<Blob>; // the last render or render2
  /** A copy of the current crop (the compare view). */
  original(): Uint8ClampedArray | undefined;
  dispose(): void;
}

export interface EngineDeps {
  signals: SignalsApi;
  store: ModelStore;
  createRenderer: CreateEngineRenderer;
}
export type CreateEngine = (canvas: HTMLCanvasElement, deps: EngineDeps) => Engine;
