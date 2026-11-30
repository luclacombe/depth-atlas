// Message protocol between the SignalsApi facade (main thread) and signals/worker.ts. Tiny and typed, no Comlink.
import type { CropBox, RawSignals } from '@/core/signals';
import type { Progress } from '@/core/signals-api';

export type Backend = 'webgpu' | 'wasm';

/** Debug switch: make the WebGPU worker fail on purpose (session creation or first inference) to test fallback. */
export type FailMode = 'load' | 'infer';

export interface WorkerConfig {
  backend: Backend;
  failWebGPU?: FailMode;
}

export type ToWorker =
  | { type: 'init'; config: WorkerConfig }
  | { type: 'compute'; id: number; bitmap: ImageBitmap; crop: CropBox }
  | { type: 'cancel'; id: number };

/** Detailed timings of one compute(), for the ?dev=signals page (RawSignals.meta.ms is the total). */
export interface Timings {
  importMs?: number;
  loadMs?: number;
  cropMs: number;
  depthPreMs: number;
  depthMs: number;
  depthPostMs: number;
  maskPreMs: number;
  maskMs: number;
  maskPostMs: number;
  totalMs: number;
  depthDtype: string;
  maskDtype: string;
  numThreads?: number;
}

export type ErrorName = 'ModelLoadFailed' | 'OutOfMemory' | 'Cancelled' | 'InferenceFailed';

/** Progress id meaning "every compute waiting": model downloads are shared (compute ids start at 1). */
export const BROADCAST = 0;

export type FromWorker =
  | { type: 'progress'; id: number; progress: Progress }
  | { type: 'result'; id: number; raw: RawSignals; timings: Timings }
  | { type: 'error'; id: number; name: ErrorName; message: string };
