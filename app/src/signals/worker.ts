/// <reference lib="webworker" />
// A signals worker (docs/spec/engine.md §3.3): ONNX Runtime sessions created from bytes the facade sends, and model
// runs on a REF_SIZE crop. One worker, one backend. The facade starts two: the main worker (depth, MODNet, TEED,
// DINOv2) and the object worker (BiRefNet only), so that terminating the object worker gives its memory back.
// Messages are handled one at a time, in order: sessions are never used while being created or released.
import * as ort from 'onnxruntime-web/webgpu';
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import type { Task } from '@/core/signals-api';
import { REF_SIZE } from '@/core/signals';
import { installFetchAllowlist } from './allowlist';
import { rgbaToRgb } from './imageops';
import type { Backend, ErrorName, FromWorker, ToWorker } from './protocol';
import { TASKS } from './tasks';

declare const self: DedicatedWorkerGlobalScope;

// The page's CSP does not apply in here (see allowlist.ts): enforce it before anything can fetch.
installFetchAllowlist(self);

// ORT's .mjs and .wasm from our own origin (Vite-emitted, hashed), never a CDN.
ort.env.wasm.wasmPaths = {
  mjs: new URL(ortMjsUrl, self.location.href).href,
  wasm: new URL(ortWasmUrl, self.location.href).href,
};
ort.env.wasm.numThreads = 1; // GitHub Pages sends no COOP/COEP headers, so no SharedArrayBuffer threads
ort.env.logLevel = 'error';

let backend: Backend = 'wasm';
let fail: 'load' | 'infer' | undefined; // set on WebGPU workers only
const sessions = new Map<Task, { session: ort.InferenceSession; inputSize?: number }>();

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

function classify(e: unknown, phase: 'load' | 'run'): StepError {
  if (e instanceof StepError) return e;
  const msg = String((e as Error)?.message ?? e);
  if (
    /out of memory|\boom\b|bad_alloc|allocation failed|memory access out of bounds|maximum call stack/i.test(
      msg,
    )
  )
    return new StepError('OutOfMemory', msg);
  return new StepError(phase === 'load' ? 'ModelLoadFailed' : 'InferenceFailed', msg);
}

async function load(task: Task, bytes: Uint8Array, inputSize?: number): Promise<number> {
  const t0 = now();
  await release(task);
  const { layout } = TASKS[task];
  const ep: ort.InferenceSession.ExecutionProviderConfig =
    backend === 'wasm'
      ? 'wasm'
      : fail === 'load'
        ? ('no-such-ep' as never) // debug: an unknown provider fails like a real WebGPU session failure
        : { name: 'webgpu', ...(layout ? { preferredLayout: layout } : {}) };
  // severity 3: errors only (BiRefNet logs hundreds of harmless constant-folding warnings)
  const session = await ort.InferenceSession.create(bytes, { executionProviders: [ep], logSeverityLevel: 3 });
  sessions.set(task, { session, inputSize });
  return now() - t0;
}

async function release(task: Task) {
  const s = sessions.get(task);
  sessions.delete(task);
  await s?.session.release();
}

async function run(task: Task, image: Uint8ClampedArray) {
  const s = sessions.get(task);
  if (!s) throw new StepError('InferenceFailed', `${task}: no session (the facade loads it first)`);
  const spec = TASKS[task];
  let t0 = now();
  const x = spec.pre(rgbaToRgb(image, REF_SIZE, REF_SIZE), s.inputSize);
  const preMs = now() - t0;
  t0 = now();
  // debug: a wrongly shaped input fails inside ORT like a real inference failure
  const input =
    fail === 'infer'
      ? new ort.Tensor('float32', new Float32Array(10), [10])
      : new ort.Tensor('float32', x.data, x.dims);
  const res = await s.session.run({ [spec.input]: input });
  const y = res[spec.output];
  for (const [k, v] of Object.entries(res)) if (k !== spec.output) v.dispose();
  if (y.type !== 'float32') throw new StepError('InferenceFailed', `${task}: unexpected ${y.type} output`);
  const data = (await y.getData(true)) as Float32Array;
  const runMs = now() - t0;
  t0 = now();
  const output = spec.post(data, y.dims);
  return { output, timing: { preMs, runMs, postMs: now() - t0 } };
}

async function handle(m: Exclude<ToWorker, { type: 'init' }>) {
  try {
    if (m.type === 'load') post({ type: 'loaded', id: m.id, ms: await load(m.task, m.bytes, m.inputSize) });
    else if (m.type === 'release') {
      await release(m.task);
      post({ type: 'released', id: m.id });
    } else {
      const { output, timing } = await run(m.task, m.image);
      const buffer = output instanceof Float32Array ? output.buffer : output.data.buffer;
      // created here, so transferring it to the facade is fine (never transfer what another module gave you)
      post({ type: 'result', id: m.id, output, timing }, [buffer]);
    }
  } catch (e) {
    const err = classify(e, m.type === 'load' ? 'load' : 'run');
    post({ type: 'error', id: m.id, name: err.errName, message: err.message });
  }
}

let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'init') {
    backend = m.backend;
    fail = m.backend === 'webgpu' ? m.fail : undefined;
  } else queue = queue.then(() => handle(m));
};
