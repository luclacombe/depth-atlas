// App state: one reducer (docs/spec/ui.md §3): the flow (start -> crop -> processing -> editor) and the look
// (effect + params + preset). Rendering is a side effect of this state, never part of it.
import type { ParamValue } from '@/core/effects';
import type { EffectId, Params } from '@/core/renderer';
import type { CropBox } from '@/core/signals';
import type { Progress } from '@/core/signals-api';

export type Stage = 'start' | 'crop' | 'processing' | 'editor';

export interface Source {
  bitmap: ImageBitmap;
  /** Object URL of the decoded (EXIF-oriented, <= 2048 px) image, shown by the cropper. */
  url: string;
  name: string;
}

export interface DownloadState {
  loaded: number;
  total: number;
}

export interface Look {
  params: Params;
  presetId: string | 'custom';
  basePreset: string;
}

export interface State {
  stage: Stage;
  source?: Source;
  crop?: CropBox;
  /** Crop the current signals were computed for (Change crop recomputes only if it differs). */
  computedCrop?: CropBox;
  signalsReady: boolean;
  effect: EffectId;
  params: Params;
  /** The active preset, or 'custom' once a param was edited (or the look was shuffled). */
  presetId: string | 'custom';
  /** The preset the current look started from: Reset returns to it, and "Custom (from X)" names it. */
  basePreset: string;
  /** The last look of each other effect, so switching tabs and back keeps the user's edits. */
  looks: Partial<Record<EffectId, Look>>;
  downloads: Record<string, DownloadState>;
  steps: { depth?: boolean; mask?: boolean };
  backend?: 'webgpu' | 'wasm';
  error?: string;
}

export type Action =
  | { type: 'loaded'; source: Source; crop: CropBox }
  | { type: 'cropChanged'; crop: CropBox }
  | { type: 'process' }
  | { type: 'progress'; progress: Progress }
  | { type: 'computed'; backend: 'webgpu' | 'wasm' }
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'cancelled' }
  | { type: 'changeCrop' }
  | { type: 'reset' }
  /** Replace the look (preset chip, Reset, Shuffle, a restored link). Another effect's look is remembered. */
  | { type: 'setLook'; effect: EffectId; params: Params; presetId: string | 'custom'; basePreset?: string }
  /** Switch effect: its remembered look, else `fallback` (its default look). */
  | { type: 'selectEffect'; effect: EffectId; fallback: Look }
  /** One param edited: the look becomes 'custom'. The value is validated by the caller. */
  | { type: 'setParam'; id: string; value: ParamValue };

export function initialState(effect: EffectId, params: Params, presetId: string): State {
  return {
    stage: 'start',
    signalsReady: false,
    effect,
    params,
    presetId,
    basePreset: presetId,
    looks: {},
    downloads: {},
    steps: {},
  };
}

const lookOf = (s: State): Look => ({ params: s.params, presetId: s.presetId, basePreset: s.basePreset });

/** The current look stored under its effect (when leaving that effect). */
const remember = (s: State, next: EffectId) =>
  next === s.effect ? s.looks : { ...s.looks, [s.effect]: lookOf(s) };

/** Same crop within 1 px: the cropper's pixel round trip may move a box it was given by a pixel, which is not
 * worth recomputing the signals for. */
export const sameCrop = (a?: CropBox, b?: CropBox) =>
  !!a && !!b && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.size - b.size) <= 1;

export function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'loaded':
      return {
        ...s,
        stage: 'crop',
        source: a.source,
        crop: a.crop,
        computedCrop: undefined,
        signalsReady: false,
        error: undefined,
      };
    case 'cropChanged':
      return { ...s, crop: a.crop };
    case 'process':
      return { ...s, stage: 'processing', steps: {}, error: undefined };
    case 'progress': {
      const p = a.progress;
      if (p.stage === 'download')
        return { ...s, downloads: { ...s.downloads, [p.model]: { loaded: p.loaded, total: p.total } } };
      if (p.stage === 'backend') return { ...s, backend: p.backend };
      return { ...s, steps: { ...s.steps, [p.stage]: p.done } };
    }
    case 'computed':
      return { ...s, backend: a.backend };
    case 'ready':
      // computedCrop only once the renderer holds the new signals: a failed setSignals must not make "Try
      // again" reuse the previous crop's signals.
      return { ...s, stage: 'editor', signalsReady: true, computedCrop: s.crop, error: undefined };
    case 'error':
      return { ...s, error: a.message };
    case 'cancelled':
      return { ...s, stage: s.source ? 'crop' : 'start', error: undefined };
    case 'changeCrop':
      return s.source ? { ...s, stage: 'crop' } : s;
    case 'reset':
      // A new photo keeps the look (all of it) and what is already downloaded.
      return {
        ...initialState(s.effect, s.params, s.presetId),
        basePreset: s.basePreset,
        looks: s.looks,
        downloads: s.downloads,
        backend: s.backend,
      };
    case 'setLook': {
      const basePreset = a.basePreset ?? (a.presetId === 'custom' ? s.basePreset : a.presetId);
      return {
        ...s,
        looks: remember(s, a.effect),
        effect: a.effect,
        params: a.params,
        presetId: a.presetId,
        basePreset,
      };
    }
    case 'selectEffect': {
      if (a.effect === s.effect) return s;
      const look = s.looks[a.effect] ?? a.fallback;
      return { ...s, looks: remember(s, a.effect), effect: a.effect, ...look };
    }
    case 'setParam':
      if (s.params[a.id] === a.value) return s;
      return { ...s, params: { ...s.params, [a.id]: a.value }, presetId: 'custom' };
  }
}
