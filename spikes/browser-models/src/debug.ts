// Bisect MODNet on WebGPU: run models/modnet_debug.onnx (every intermediate exposed) with onnxruntime-web
// directly, fingerprint each output, save to results via /save. See debug/modnet_debug.py.
import * as ort from 'onnxruntime-web/webgpu';

ort.env.wasm.wasmPaths = {
  mjs: new URL('/ort/ort-wasm-simd-threaded.asyncify.mjs', location.href).href,
  wasm: new URL('/ort/ort-wasm-simd-threaded.asyncify.wasm', location.href).href,
};

async function run(ep: 'webgpu' | 'wasm', opts: Record<string, unknown> = {}) {
  const model = new Uint8Array(await (await fetch('/local/models/modnet_debug.onnx')).arrayBuffer());
  const x = new Float32Array(await (await fetch('/local/out/plain-lindgren/in_mask_512.f32')).arrayBuffer());
  const s = await ort.InferenceSession.create(model, { executionProviders: [ep], ...opts });
  const outs = await s.run({ input: new ort.Tensor('float32', x, [1, 3, 512, 512]) });
  const res = [];
  for (const name of s.outputNames) {
    const t = outs[name];
    const d = t.data as Float32Array;
    let sum = 0, abs = 0, sq = 0;
    for (let i = 0; i < d.length; i++) { sum += d[i]; abs += Math.abs(d[i]); sq += d[i] * d[i]; }
    const mean = sum / d.length;
    res.push({ name, shape: t.dims, mean, absmean: abs / d.length, std: Math.sqrt(Math.max(0, sq / d.length - mean * mean)) });
  }
  await s.release();
  return res;
}
declare global { interface Window { debug: { run: typeof run } } }
window.debug = { run };

/** Minimal Conv repro (debug/conv_repro.py): run models/conv_<cin>.onnx and save the output. */
async function conv(cin: number, tag: string, opts: Record<string, unknown> = {}) {
  const model = new Uint8Array(await (await fetch(`/local/models/conv_${cin}.onnx`)).arrayBuffer());
  const x = new Float32Array(await (await fetch(`/local/models/conv_in_${cin}.f32`)).arrayBuffer());
  const s = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'], ...opts });
  const y = (await s.run({ x: new ort.Tensor('float32', x, [1, cin, 128, 128]) })).y.data as Float32Array;
  await fetch(`/save?path=${encodeURIComponent(`_conv/${tag}_${cin}.f32`)}`, { method: 'POST', body: y as unknown as BodyInit });
  await s.release();
}
(window as unknown as { conv: typeof conv }).conv = conv;
