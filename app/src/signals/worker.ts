/// <reference lib="webworker" />
// Signals worker (docs/spec/signals.md §1-2): crop + resize to 1024, Depth Anything V2 Small, MODNet.
// One worker = one backend. Any failure poisons transformers.js in this realm (its session/inference promise chains
// have no catch, M0 spike), so the facade terminates this worker and starts a fresh one instead of retrying here.
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { REF_SIZE, type CropBox, type RawSignals } from '@/core/signals';
import type { Progress } from '@/core/signals-api';
import { installFetchAllowlist } from './allowlist';
import { MODELS, dtypesFor, modelLabel } from './models';
import { bilinear, normaliseDepth, preprocessDepth, preprocessMask, rgbaToRgb } from './imageops';
import {
  BROADCAST,
  type ErrorName,
  type FromWorker,
  type Timings,
  type ToWorker,
  type WorkerConfig,
} from './protocol';

declare const self: DedicatedWorkerGlobalScope;

// The page's CSP does not apply in here (see allowlist.ts): enforce its connect-src before anything can fetch.
installFetchAllowlist(self);

type TF = typeof import('@huggingface/transformers');
type Model = Awaited<ReturnType<TF['AutoModel']['from_pretrained']>>;

let config: WorkerConfig = { backend: 'wasm' };
let tf: TF | undefined;
let models: { depth: Model; mask: Model; depthDtype: string; maskDtype: string } | undefined;
let loading: Promise<NonNullable<typeof models>> | undefined;
const cancelled = new Set<number>();
const active = new Set<number>(); // compute ids still running (cancel is ignored for finished ones)

const now = () => performance.now();
const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

class StepError extends Error {
  constructor(
    readonly errName: ErrorName,
    message: string,
  ) {
    super(message);
  }
}

function classify(e: unknown, phase: 'load' | 'infer'): StepError {
  if (e instanceof StepError) return e;
  const msg = String((e as Error)?.message ?? e);
  if (/out of memory|\boom\b|allocation failed|memory access out of bounds|maximum call stack/i.test(msg))
    return new StepError('OutOfMemory', msg);
  return new StepError(phase === 'load' ? 'ModelLoadFailed' : 'InferenceFailed', msg);
}

async function getTransformers(t: Partial<Timings>): Promise<TF> {
  if (tf) return tf;
  const t0 = now();
  tf = await import('@huggingface/transformers');
  t.importMs = now() - t0;
  tf.env.allowLocalModels = false;
  tf.env.useBrowserCache = true;
  // ORT's wasm + .mjs from our own origin (Vite-emitted, hashed), never jsdelivr. Both keys must be given:
  // only then does transformers.js pre-fetch and cache the binary. Must be set before the first from_pretrained.
  tf.env.backends.onnx.wasm!.wasmPaths = {
    mjs: new URL(ortMjsUrl, self.location.href).href,
    wasm: new URL(ortWasmUrl, self.location.href).href,
  };
  return tf;
}

async function hasShaderF16(): Promise<boolean> {
  const adapter = await navigator.gpu?.requestAdapter();
  return !!adapter?.features.has('shader-f16');
}

async function loadModels(t: Partial<Timings>) {
  const T = await getTransformers(t);
  const t0 = now();
  const webgpu = config.backend === 'webgpu';
  const { depth: depthDtype, mask: maskDtype } = dtypesFor(
    config.backend,
    webgpu ? await hasShaderF16() : false,
  );
  const progress = (model: string) => (p: { status: string; loaded?: number; total?: number }) => {
    if (p.status === 'progress_total' && p.total)
      post({
        type: 'progress',
        id: BROADCAST,
        progress: { stage: 'download', model, loaded: p.loaded ?? 0, total: p.total },
      });
  };
  const forceFail = webgpu && config.failWebGPU === 'load';
  const depth = await T.AutoModel.from_pretrained(MODELS.depth.repo, {
    revision: MODELS.depth.revision,
    device: config.backend,
    dtype: depthDtype,
    progress_callback: progress(MODELS.depth.repo),
    // debug only: an unknown execution provider makes session creation fail like a real WebGPU failure
    ...(forceFail ? { session_options: { executionProviders: ['no-such-ep'] as never } } : {}),
  });
  const mask = await T.AutoModel.from_pretrained(MODELS.mask.repo, {
    revision: MODELS.mask.revision,
    device: config.backend,
    dtype: maskDtype,
    progress_callback: progress(MODELS.mask.repo),
    // onnxruntime-web's WebGPU EP miscomputes MODNet's 99-channel 3x3 Conv under the default NHWC layout (M0).
    ...(webgpu
      ? { session_options: { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] } }
      : {}),
  });
  t.loadMs = now() - t0;
  t.numThreads = T.env.backends.onnx.wasm?.numThreads;
  return { depth, mask, depthDtype, maskDtype };
}

function checkCancel(id: number) {
  if (cancelled.has(id)) throw new StepError('Cancelled', 'Cancelled');
}

/** Crop the user's square and resize it to 1024 (OffscreenCanvas, high-quality smoothing). RGBA8. */
function cropTo1024(bitmap: ImageBitmap, crop: CropBox): Uint8ClampedArray {
  const c = new OffscreenCanvas(REF_SIZE, REF_SIZE);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2d canvas unavailable in worker');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, REF_SIZE, REF_SIZE);
  return ctx.getImageData(0, 0, REF_SIZE, REF_SIZE).data;
}

async function run(model: Model, feeds: Record<string, unknown>, out: string) {
  const T = tf!;
  const res = (await model(feeds)) as Record<string, InstanceType<TF['Tensor']>>;
  const y = res[out];
  const data = Float32Array.from(y.data as Float32Array);
  const dims = [...y.dims] as number[];
  for (const v of Object.values(res)) v.dispose?.();
  for (const v of Object.values(feeds)) if (v instanceof T.Tensor) v.dispose();
  return { data, dims };
}

async function compute(id: number, bitmap: ImageBitmap, crop: CropBox) {
  const tStart = now();
  const t: Partial<Timings> = {};
  try {
    if (!models) {
      loading ??= loadModels(t);
      models = await loading.catch((e) => {
        throw classify(e, 'load');
      });
    }
    checkCancel(id);
    const T = tf!;
    const m = models;

    let t0 = now();
    const image = cropTo1024(bitmap, crop);
    const rgb = rgbaToRgb(image, REF_SIZE, REF_SIZE);
    t.cropMs = now() - t0;

    // depth
    post({ type: 'progress', id, progress: { stage: 'depth', done: false } satisfies Progress });
    t0 = now();
    const din = preprocessDepth(rgb, 518);
    t.depthPreMs = now() - t0;
    t0 = now();
    const forceInfer = config.backend === 'webgpu' && config.failWebGPU === 'infer';
    const draw = await run(
      m.depth,
      {
        pixel_values: new T.Tensor(
          'float32',
          forceInfer ? new Float32Array(10) : din.data,
          forceInfer ? [10] : din.dims,
        ),
      },
      'predicted_depth',
    ).catch((e) => {
      throw classify(e, 'infer');
    });
    t.depthMs = now() - t0;
    t0 = now();
    const [dh, dw] = draw.dims.slice(-2);
    const depth = normaliseDepth(bilinear(draw.data, dw, dh, REF_SIZE, REF_SIZE)).out;
    t.depthPostMs = now() - t0;
    post({ type: 'progress', id, progress: { stage: 'depth', done: true } });
    checkCancel(id);

    // mask
    post({ type: 'progress', id, progress: { stage: 'mask', done: false } });
    t0 = now();
    const min = preprocessMask(rgb);
    t.maskPreMs = now() - t0;
    t0 = now();
    const mraw = await run(m.mask, { input: new T.Tensor('float32', min.data, min.dims) }, 'output').catch(
      (e) => {
        throw classify(e, 'infer');
      },
    );
    t.maskMs = now() - t0;
    t0 = now();
    const [mh, mw] = mraw.dims.slice(-2);
    const mask = bilinear(mraw.data, mw, mh, REF_SIZE, REF_SIZE);
    for (let i = 0; i < mask.length; i++) mask[i] = mask[i] < 0 ? 0 : mask[i] > 1 ? 1 : mask[i];
    t.maskPostMs = now() - t0;
    post({ type: 'progress', id, progress: { stage: 'mask', done: true } });
    checkCancel(id);

    t.totalMs = now() - tStart;
    t.depthDtype = m.depthDtype;
    t.maskDtype = m.maskDtype;
    const raw: RawSignals = {
      size: REF_SIZE,
      image,
      depth,
      mask,
      meta: {
        depthModel: modelLabel('depth', m.depthDtype),
        maskModel: modelLabel('mask', m.maskDtype),
        backend: config.backend,
        ms: t.totalMs,
      },
    };
    // These buffers were created here, so transferring them to the facade is fine (contract: never transfer
    // what you received from another module).
    post({ type: 'result', id, raw, timings: t as Timings }, [image.buffer, depth.buffer, mask.buffer]);
  } catch (e) {
    const err = classify(e, 'infer');
    post({ type: 'error', id, name: err.errName, message: err.message });
  } finally {
    bitmap.close(); // our own structured-clone copy
    cancelled.delete(id);
    active.delete(id);
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') config = msg.config;
  else if (msg.type === 'cancel') {
    if (active.has(msg.id)) cancelled.add(msg.id);
  } else if (msg.type === 'compute') {
    active.add(msg.id);
    void compute(msg.id, msg.bitmap, msg.crop);
  }
};
