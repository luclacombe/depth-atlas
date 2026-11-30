// App state: one reducer (docs/spec/ui.md §3). M1 keeps the flow; the M2 UI session adds the editor state.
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

export interface State {
  stage: Stage;
  source?: Source;
  crop?: CropBox;
  /** Crop the current signals were computed for (Change crop recomputes only if it differs). */
  computedCrop?: CropBox;
  signalsReady: boolean;
  effect: EffectId;
  params: Params;
  presetId: string | 'custom';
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
  | { type: 'setLook'; effect: EffectId; params: Params; presetId: string | 'custom' };

export function initialState(effect: EffectId, params: Params, presetId: string): State {
  return { stage: 'start', signalsReady: false, effect, params, presetId, downloads: {}, steps: {} };
}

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
      return { ...initialState(s.effect, s.params, s.presetId), downloads: s.downloads, backend: s.backend };
    case 'setLook':
      return { ...s, effect: a.effect, params: a.params, presetId: a.presetId };
  }
}
