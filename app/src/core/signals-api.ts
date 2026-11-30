// Contract (docs/spec/README.md §3, M5: docs/spec/engine.md §3.5): worker facade, implemented in signals/.
import type { CropBox, RawSignals } from './signals';

/** One model run on a crop (M5). The catalogue (models/catalogue.ts) names the model for each task. */
export type Task = 'depth' | 'mask-person' | 'mask-object' | 'edges' | 'features';

/** DINOv2 patch features: grid * grid * dims floats, row-major, the CLS token dropped. */
export interface Features {
  grid: number;
  dims: number;
  data: Float32Array;
}

/** What run() resolves to per task; every Float32Array is REF_SIZE * REF_SIZE. */
export interface TaskOutputs {
  depth: Float32Array;
  'mask-person': Float32Array;
  'mask-object': Float32Array;
  edges: Float32Array;
  features: Features;
}

export interface SignalsApi {
  decode(file: File): Promise<ImageBitmap>; // EXIF-oriented, long side <= 2048
  compute(
    bitmap: ImageBitmap,
    crop: CropBox,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<RawSignals>;
  /** M5: the user's square, resized to REF_SIZE, RGBA8 (as compute() does first). */
  crop(bitmap: ImageBitmap, crop: CropBox): Promise<Uint8ClampedArray>;
  /**
   * M5: one model task on a REF_SIZE crop. Downloads a missing web-default model; a missing web-optional one
   * rejects with ModelNotInstalled.
   */
  run<T extends Task>(
    task: T,
    image: Uint8ClampedArray,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<TaskOutputs[T]>;
}

export type Progress =
  | { stage: 'download'; model: string; loaded: number; total: number } // model: the catalogue label
  | { stage: 'depth' | 'mask' | 'edges' | 'features'; done: boolean } // 'mask' covers both mask tasks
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

/**
 * M5: a web-optional model (or variant) is not on this device. Never downloaded without the user's consent, so
 * the caller asks (with the size) and downloads it through the ModelStore.
 */
export class ModelNotInstalled extends Error {
  override name = 'ModelNotInstalled';
  constructor(
    readonly model: string, // catalogue id
    readonly bytes: number, // download size of the missing variant
  ) {
    super(`${model} is not installed (${bytes} bytes)`);
  }
}
