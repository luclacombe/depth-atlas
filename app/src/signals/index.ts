// SignalsApi facade (docs/spec/signals.md). The main thread only decodes and talks to the worker.
import type { CropBox, RawSignals } from '@/core/signals';
import {
  Cancelled,
  ModelLoadFailed,
  OutOfMemory,
  UnsupportedFormat,
  type Progress,
  type SignalsApi,
} from '@/core/signals-api';
import {
  BROADCAST,
  type Backend,
  type FailMode,
  type FromWorker,
  type Timings,
  type ToWorker,
} from './protocol';

export { MODELS, TRANSFORMERS_VERSION, dtypesFor } from './models';
export type { Backend, FailMode, Timings } from './protocol';

export const MAX_DECODE_SIDE = 2048;

export interface SignalsOptions {
  /** Skip WebGPU detection (tests, dev page). */
  backend?: Backend;
  /** Debug: make the WebGPU worker fail on purpose to exercise the WASM fallback. */
  failWebGPU?: FailMode;
}

export interface SignalsController extends SignalsApi {
  /** Backend the next compute() will start on ('webgpu' until a WebGPU failure, then 'wasm'). */
  backend(): Promise<Backend>;
  /** Detailed timings of the last successful compute() (dev page). */
  lastTimings(): Timings | undefined;
  /** Every backend switch so far, e.g. ['webgpu failed: ...'] (dev page). */
  fallbacks(): string[];
  dispose(): void;
}

/** Natural (EXIF-oriented) size of an image file, read from an <img> without forcing a full decode. */
function naturalSize(file: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image decode failed'));
    };
    img.src = url;
  });
}

/** Long side capped at MAX_DECODE_SIDE, aspect kept, at least 1 px. */
export function decodeSize(
  width: number,
  height: number,
  max = MAX_DECODE_SIDE,
): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Decode at the target size (a 48 MP photo decoded in full is ~190 MB), EXIF-oriented.
 * Whatever the browser can decode is accepted (Safari decodes HEIC); a failure is UnsupportedFormat.
 */
export async function decode(file: File): Promise<ImageBitmap> {
  try {
    const nat = await naturalSize(file);
    if (!nat.width || !nat.height) throw new Error('empty image');
    const size = decodeSize(nat.width, nat.height);
    return await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: 'high',
    });
  } catch (e) {
    throw new UnsupportedFormat(
      `This file could not be read as an image (${file.type || 'unknown type'}). Use JPEG, PNG or WebP.`,
      { cause: e },
    );
  }
}

/** Top-centred square of side min(W, H): the crop the UI starts with. */
export function defaultCrop(width: number, height: number): CropBox {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: 0, size };
}

async function detectBackend(): Promise<Backend> {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return adapter ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

interface Pending {
  resolve: (r: { raw: RawSignals; timings: Timings }) => void;
  reject: (e: { name: string; message: string }) => void;
  onProgress: (p: Progress) => void;
}

/** One module worker bound to one backend. */
class SignalsWorker {
  private worker: Worker;
  private pending = new Map<number, Pending>();
  private seq = 0;
  dead = false;

  constructor(
    readonly backend: Backend,
    failWebGPU?: FailMode,
  ) {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: `signals-${backend}`,
    });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.failAll({ name: 'ModelLoadFailed', message: e.message || 'signals worker crashed' });
    };
    this.send({ type: 'init', config: { backend, failWebGPU } });
  }

  private send(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private onMessage(m: FromWorker) {
    if (m.type === 'progress' && m.id === BROADCAST) {
      // model downloads are shared by every compute waiting on them
      for (const p of this.pending.values()) p.onProgress(m.progress);
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') p.onProgress(m.progress);
    else {
      this.pending.delete(m.id);
      if (m.type === 'result') p.resolve({ raw: m.raw, timings: m.timings });
      else p.reject({ name: m.name, message: m.message });
    }
  }

  private failAll(err: { name: string; message: string }) {
    this.dead = true;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  run(bitmap: ImageBitmap, crop: CropBox, onProgress: (p: Progress) => void, signal?: AbortSignal) {
    const id = ++this.seq;
    return new Promise<{ raw: RawSignals; timings: Timings }>((resolve, reject) => {
      if (signal?.aborted) return reject({ name: 'Cancelled', message: 'Cancelled' });
      this.pending.set(id, { resolve, reject, onProgress });
      // The bitmap is structured-cloned (copied), not transferred: the caller's own copy stays usable.
      this.send({ type: 'compute', id, bitmap, crop });
      // Cancel returns at once, even mid-download: the worker drops the job at its next step, and keeps loading
      // the models in the background so the next compute() reuses them.
      signal?.addEventListener(
        'abort',
        () => {
          if (!this.pending.delete(id)) return;
          this.send({ type: 'cancel', id });
          reject({ name: 'Cancelled', message: 'Cancelled' });
        },
        { once: true },
      );
    });
  }

  terminate() {
    this.worker.terminate();
    this.failAll({ name: 'Cancelled', message: 'worker terminated' });
  }
}

function typedError(e: { name: string; message: string }): Error {
  switch (e.name) {
    case 'Cancelled':
      return new Cancelled();
    case 'OutOfMemory':
      return new OutOfMemory(e.message);
    case 'ModelLoadFailed':
      return new ModelLoadFailed(e.message);
    default:
      return new ModelLoadFailed(`Processing failed: ${e.message}`);
  }
}

export function createSignalsApi(opts: SignalsOptions = {}): SignalsController {
  let backendP: Promise<Backend> | undefined;
  let worker: SignalsWorker | undefined;
  let timings: Timings | undefined;
  const fallbacks: string[] = [];

  const backend = () => (backendP ??= opts.backend ? Promise.resolve(opts.backend) : detectBackend());

  function workerFor(b: Backend): SignalsWorker {
    if (worker && (worker.backend !== b || worker.dead)) {
      worker.terminate();
      worker = undefined;
    }
    return (worker ??= new SignalsWorker(b, opts.failWebGPU));
  }

  /** A worker that failed is poisoned (transformers.js promise chains): replace it before the next compute(). */
  function retire() {
    worker?.terminate();
    worker = undefined;
  }

  async function attempt(
    b: Backend,
    bitmap: ImageBitmap,
    crop: CropBox,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ) {
    onProgress({ stage: 'backend', backend: b });
    // Copy, never transfer: the worker gets its own bitmap; the UI's stays intact.
    const copy = await createImageBitmap(bitmap);
    try {
      if (signal?.aborted) throw new Cancelled();
      return await workerFor(b).run(copy, crop, onProgress, signal);
    } finally {
      copy.close(); // our copy; the worker received a structured clone of it
    }
  }

  return {
    decode,

    async compute(bitmap, crop, onProgress, signal) {
      if (signal?.aborted) throw new Cancelled();
      const t0 = performance.now();
      let b = await backend();
      if (signal?.aborted) throw new Cancelled();
      let res: { raw: RawSignals; timings: Timings };
      try {
        res = await attempt(b, bitmap, crop, onProgress, signal);
      } catch (e) {
        const err = e as { name: string; message: string };
        if (err.name === 'Cancelled' || signal?.aborted) throw new Cancelled();
        retire();
        if (b !== 'webgpu') throw typedError(err);
        // WebGPU failed (session creation, inference, OOM): fresh worker in WASM mode, then retry once.
        fallbacks.push(`webgpu failed (${err.name}): ${err.message.slice(0, 200)}`);
        b = 'wasm';
        backendP = Promise.resolve(b);
        try {
          res = await attempt(b, bitmap, crop, onProgress, signal);
        } catch (e2) {
          const err2 = e2 as { name: string; message: string };
          if (err2.name !== 'Cancelled') retire();
          throw typedError(err2);
        }
      }
      timings = res.timings;
      return { ...res.raw, meta: { ...res.raw.meta, ms: performance.now() - t0 } };
    },

    // M5 contract stubs (engine.md §3.5): unit U3 builds them.
    crop: async () => {
      throw new Error('crop(): not built yet (M5 U3)');
    },
    run: async (task) => {
      throw new Error(`run(${task}): not built yet (M5 U3)`);
    },

    backend,
    lastTimings: () => timings,
    fallbacks: () => [...fallbacks],
    dispose: () => retire(),
  };
}
