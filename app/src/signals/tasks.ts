// The task table (docs/spec/engine.md §3.1): what each task feeds its model and makes of the output. The Python
// twin is explore/appref/signals_onnx.py; imageops.test.ts compares the two.
//
// Tensor types: every export used here takes and returns float32, fp16 files included (they keep float32 inputs and
// outputs; checked with onnxruntime, see README.md). So there is no float16 conversion: the worker rejects any
// other output type with a clear error instead of misreading it.
import { REF_SIZE } from '@/core/signals';
import type { Progress, Task, TaskOutputs } from '@/core/signals-api';
import {
  bilinear,
  clamp01,
  normaliseDepth,
  preprocessDepth,
  preprocessEdges,
  preprocessMask,
  preprocessObject,
  sigmoid,
  stretchEdges,
  toFeatures,
  type Rgb,
} from './imageops';

export type Stage = Extract<Progress, { done: boolean }>['stage'];

export interface TaskSpec<T extends Task> {
  stage: Stage;
  input: string;
  output: string;
  /** WebGPU session option: onnxruntime-web's WebGPU EP miscomputes MODNet's 99-channel 3x3 Conv under its default
   * NHWC layout (M0). */
  layout?: 'NCHW';
  /** `inputSize`: the variant's input side, where variants differ (BiRefNet 1024 / 512). */
  pre(crop: Rgb, inputSize?: number): { data: Float32Array; dims: number[] };
  post(out: Float32Array, dims: readonly number[]): TaskOutputs[T];
}

/** The last two dims of a [.., H, W] output, upsampled (cv2 INTER_LINEAR) to REF_SIZE; a 1024 map is copied as is. */
function toRef(out: Float32Array, dims: readonly number[]): Float32Array {
  const [h, w] = dims.slice(-2);
  return bilinear(out, w, h, REF_SIZE, REF_SIZE);
}

export const TASKS: { [T in Task]: TaskSpec<T> } = {
  depth: {
    stage: 'depth',
    input: 'pixel_values',
    output: 'predicted_depth', // [1, 518, 518] relative inverse depth
    pre: (crop) => preprocessDepth(crop),
    post: (out, dims) => normaliseDepth(toRef(out, dims)).out,
  },
  'mask-person': {
    stage: 'mask',
    input: 'input',
    output: 'output', // [1, 1, 512, 512] alpha 0..1
    layout: 'NCHW',
    pre: (crop) => preprocessMask(crop),
    post: (out, dims) => clamp01(toRef(out, dims)),
  },
  'mask-object': {
    stage: 'mask',
    input: 'input_image',
    // [1, 1, S, S] logits in both exports (1024: about -21..112, 512: -24..17 on fixture c), so always a sigmoid
    output: 'output_image',
    pre: (crop, inputSize = REF_SIZE) => preprocessObject(crop, inputSize),
    post: (out, dims) => clamp01(toRef(sigmoid(out), dims)),
  },
  edges: {
    stage: 'edges',
    input: 'image',
    output: 'edges', // [1, 1, 1024, 1024], already through a sigmoid (floor about 0.44)
    pre: (crop) => preprocessEdges(crop),
    post: (out, dims) => stretchEdges(toRef(out, dims)),
  },
  features: {
    stage: 'features',
    input: 'pixel_values', // the depth preprocessing: 518, bicubic, ImageNet mean/std
    output: 'last_hidden_state', // [1, 1 + 37 * 37, 384]
    pre: (crop) => preprocessDepth(crop),
    post: (out, dims) => toFeatures(out, dims),
  },
};
