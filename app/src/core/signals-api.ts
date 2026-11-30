// Contract (docs/spec/README.md §3): worker facade, implemented in signals/.
import type { CropBox, RawSignals } from './signals';

export interface SignalsApi {
  decode(file: File): Promise<ImageBitmap>; // EXIF-oriented, long side <= 2048
  compute(
    bitmap: ImageBitmap,
    crop: CropBox,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<RawSignals>;
}

export type Progress =
  | { stage: 'download'; model: string; loaded: number; total: number }
  | { stage: 'depth' | 'mask'; done: boolean }
  // M1 addition: the backend an attempt runs on, sent before it starts (again on the WASM fallback), so the UI
  // can say "slower mode" while the user waits.
  | { stage: 'backend'; backend: 'webgpu' | 'wasm' };

// Typed errors (docs/spec/signals.md §2), so the UI can tell them apart with `instanceof` or `name`.

/** The browser could not decode the file. `supported` lists the types that work everywhere. */
export class UnsupportedFormat extends Error {
  override name = 'UnsupportedFormat';
  readonly supported = ['image/jpeg', 'image/png', 'image/webp'];
}

/** A model could not be downloaded or its session could not be created. The UI offers a retry. */
export class ModelLoadFailed extends Error {
  override name = 'ModelLoadFailed';
}

/** The device ran out of (GPU or WASM) memory on both backends. */
export class OutOfMemory extends Error {
  override name = 'OutOfMemory';
}

/** compute() was aborted through its AbortSignal. */
export class Cancelled extends Error {
  override name = 'Cancelled';
  constructor(message = 'Cancelled') {
    super(message);
  }
}
