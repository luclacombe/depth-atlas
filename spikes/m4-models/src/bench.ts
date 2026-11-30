// M4 bench page: time one ONNX model in Chrome (WebGPU or single-threaded WASM) on input tensors that
// Python prepared (so browser and Python see identical numbers), and save the outputs for comparison.
// Driven by scripts/run.mjs through window.bench(cfg). Also a JS FFT timing (window.fftBench).
import * as ort from 'onnxruntime-web/webgpu';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

ort.env.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm };
ort.env.wasm.numThreads = 1; // GitHub Pages: no cross-origin isolation, so no WASM threads
ort.env.logLevel = 'error';

interface Feed { name: string; file?: string; dims: number[]; type?: 'float32' | 'int64'; value?: number[] }
interface Cfg {
  model: string; file: string; data?: string; ep: 'webgpu' | 'wasm'; layout?: 'NCHW' | 'NHWC';
  feeds: Feed[]; runs: number; save?: string; graphOpt?: 'all' | 'disabled'; bigLimits?: boolean; verbose?: boolean;
}

const log = (s: string) => { (document.getElementById('log') as HTMLElement).textContent += s + '\n'; };

async function bytes(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.arrayBuffer();
}

async function feedsFor(cfg: Cfg) {
  const out: Record<string, ort.Tensor> = {};
  for (const f of cfg.feeds) {
    if (f.type === 'int64') out[f.name] = new ort.Tensor('int64', BigInt64Array.from((f.value ?? [0]).map(BigInt)), f.dims);
    else if (f.file) out[f.name] = new ort.Tensor('float32', new Float32Array(await bytes(f.file)), f.dims);
    else out[f.name] = new ort.Tensor('float32', Float32Array.from(f.value ?? [0]), f.dims);
  }
  return out;
}

async function bench(cfg: Cfg) {
  const t0 = performance.now();
  const model = new Uint8Array(await bytes(`/models/${cfg.model}/${cfg.file}`));
  const extra = cfg.data ? [{ path: cfg.data.split('/').pop()!, data: new Uint8Array(await bytes(`/models/${cfg.model}/${cfg.data}`)) }] : undefined;
  const fetchMs = performance.now() - t0;
  const ep: ort.InferenceSession.ExecutionProviderConfig = cfg.ep === 'webgpu'
    ? ({ name: 'webgpu', ...(cfg.layout ? { preferredLayout: cfg.layout } : {}) } as ort.InferenceSession.ExecutionProviderConfig)
    : 'wasm';
  if (cfg.ep === 'webgpu' && cfg.bigLimits) {
    // BiRefNet / BEN2: some ops bind more storage buffers than ORT's default device allows (8 per stage).
    // Hand ORT a device created with the adapter's own maxima instead.
    const a = await navigator.gpu.requestAdapter();
    if (!a) throw new Error('no adapter');
    const L = a.limits;
    ort.env.webgpu.device = await a.requestDevice({
      requiredFeatures: a.features.has('shader-f16') ? ['shader-f16'] : [],
      requiredLimits: {
        maxStorageBuffersPerShaderStage: L.maxStorageBuffersPerShaderStage, maxBufferSize: L.maxBufferSize,
        maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxComputeWorkgroupStorageSize: L.maxComputeWorkgroupStorageSize,
        maxComputeInvocationsPerWorkgroup: L.maxComputeInvocationsPerWorkgroup, maxComputeWorkgroupSizeX: L.maxComputeWorkgroupSizeX,
        maxComputeWorkgroupSizeY: L.maxComputeWorkgroupSizeY, maxComputeWorkgroupSizeZ: L.maxComputeWorkgroupSizeZ,
        maxComputeWorkgroupsPerDimension: L.maxComputeWorkgroupsPerDimension,
      },
    });
    log(`device limits: maxStorageBuffersPerShaderStage ${L.maxStorageBuffersPerShaderStage}`);
  }
  if (cfg.verbose) { ort.env.logLevel = 'verbose'; ort.env.debug = true; }
  const t1 = performance.now();
  const sess = await ort.InferenceSession.create(model, {
    executionProviders: [ep], graphOptimizationLevel: cfg.graphOpt ?? 'all',
    ...(cfg.verbose ? { logSeverityLevel: 0 as const, logVerbosityLevel: 2 } : {}), ...(extra ? { externalData: extra } : {}),
  });
  const createMs = performance.now() - t1;
  const feeds = await feedsFor(cfg);
  const times: number[] = [];
  let outputs: ort.InferenceSession.OnnxValueMapType | null = null;
  for (let i = 0; i < cfg.runs + 1; i++) {
    const t = performance.now();
    const o = await sess.run(feeds);
    // getData() forces the GPU read-back, so the time covers the whole run
    for (const k of Object.keys(o)) await (o[k] as ort.Tensor).getData();
    times.push(performance.now() - t);
    if (i === 0) outputs = o; else for (const k of Object.keys(o)) (o[k] as ort.Tensor).dispose();
  }
  const shapes: Record<string, number[]> = {};
  if (outputs) {
    for (const k of Object.keys(outputs)) {
      const t = outputs[k] as ort.Tensor;
      shapes[k] = [...t.dims];
      if (cfg.save) {
        let d = (await t.getData()) as Float32Array;
        if (t.type === 'float16') d = Float32Array.from(d as unknown as Iterable<number>);
        if (t.type === 'float32' || t.type === 'float16') {
          await fetch(`/save?path=${encodeURIComponent(`${cfg.save}.${k.replace(/[^\w.-]/g, '_')}.f32`)}`, { method: 'POST', body: new Blob([new Float32Array(d)]) });
        }
      }
      t.dispose();
    }
  }
  await sess.release();
  const warm = times.slice(1).sort((a, b) => a - b);
  const res = {
    model: cfg.model, file: cfg.file, ep: cfg.ep, layout: cfg.layout ?? null,
    fetchMs: Math.round(fetchMs), createMs: Math.round(createMs), firstMs: Math.round(times[0]),
    warmMs: Math.round(warm[Math.floor(warm.length / 2)] ?? NaN), warmAll: warm.map(Math.round),
    inputs: sess.inputNames, outputs: shapes,
  };
  log(JSON.stringify(res));
  return res;
}

// ---- FFT: iterative radix-2 complex FFT, 2D by rows then columns, Float64 ----
function fft1(re: Float64Array, im: Float64Array, n: number, cos: Float64Array, sin: Float64Array, inv: boolean) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len, half = len >> 1;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = inv ? sin[k * step] : -sin[k * step];
        const a = i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

function fft2(re: Float64Array, im: Float64Array, n: number, inv = false) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) { cos[k] = Math.cos((2 * Math.PI * k) / n); sin[k] = Math.sin((2 * Math.PI * k) / n); }
  const r = new Float64Array(n), c = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    r.set(re.subarray(y * n, y * n + n)); c.set(im.subarray(y * n, y * n + n));
    fft1(r, c, n, cos, sin, inv);
    re.set(r, y * n); im.set(c, y * n);
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) { r[y] = re[y * n + x]; c[y] = im[y * n + x]; }
    fft1(r, c, n, cos, sin, inv);
    for (let y = 0; y < n; y++) { re[y * n + x] = r[y]; im[y * n + x] = c[y]; }
  }
}

function fftBench(n = 1024, reps = 5) {
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let i = 0; i < re.length; i++) re[i] = Math.sin(i * 0.001) + ((i * 2654435761) % 997) / 997;
  const ref = re.slice();
  const times: number[] = [];
  for (let k = 0; k < reps; k++) {
    const t = performance.now();
    fft2(re, im, n); fft2(re, im, n, true);
    times.push(performance.now() - t);
    for (let i = 0; i < re.length; i++) { re[i] /= n * n; im[i] /= n * n; }
  }
  let err = 0;
  for (let i = 0; i < re.length; i++) err = Math.max(err, Math.abs(re[i] - ref[i]));
  times.sort((a, b) => a - b);
  // one forward + one inverse 2D transform per timing
  const res = { n, forwardPlusInverseMs: Math.round(times[Math.floor(reps / 2)]), roundTripMaxErr: err };
  log(JSON.stringify(res));
  return res;
}

Object.assign(window, { bench, fftBench, ortVersion: ort.env.versions });
log('ready');
