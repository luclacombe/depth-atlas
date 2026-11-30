// M0 browser spike: DA-V2 Small + MODNet via transformers.js AutoModel with manual preprocessing.
// Driven by scripts/run.mjs through window.spike.run(cfg); also usable by hand from the page buttons.
import {
  bilinear, decodeCrop, normaliseDepth, resizeRgb, toNchw, toU16, toU8, type Rgb,
} from './imageops';

export const MODELS = {
  depth: { repo: 'onnx-community/depth-anything-v2-small', revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d' },
  mask: { repo: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12' },
} as const;

export type Kind = keyof typeof MODELS;
export type Device = 'webgpu' | 'wasm';
export type Dtype = 'fp32' | 'fp16' | 'q8';

export type RunCfg = {
  kind: Kind;
  device: Device;
  dtype: Dtype;
  sizes: number[];          // depth input sizes to try, e.g. [518, 1036]; mask ignores this (512)
  images: string[];         // file names under /portraits/; images[0] is the timing image
  warmRuns: number;         // warm inferences per size on images[0]
  exportTag?: string;       // when set, POST outputs to /save as <image>/<tag>_*.{u16,u8,f32}
  exportCrop?: boolean;     // also save the 1024 crop (rgb) and the preprocessed inputs
  clearCache?: boolean;     // delete transformers-cache before loading (cold download)
  layout?: 'NCHW';          // WebGPU EP preferredLayout (default NHWC, which miscomputes MODNet's 99-channel Conv)
};

type Timing = { size: number; firstMs?: number; warmMs?: number[]; error?: string; outDims?: number[] };

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;
const HALF = [0.5, 0.5, 0.5] as const;

const log = (...a: unknown[]) => {
  console.log('[spike]', ...a);
  const el = document.getElementById('log');
  if (el) el.textContent += a.map(String).join(' ') + '\n';
};

const now = () => performance.now();
const round = (x: number) => Math.round(x * 10) / 10;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

function jsHeapMB(): number | undefined {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? round(m.usedJSHeapSize / 2 ** 20) : undefined;
}

async function save(path: string, data: ArrayBufferView) {
  const r = await fetch(`/save?path=${encodeURIComponent(path)}`, { method: 'POST', body: data as unknown as BodyInit });
  if (!r.ok) throw new Error(`save ${path}: ${r.status}`);
}

let tf: typeof import('@huggingface/transformers') | undefined;
let importMs = 0;

/** Dynamic import + env setup. Must run before the first from_pretrained. */
async function getTransformers() {
  if (tf) return tf;
  const t0 = now();
  tf = await import('@huggingface/transformers');
  importMs = now() - t0;
  const { env } = tf;
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  // ORT wasm from our own origin, not jsdelivr. env.backends.onnx is a shallow copy of ort.env,
  // but .wasm is the same object, so this reaches ORT. Must be an object with both keys:
  // transformers.js only pre-fetches (and caches) the binary when both mjs and wasm are given.
  const base = new URL(`${import.meta.env.BASE_URL}ort/`, location.href).href;
  env.backends.onnx.wasm!.wasmPaths = {
    mjs: `${base}ort-wasm-simd-threaded.asyncify.mjs`,
    wasm: `${base}ort-wasm-simd-threaded.asyncify.wasm`,
  };
  return tf;
}

export async function gpuInfo() {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return { available: false };
  const a = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!a) return { available: true, adapter: null };
  const info = (a as GPUAdapter & { info?: GPUAdapterInfo }).info;
  return {
    available: true,
    vendor: info?.vendor, architecture: info?.architecture, description: info?.description,
    shaderF16: a.features.has('shader-f16'),
    maxBufferSizeMB: round(a.limits.maxBufferSize / 2 ** 20),
    maxStorageBufferBindingSizeMB: round(a.limits.maxStorageBufferBindingSize / 2 ** 20),
  };
}

const crops = new Map<string, Rgb>();
async function getCrop(name: string): Promise<{ img: Rgb; ms: number }> {
  const hit = crops.get(name);
  if (hit) return { img: hit, ms: 0 };
  const blob = await (await fetch(`/portraits/${name}`)).blob();
  const t0 = now();
  const img = await decodeCrop(blob, 1024);
  const ms = now() - t0;
  crops.set(name, img);
  return { img, ms };
}

/** Preprocess the 1024 crop for one model/size. Returns NCHW float32 and its dims. */
function preprocess(kind: Kind, img: Rgb, size: number) {
  if (kind === 'depth') {
    const r = resizeRgb(img, size, size, 'bicubic');
    return { data: toNchw(r, IMAGENET_MEAN, IMAGENET_STD), dims: [1, 3, size, size] };
  }
  // MODNet: shortest edge 512 (already a multiple of 32 for a square), bilinear per its preprocessor_config
  const r = resizeRgb(img, 512, 512, 'bilinear');
  return { data: toNchw(r, HALF, HALF), dims: [1, 3, 512, 512] };
}

type Model = Awaited<ReturnType<typeof import('@huggingface/transformers').AutoModel.from_pretrained>>;

async function infer(model: Model, kind: Kind, input: { data: Float32Array; dims: number[] }) {
  const { Tensor } = tf!;
  const x = new Tensor('float32', input.data, input.dims);
  const feeds = kind === 'depth' ? { pixel_values: x } : { input: x };
  const out = await model(feeds);
  const y = kind === 'depth' ? out.predicted_depth : out.output;
  const data = Float32Array.from(y.data as Float32Array);
  const dims = [...y.dims] as number[];
  y.dispose?.();
  x.dispose?.();
  return { data, dims };
}

function postprocess(kind: Kind, raw: { data: Float32Array; dims: number[] }) {
  const h = raw.dims[raw.dims.length - 2], w = raw.dims[raw.dims.length - 1];
  const up = bilinear(raw.data, w, h, 1024, 1024);
  if (kind === 'depth') return { ...normaliseDepth(up) };
  for (let i = 0; i < up.length; i++) up[i] = Math.min(1, Math.max(0, up[i]));
  return { out: up };
}

export async function run(cfg: RunCfg) {
  const res: Record<string, unknown> = { cfg, crossOriginIsolated, ua: navigator.userAgent };
  const cspViolations: string[] = [];
  addEventListener('securitypolicyviolation', (e) => cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  res.gpu = await gpuInfo();

  if (cfg.clearCache) await caches.delete('transformers-cache');
  const t = await getTransformers();
  res.importMs = round(importMs);
  res.heapBeforeMB = jsHeapMB();

  const { repo, revision } = MODELS[cfg.kind];
  const files: Record<string, { total?: number; loaded?: number }> = {};
  const t0 = now();
  const model = await t.AutoModel.from_pretrained(repo, {
    revision, device: cfg.device, dtype: cfg.dtype,
    ...(cfg.device === 'webgpu' && cfg.layout
      ? { session_options: { executionProviders: [{ name: 'webgpu', preferredLayout: cfg.layout }] } }
      : {}),
    progress_callback: (p: { status: string; file?: string; total?: number; loaded?: number }) => {
      if (p.file && (p.status === 'progress' || p.status === 'done')) {
        files[p.file] = { ...files[p.file], ...(p.total ? { total: p.total } : {}), ...(p.loaded ? { loaded: p.loaded } : {}) };
      }
    },
  });
  res.loadMs = round(now() - t0);
  res.ortWasmNumThreads = t.env.backends.onnx.wasm?.numThreads; // ORT fills the default during init
  res.files = files;
  log(cfg.kind, cfg.device, cfg.dtype, 'loaded in', res.loadMs, 'ms');

  const timings: Timing[] = [];
  const sizes = cfg.kind === 'depth' ? cfg.sizes : [512];
  const main = await getCrop(cfg.images[0]);
  res.decodeCropMs = round(main.ms);
  for (const size of sizes) {
    const tm: Timing = { size };
    try {
      const tp = now();
      const input = preprocess(cfg.kind, main.img, size);
      (tm as Record<string, unknown>).preprocessMs = round(now() - tp);
      const t1 = now();
      const raw = await infer(model, cfg.kind, input);
      tm.firstMs = round(now() - t1);
      tm.outDims = raw.dims;
      const t2 = now();
      postprocess(cfg.kind, raw);
      (tm as Record<string, unknown>).postprocessMs = round(now() - t2);
      tm.warmMs = [];
      for (let i = 0; i < cfg.warmRuns; i++) {
        const t3 = now();
        await infer(model, cfg.kind, input);
        tm.warmMs.push(round(now() - t3));
      }
      (tm as Record<string, unknown>).warmMedianMs = tm.warmMs.length ? median(tm.warmMs) : undefined;
      (tm as Record<string, unknown>).heapAfterMB = jsHeapMB();
    } catch (e) {
      tm.error = String((e as Error)?.stack ?? e).slice(0, 600);
    }
    timings.push(tm);
    log(cfg.kind, cfg.device, cfg.dtype, size, JSON.stringify(tm));
  }
  res.timings = timings;

  if (cfg.exportTag) {
    const exported: string[] = [];
    for (const name of cfg.images) {
      const stem = name.replace(/\.[^.]+$/, '');
      const { img } = await getCrop(name);
      if (cfg.exportCrop) await save(`${stem}/crop1024.rgb`, img.data);
      for (const size of sizes) {
        if (timings.find((x) => x.size === size)?.error) continue;
        try {
          const input = preprocess(cfg.kind, img, size);
          if (cfg.exportCrop) await save(`${stem}/in_${cfg.kind}_${size}.f32`, input.data);
          const raw = await infer(model, cfg.kind, input);
          const pp = postprocess(cfg.kind, raw);
          const dev = cfg.layout ? `${cfg.device}${cfg.layout.toLowerCase()}` : cfg.device; // e.g. webgpunchw
          const tag = `${cfg.kind}_${dev}_${cfg.dtype}_${size}`;
          await save(`${stem}/${tag}_raw.f32`, raw.data);
          if (cfg.kind === 'depth') await save(`${stem}/${tag}.u16`, toU16(pp.out));
          else await save(`${stem}/${tag}.u8`, toU8(pp.out));
          exported.push(`${stem}/${tag}`);
        } catch (e) {
          exported.push(`${stem} ${size} ERROR ${String(e).slice(0, 200)}`);
        }
      }
    }
    res.exported = exported;
  }
  await model.dispose();
  res.cspViolations = cspViolations;
  return res;
}

declare global { interface Window { spike: { run: typeof run; gpuInfo: typeof gpuInfo } } }
window.spike = { run, gpuInfo };
