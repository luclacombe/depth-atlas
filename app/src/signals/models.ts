// Model pins and weights per backend (docs/spec/signals.md §2). Licences: both Apache-2.0.
import type { Backend } from './protocol';

export const TRANSFORMERS_VERSION = '4.3.2';

export const MODELS = {
  depth: {
    repo: 'onnx-community/depth-anything-v2-small',
    revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
  },
  mask: { repo: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12' },
} as const;

export type Dtype = 'fp32' | 'fp16';

/**
 * WebGPU: depth fp32 (fp16 computes in half precision on the GPU and fragments topo contours), MODNet fp16 when the
 * adapter has shader-f16, else fp32. WASM: fp16 for both (the CPU path upcasts, output equals fp32, half the
 * download). Never q8: quantised depth speckles moiré and shatters topo; quantised MODNet loses hair or faces.
 */
export function dtypesFor(backend: Backend, shaderF16: boolean): { depth: Dtype; mask: Dtype } {
  if (backend === 'webgpu') return { depth: 'fp32', mask: shaderF16 ? 'fp16' : 'fp32' };
  return { depth: 'fp16', mask: 'fp16' };
}

export function modelLabel(kind: keyof typeof MODELS, dtype: string): string {
  const m = MODELS[kind];
  return `${m.repo}@${m.revision.slice(0, 7)}:${dtype}`;
}
