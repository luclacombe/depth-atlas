// Model catalogue (docs/spec/engine.md §7.1): pure data, read by the signals facade, the library screen, the
// licences.txt build step (vite.config.ts) and, from M7, the local package. Sizes and hashes come from files.json,
// which tools/model_files.mjs writes from the Hugging Face API at the pinned revisions; never typed by hand.
// Relative imports only: vite.config.ts and tools/model_files.mjs load this file without the app's '@/' alias.
import type { Task } from '../core/signals-api';
import files from './files.json' with { type: 'json' };

export interface ModelFile {
  repo: string;
  revision: string;
  path: string;
  bytes: number;
  sha256: string;
}

export interface ModelVariant {
  backend: 'webgpu' | 'wasm';
  dtype: 'fp32' | 'fp16';
  /** WebGPU adapter feature this variant needs (every fp16 variant on WebGPU). */
  requires?: 'shader-f16';
  /** Model input side, when variants differ (BiRefNet 1024 / 512). */
  inputSize?: number;
  file: ModelFile;
}

export interface ModelEntry {
  /** Stable: the catalogue, the store, the CLI and share links never change it. */
  id: string;
  task: Task;
  label: string;
  /** One or two plain sentences: what it is good and bad at. */
  summary: string;
  tier: 'web-default' | 'web-optional';
  licence: { spdx: string; url: string; attribution: string };
  /** The original project, credited on the library screen and in licences.txt. */
  upstream: string;
  /** In preference order; see pickVariant. */
  variants: ModelVariant[];
  /** Measured warm run times (M0, M4). */
  speed: { device: string; seconds: number }[];
}

/**
 * The project's own Hugging Face repo for files from single-person repos, which can disappear or change: both
 * BiRefNet exports and TEED. A placeholder until the owner picks the account (engine.md, Owner action 1); until
 * then those files come from the pinned community repos below, and object mode stays behind the dev flag.
 */
export const MIRROR = '<account>/depth-atlas-models';

/** Where a file is downloaded from, and the store's cache key (normalised, as the Cache API returns keys). */
export function fileUrl(f: Pick<ModelFile, 'repo' | 'revision' | 'path'>): string {
  return new URL(`https://huggingface.co/${f.repo}/resolve/${f.revision}/${f.path}`).href;
}

const META: Partial<Record<string, { bytes: number; sha256: string }>> = files;

/**
 * A pinned file with its size and hash. A file not yet in files.json gets 0 bytes and no hash instead of failing,
 * so that tools/model_files.mjs can import the catalogue to learn what to look up; catalogue.test.ts fails until
 * the tool has run, and the store would reject such a download as an integrity failure.
 */
function pinned(repo: string, revision: string) {
  return (path: string): ModelFile => {
    const meta = META[fileUrl({ repo, revision, path })];
    return { repo, revision, path, bytes: meta?.bytes ?? 0, sha256: meta?.sha256 ?? '' };
  };
}

const daV2 = pinned('onnx-community/depth-anything-v2-small', '4472b7362082ad9968fee890ca0f1e5aca36b93d');
const modnet = pinned('Xenova/modnet', 'fa2fa546052fba4c08921230a26cc69a333fca12');
const birefnet1024 = pinned(
  'jiabins0303/birefnet-lite-1024-webgpu',
  '1ad01cef0f4101a285c5a3e0bd7f15597d93403f',
);
const birefnet512 = pinned('studioludens/birefnet-lite-512', '962e67969ec6acec9c19fab76acee4f5e22e990c');
const teed = pinned('Shaboomi/teed-onnx', '21b62020eba372c54ef1d9c07f9a3eb8adc364ab');
const dinov2 = pinned('onnx-community/dinov2-small', '8b1f705a3a7f6f062f6bdd21986c1583d3ef105d');

const APACHE = 'https://www.apache.org/licenses/LICENSE-2.0';

export const CATALOGUE: readonly ModelEntry[] = [
  {
    id: 'da-v2-small',
    task: 'depth',
    label: 'Depth Anything V2 Small',
    summary:
      'Estimates how near each part of the photo is; every look starts from it. Fast with clean contours, but ' +
      'the depth is relative, not a distance.',
    tier: 'web-default',
    licence: {
      spdx: 'Apache-2.0',
      url: APACHE,
      attribution: 'Depth Anything V2 by Lihe Yang et al.; ONNX export by onnx-community',
    },
    upstream: 'https://huggingface.co/depth-anything/Depth-Anything-V2-Small',
    // fp32 on WebGPU: fp16 computes in half precision on the GPU and fragments topo contours (M0). The WASM path
    // upcasts fp16, so it gives the fp32 output for half the download.
    variants: [
      { backend: 'webgpu', dtype: 'fp32', file: daV2('onnx/model.onnx') },
      { backend: 'wasm', dtype: 'fp16', file: daV2('onnx/model_fp16.onnx') },
    ],
    speed: [
      { device: 'Apple M3, WebGPU', seconds: 0.16 },
      { device: 'Apple M3, WASM', seconds: 2.8 },
    ],
  },
  {
    id: 'modnet',
    task: 'mask-person',
    label: 'MODNet',
    summary:
      'Cuts a person out of the background (Person mode). Fast and good on portraits; on photos without a ' +
      'person it often finds little or nothing.',
    tier: 'web-default',
    licence: {
      spdx: 'Apache-2.0',
      url: APACHE,
      attribution: 'MODNet by Zhanghan Ke et al.; ONNX export by Xenova',
    },
    upstream: 'https://github.com/ZHKKKe/MODNet',
    variants: [
      { backend: 'webgpu', dtype: 'fp16', requires: 'shader-f16', file: modnet('onnx/model_fp16.onnx') },
      { backend: 'webgpu', dtype: 'fp32', file: modnet('onnx/model.onnx') },
      { backend: 'wasm', dtype: 'fp16', file: modnet('onnx/model_fp16.onnx') },
    ],
    speed: [
      { device: 'Apple M3, WebGPU', seconds: 0.07 },
      { device: 'Apple M3, WASM', seconds: 0.77 },
    ],
  },
  {
    id: 'birefnet-lite',
    task: 'mask-object',
    label: 'BiRefNet_lite',
    summary:
      'Cuts the main subject out of any photo (Object mode): animals, objects, buildings, plants. The cleanest ' +
      'masks tested, but a large download; the 512 version used without WebGPU is coarser.',
    tier: 'web-optional',
    licence: {
      spdx: 'MIT',
      url: 'https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE',
      attribution:
        'BiRefNet, Copyright (c) 2024 ZhengPeng; ONNX exports by jiabins0303 (1024) and studioludens (512)',
    },
    upstream: 'https://github.com/ZhengPeng7/BiRefNet',
    // Two exports: the official one does not run in onnxruntime-web. The 1024 export runs on WebGPU only (out
    // of memory in WASM); without shader-f16 the object worker starts in WASM with the 512 export (§3.3).
    variants: [
      {
        backend: 'webgpu',
        dtype: 'fp16',
        requires: 'shader-f16',
        inputSize: 1024,
        file: birefnet1024('onnx/model_fp16.onnx'),
      },
      { backend: 'wasm', dtype: 'fp16', inputSize: 512, file: birefnet512('onnx/model_fp16.onnx') },
    ],
    speed: [
      { device: 'Apple M3, WebGPU (1024)', seconds: 1.8 },
      { device: 'Apple M3, WASM (512)', seconds: 4.7 },
    ],
  },
  {
    id: 'teed',
    task: 'edges',
    label: 'TEED',
    summary: 'Finds the edges the ink looks draw. Tiny and fast, with crisp lines.',
    tier: 'web-default',
    licence: {
      spdx: 'MIT',
      url: 'https://github.com/xavysp/TEED/blob/main/LICENSE',
      attribution: 'TEED, Copyright (c) 2022 Xavier Soria Poma; ONNX export by Shaboomi',
    },
    upstream: 'https://github.com/xavysp/TEED',
    // one fp32 file for both backends (0.2 MB: no reason for an fp16 copy)
    variants: [
      { backend: 'webgpu', dtype: 'fp32', file: teed('teed.onnx') },
      { backend: 'wasm', dtype: 'fp32', file: teed('teed.onnx') },
    ],
    speed: [
      { device: 'Apple M3, WebGPU', seconds: 0.11 },
      { device: 'Apple M3, WASM', seconds: 0.74 },
    ],
  },
  {
    id: 'dinov2-small',
    task: 'features',
    label: 'DINOv2-small',
    summary:
      'Describes what each patch of the photo shows, which the features looks turn into colours: parts made ' +
      'of the same stuff get the same colour. Its 37 x 37 grid is coarse; the looks sharpen it with the photo.',
    tier: 'web-optional',
    licence: {
      spdx: 'Apache-2.0',
      url: APACHE,
      attribution: 'DINOv2 by Meta AI (Maxime Oquab et al.); ONNX export by onnx-community',
    },
    upstream: 'https://github.com/facebookresearch/dinov2',
    // fp16 where it runs: unlike depth, the colours are not sensitive to half precision (M4: r 0.9996 vs CPU)
    variants: [
      { backend: 'webgpu', dtype: 'fp16', requires: 'shader-f16', file: dinov2('onnx/model_fp16.onnx') },
      { backend: 'webgpu', dtype: 'fp32', file: dinov2('onnx/model.onnx') },
      { backend: 'wasm', dtype: 'fp16', file: dinov2('onnx/model_fp16.onnx') },
    ],
    speed: [
      { device: 'Apple M3, WebGPU', seconds: 0.09 },
      { device: 'Apple M3, WASM', seconds: 2.4 },
    ],
  },
];

/** Phase 1: exactly one model per task (tested). */
export function modelFor(task: Task): ModelEntry {
  const entry = CATALOGUE.find((m) => m.task === task);
  if (!entry) throw new Error(`no model for task ${task}`);
  return entry;
}

/**
 * Index of the first variant for this backend whose `requires` the adapter meets. Undefined only for
 * birefnet-lite on WebGPU without shader-f16: the object worker then starts in WASM (engine.md §3.3).
 */
export function pickVariant(
  entry: ModelEntry,
  backend: ModelVariant['backend'],
  shaderF16: boolean,
): number | undefined {
  const i = entry.variants.findIndex(
    (v) => v.backend === backend && (v.requires !== 'shader-f16' || shaderF16),
  );
  return i < 0 ? undefined : i;
}
