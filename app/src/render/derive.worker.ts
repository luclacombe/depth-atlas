/// <reference lib="webworker" />
// Derive worker: RawSignals (a structured-clone copy) -> packed RGBA32F texture data.
import type { RawSignals } from '@/core/signals';
import { derive, packTextures } from './derive';

declare const self: DedicatedWorkerGlobalScope;

export type DeriveRequest = { id: number; raw: Pick<RawSignals, 'size' | 'image' | 'depth' | 'mask'> };
export type DeriveResponse =
  | {
      id: number;
      ok: true;
      size: number;
      t0: Float32Array;
      t1: Float32Array;
      t2: Float32Array;
      ms: number;
      subjectFallback: boolean;
      backgroundFallback: boolean;
    }
  | { id: number; ok: false; message: string };

self.onmessage = (e: MessageEvent<DeriveRequest>) => {
  const { id, raw } = e.data;
  try {
    const t = performance.now();
    const f = derive(raw);
    const { t0, t1, t2 } = packTextures(f);
    const res: DeriveResponse = {
      id,
      ok: true,
      size: f.size,
      t0,
      t1,
      t2,
      ms: performance.now() - t,
      subjectFallback: f.subjectFallback,
      backgroundFallback: f.backgroundFallback,
    };
    // Created here, so transferring them is fine.
    self.postMessage(res, [t0.buffer, t1.buffer, t2.buffer]);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      message: String((err as Error)?.message ?? err),
    } satisfies DeriveResponse);
  }
};
