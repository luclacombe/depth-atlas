// Message protocol between the SignalsApi facade (main thread) and a signals worker. Tiny and typed, no Comlink.
import type { Task, TaskOutputs } from '@/core/signals-api';

export type Backend = 'webgpu' | 'wasm';

/**
 * Debug switch for the fallback tests: make a WebGPU worker fail on purpose. 'load' and 'infer' fail the main
 * worker's session creation or first inference; 'object' fails the object worker's session creation (BiRefNet).
 */
export type FailMode = 'load' | 'infer' | 'object';

/** Time spent in the worker on one run, ms. */
export interface RunTiming {
  preMs: number;
  runMs: number;
  postMs: number;
}

export type ToWorker =
  | { type: 'init'; backend: Backend; fail?: 'load' | 'infer' }
  /** `bytes` is transferred: the facade read it from the store for this message alone. */
  | { type: 'load'; id: number; task: Task; inputSize?: number; bytes: Uint8Array }
  | { type: 'release'; id: number; task: Task }
  /** `image` is copied (structured clone): it belongs to the caller. */
  | { type: 'run'; id: number; task: Task; image: Uint8ClampedArray };

export type ErrorName = 'ModelLoadFailed' | 'OutOfMemory' | 'InferenceFailed';

export type FromWorker =
  | { type: 'loaded'; id: number; ms: number }
  | { type: 'released'; id: number }
  | { type: 'result'; id: number; output: TaskOutputs[Task]; timing: RunTiming }
  | { type: 'error'; id: number; name: ErrorName; message: string };
