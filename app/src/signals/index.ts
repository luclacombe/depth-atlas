// SignalsApi facade (docs/spec/signals.md; M5: docs/spec/engine.md §3). The main thread decodes and crops, reads
// model bytes from the ModelStore (downloading a web-default model first) and hands them to two workers:
// - the main worker runs depth, MODNet, TEED and DINOv2. On any WebGPU failure it is replaced by a WASM worker for
//   the rest of the session, which reloads only the sessions it needs (as v0);
// - the object worker runs BiRefNet alone: the largest model (3.2 to 4.7 GB of GPU memory), and ONNX Runtime keeps a
//   worker's memory at its high-water mark, so terminating the worker is the only way to give it back. That happens
//   right after each mask (the engine caches it per photo); the next object run starts a fresh worker. Its WebGPU
//   failure moves only itself to WASM (the 512 export), never depth and MODNet.
import type { ModelStore, VariantRef } from '@/core/models';
import { REF_SIZE, type CropBox, type RawSignals } from '@/core/signals';
import {
  Cancelled,
  ModelLoadFailed,
  ModelNotInstalled,
  OutOfMemory,
  UnsupportedFormat,
  type Progress,
  type SignalsApi,
  type Task,
  type TaskOutputs,
} from '@/core/signals-api';
import { defaultStore } from '@/models';
import { modelFor, pickVariant, type ModelEntry, type ModelVariant } from '@/models/catalogue';
import type { Backend, ErrorName, FailMode, FromWorker, RunTiming, ToWorker } from './protocol';
import { TASKS } from './tasks';

export type { Backend, FailMode } from './protocol';

export const MAX_DECODE_SIDE = 2048;

/** What the facade needs of a Worker; tests pass a fake. */
export interface WorkerPort {
  postMessage(m: ToWorker, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface SignalsOptions {
  /** Where model files come from; the browser store by default. */
  store?: ModelStore;
  /** Skip WebGPU detection (tests, dev page). */
  backend?: Backend;
  /** Debug: make a WebGPU worker fail on purpose to exercise a fallback. */
  failWebGPU?: FailMode;
  /** Tests: start a fake worker instead of signals/worker.ts. */
  spawn?: (name: string) => WorkerPort;
}

/** One task's last run, for the dev page. */
export interface TaskTiming extends RunTiming {
  model: string; // repo@revision:dtype of the variant that ran
  backend: Backend;
  downloadMs?: number; // when this run waited for a download
  loadMs?: number; // when this run created the session
}

export interface SignalsController extends SignalsApi {
  /** Backend of the main worker ('webgpu' until a WebGPU failure, then 'wasm'). */
  backend(): Promise<Backend>;
  /** The model variant run(task) would use now: what to download for a web-optional model. */
  variant(task: Task): Promise<VariantRef>;
  /** The last run of each task (dev page). */
  timings(): Partial<Record<Task, TaskTiming>>;
  /** Every backend switch so far, e.g. ['main: webgpu failed: ...'] (dev page). */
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

/** The user's square resized to REF_SIZE, RGBA8 (high-quality smoothing, as v0 did in the worker). */
async function cropImage(bitmap: ImageBitmap, crop: CropBox): Promise<Uint8ClampedArray> {
  const c = new OffscreenCanvas(REF_SIZE, REF_SIZE);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2d canvas unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, REF_SIZE, REF_SIZE);
  return ctx.getImageData(0, 0, REF_SIZE, REF_SIZE).data;
}

/** A failure inside a worker (session, inference, crash), as opposed to the store's download errors. 'Replaced':
 * the worker was swapped for another while this request waited, so the caller retries on the new one. */
class WorkerFailure extends Error {
  constructor(
    readonly kind: ErrorName | 'Crashed' | 'Replaced',
    message: string,
  ) {
    super(message);
  }
}

/** The error the caller sees for a worker failure (the v0 types). */
function typed(e: WorkerFailure): Error {
  if (e.kind === 'OutOfMemory') return new OutOfMemory(e.message, { cause: e });
  if (e.kind === 'InferenceFailed')
    return new ModelLoadFailed(`Processing failed: ${e.message}`, { cause: e });
  return new ModelLoadFailed(e.message, { cause: e });
}

/** The caller's promise: settles with `p`, or rejects with Cancelled when `signal` aborts first. `p` goes on. */
function detach<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Cancelled());
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** A message to the worker before `request` numbers it (distributes over the union). */
type WithoutId<M> = M extends { id: number } ? Omit<M, 'id'> : never;
type Request = WithoutId<ToWorker>;

/** One worker on one backend, and the sessions it holds. Jobs run one at a time (`exclusive`), so the set of loaded
 * sessions seen here is always the worker's own. */
class SignalsWorker {
  readonly loaded = new Set<Task>();
  private pending = new Map<number, { resolve: (m: FromWorker) => void; reject: (e: Error) => void }>();
  private seq = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private stopped?: Error;

  constructor(
    readonly backend: Backend,
    private port: WorkerPort,
    fail?: 'load' | 'infer',
  ) {
    port.onmessage = ({ data: m }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === 'error') p.reject(new WorkerFailure(m.name, m.message));
      else p.resolve(m);
    };
    port.onerror = (e) => {
      e.preventDefault();
      this.stop(new WorkerFailure('Crashed', e.message || 'signals worker crashed'));
    };
    port.postMessage({ type: 'init', backend, fail }, []);
  }

  get dead() {
    return !!this.stopped;
  }

  private request(m: Request, transfer: Transferable[] = []): Promise<FromWorker> {
    if (this.stopped) return Promise.reject(this.stopped);
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.port.postMessage({ ...m, id } as ToWorker, transfer);
    });
  }

  /** Runs `fn` once the worker's previous job has settled. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(fn);
    this.queue = r.catch(() => {});
    return r;
  }

  /** Inside `exclusive`. Transfers `bytes`. Resolves the session creation time. */
  async load(task: Task, bytes: Uint8Array, inputSize?: number): Promise<number> {
    const r = await this.request({ type: 'load', task, inputSize, bytes }, [bytes.buffer]);
    this.loaded.add(task);
    return r.type === 'loaded' ? r.ms : 0;
  }

  /** Inside `exclusive`. The worker handles messages in order, so nothing waits for the release itself. */
  unload(task: Task) {
    if (!this.loaded.delete(task)) return;
    this.request({ type: 'release', task }).catch(() => {}); // a failed release only keeps memory
  }

  /** Inside `exclusive`. Copies `image`. */
  async run(task: Task, image: Uint8ClampedArray): Promise<{ output: TaskOutputs[Task]; timing: RunTiming }> {
    const r = await this.request({ type: 'run', task, image });
    if (r.type !== 'result') throw new WorkerFailure('InferenceFailed', `unexpected reply ${r.type}`);
    return r;
  }

  stop(reason: Error) {
    if (this.stopped) return;
    this.stopped = reason;
    this.port.terminate();
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }
}

const replaced = () => new WorkerFailure('Replaced', 'worker replaced');

/** Where a group of tasks runs: one worker at a time, and the backend it starts on. */
class Slot {
  private worker?: SignalsWorker;
  private chosen?: Backend;
  private disposed = false;

  constructor(
    private start: () => Promise<Backend>,
    private spawn: (b: Backend) => SignalsWorker,
  ) {}

  async backend(): Promise<Backend> {
    if (!this.chosen) {
      const b = await this.start();
      this.chosen ??= b; // a fallback during the await wins
    }
    return this.chosen;
  }

  async current(): Promise<SignalsWorker> {
    const b = await this.backend();
    if (this.disposed) throw new Cancelled();
    if (!this.worker || this.worker.dead || this.worker.backend !== b) {
      this.worker?.stop(replaced());
      this.worker = this.spawn(b);
    }
    return this.worker;
  }

  /** The worker if there is one, without starting it. */
  get existing(): SignalsWorker | undefined {
    return this.worker;
  }

  /** `w` failed: replace it. A WebGPU failure moves the slot to WASM for the rest of the session. Returns true when
   * the backend changed (a second caller failing on the same worker does not count twice). */
  failed(w: SignalsWorker): boolean {
    const moved = w.backend === 'webgpu' && this.chosen !== 'wasm';
    if (w.backend === 'webgpu') this.chosen = 'wasm';
    w.stop(replaced());
    if (this.worker === w) this.worker = undefined;
    return moved;
  }

  /** Terminate the worker once its queued jobs are done (runs in flight finish, as engine.md §3.3 wants). */
  close() {
    const w = this.worker;
    this.worker = undefined;
    void w?.exclusive(async () => w.stop(replaced()));
  }

  dispose() {
    this.disposed = true;
    this.worker?.stop(new Cancelled());
    this.worker = undefined;
  }
}

/** Session policy in the main worker (engine.md §3.3): keep the most recently used of TEED and DINOv2. */
const EVICTS: Partial<Record<Task, Task>> = { edges: 'features', features: 'edges' };

const label = (v: ModelVariant) => `${v.file.repo}@${v.file.revision.slice(0, 7)}:${v.dtype}`;

async function detectGpu(): Promise<{ webgpu: boolean; shaderF16: boolean }> {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return { webgpu: !!adapter, shaderF16: !!adapter?.features.has('shader-f16') };
  } catch {
    return { webgpu: false, shaderF16: false };
  }
}

export function createSignalsApi(opts: SignalsOptions = {}): SignalsController {
  const store = opts.store ?? defaultStore();
  const timings: Partial<Record<Task, TaskTiming>> = {};
  const fallbacks: string[] = [];
  let gpuP: Promise<{ webgpu: boolean; shaderF16: boolean }> | undefined;
  const gpu = () => (gpuP ??= detectGpu());

  // Debug failures apply on WebGPU only: 'load' and 'infer' to the main worker, 'object' (as a load failure) to the
  // object worker.
  const failFor = (role: 'main' | 'object', backend: Backend): 'load' | 'infer' | undefined => {
    const f = opts.failWebGPU;
    if (backend !== 'webgpu' || !f) return undefined;
    if (role === 'object') return f === 'object' ? 'load' : undefined;
    return f === 'object' ? undefined : f;
  };
  const spawn = (role: 'main' | 'object') => (backend: Backend) => {
    const port =
      opts.spawn?.(`signals-${role}`) ??
      (new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
        name: `signals-${role}-${backend}`,
      }) as WorkerPort);
    return new SignalsWorker(backend, port, failFor(role, backend));
  };

  async function variantFor(task: Task, backend: Backend): Promise<VariantRef> {
    const entry = modelFor(task);
    const variant = pickVariant(entry, backend, (await gpu()).shaderF16);
    if (variant === undefined) throw new Error(`${entry.id} has no ${backend} variant`);
    return { model: entry.id, variant };
  }

  const detected = async (): Promise<Backend> => opts.backend ?? ((await gpu()).webgpu ? 'webgpu' : 'wasm');
  const main = new Slot(detected, spawn('main'));
  // Starts on the detected backend, not on the main worker's current one: each worker's fallback is its own. WASM
  // when BiRefNet has no variant there (WebGPU without shader-f16).
  const object = new Slot(async () => {
    const b = await detected();
    return pickVariant(modelFor('mask-object'), b, (await gpu()).shaderF16) === undefined ? 'wasm' : b;
  }, spawn('object'));
  const slotFor = (task: Task) => (task === 'mask-object' ? object : main);

  /** Resolves true if it had to download. A web-optional model is only waited for if a download (the user's) is
   * already running; otherwise ModelNotInstalled, and the UI asks first. */
  async function ensureStored(
    entry: ModelEntry,
    ref: VariantRef,
    report: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const state = await store.state(ref);
    if (state.kind === 'ready') return false;
    if (entry.tier === 'web-optional' && state.kind !== 'downloading')
      throw new ModelNotInstalled(entry.id, entry.variants[ref.variant].file.bytes);
    await store.download(ref, (p) => report({ stage: 'download', model: entry.label, ...p }), signal);
    return true;
  }

  async function attempt<T extends Task>(
    w: SignalsWorker,
    task: T,
    image: Uint8ClampedArray,
    report: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<{ output: TaskOutputs[T]; timing: TaskTiming }> {
    const entry = modelFor(task);
    const ref = await variantFor(task, w.backend);
    const variant = entry.variants[ref.variant];
    const t0 = performance.now();
    const downloadMs = (await ensureStored(entry, ref, report, signal)) ? performance.now() - t0 : undefined;
    // The caller may detach (signal): a job not started yet is skipped, one loading a session finishes the load (the
    // session stays for the next caller) but not the run.
    const job = w.exclusive(async () => {
      if (signal?.aborted) throw new Cancelled();
      let loadMs: number | undefined;
      if (!w.loaded.has(task)) {
        const evict = EVICTS[task];
        if (evict) w.unload(evict);
        // read() returns a fresh buffer, ours to transfer
        loadMs = await w.load(task, await store.read(ref), variant.inputSize);
        if (signal?.aborted) throw new Cancelled();
      }
      const { stage } = TASKS[task];
      report({ stage, done: false });
      const r = await w.run(task, image);
      report({ stage, done: true });
      const timing = { ...r.timing, model: label(variant), backend: w.backend, downloadMs, loadMs };
      return { output: r.output as TaskOutputs[T], timing };
    });
    return detach(job, signal);
  }

  async function runTask<T extends Task>(
    task: T,
    pixels: Uint8ClampedArray,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<{ output: TaskOutputs[T]; timing: TaskTiming }> {
    if (signal?.aborted) throw new Cancelled();
    const image = pixels.slice(); // the run may start later, after the caller has reused its buffer
    const report = (p: Progress) => {
      if (!signal?.aborted) onProgress(p);
    };
    const m = main.existing;
    if (task === 'mask-object' && m) void m.exclusive(async () => m.unload('mask-person'));

    const slot = slotFor(task);
    try {
      return await attemptUntilDone(slot, task, image, report, signal);
    } finally {
      // Whatever the outcome: a result, a failure or an abort. close() waits for a job still in flight.
      if (task === 'mask-object') object.close();
    }
  }

  async function attemptUntilDone<T extends Task>(
    slot: Slot,
    task: T,
    image: Uint8ClampedArray,
    report: (p: Progress) => void,
    signal?: AbortSignal,
  ): Promise<{ output: TaskOutputs[T]; timing: TaskTiming }> {
    for (;;) {
      const w = await slot.current();
      if (signal?.aborted) throw new Cancelled();
      report({ stage: 'backend', backend: w.backend });
      try {
        const r = await attempt(w, task, image, report, signal);
        timings[task] = r.timing;
        return r;
      } catch (e) {
        if (!(e instanceof WorkerFailure)) throw e; // Cancelled, and the store's errors
        if (e.kind === 'Replaced') continue;
        // A WASM failure also replaces the worker: the next call starts clean, its other sessions reload when used.
        const moved = slot.failed(w);
        if (w.backend !== 'webgpu') throw typed(e);
        if (moved)
          fallbacks.push(
            `${slot === object ? 'object' : 'main'}: webgpu failed (${e.kind}): ${e.message.slice(0, 200)}`,
          );
      }
    }
  }

  return {
    decode,

    crop: cropImage,

    async run(task, image, onProgress, signal) {
      return (await runTask(task, image, onProgress, signal)).output;
    },

    // v0's contract, now crop + depth + person mask through the same path.
    async compute(bitmap, crop, onProgress, signal): Promise<RawSignals> {
      if (signal?.aborted) throw new Cancelled();
      const t0 = performance.now();
      const image = await cropImage(bitmap, crop);
      const depth = await runTask('depth', image, onProgress, signal);
      const mask = await runTask('mask-person', image, onProgress, signal);
      return {
        size: REF_SIZE,
        image,
        depth: depth.output,
        mask: mask.output,
        meta: {
          depthModel: depth.timing.model,
          maskModel: mask.timing.model,
          backend: mask.timing.backend, // after a fallback during depth, both ran on WASM
          ms: performance.now() - t0,
        },
      };
    },

    backend: () => main.backend(),
    variant: async (task) => variantFor(task, await slotFor(task).backend()),
    timings: () => ({ ...timings }),
    fallbacks: () => [...fallbacks],
    dispose() {
      main.dispose();
      object.dispose();
    },
  };
}
