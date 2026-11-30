export {};
// Does a failed WebGPU session creation / inference poison later transformers.js calls in the same realm?
// transformers.js chains all creations (webInitChain) and runs (webInferenceChain) on one promise without a catch.
const DEPTH = { repo: 'onnx-community/depth-anything-v2-small', revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d' };
const MASK = { repo: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12' };

async function attempt(label: string, f: () => Promise<unknown>) {
  try { await f(); return `${label}: ok`; } catch (e) { return `${label}: FAILED ${String((e as Error)?.message ?? e).slice(0, 160)}`; }
}

async function run(which: 'init' | 'infer', recovery: 'none' | 'patch') {
  const tf = await import('@huggingface/transformers');
  tf.env.allowLocalModels = false;
  const base = new URL('/ort/', location.href).href;
  tf.env.backends.onnx.wasm!.wasmPaths = { mjs: `${base}ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${base}ort-wasm-simd-threaded.asyncify.wasm` };
  const log: string[] = [];
  if (which === 'init') {
    // force a session-creation failure on the WebGPU path (unknown EP name)
    log.push(await attempt('webgpu create (forced failure)', () => tf.AutoModel.from_pretrained(MASK.repo, {
      revision: MASK.revision, device: 'webgpu', dtype: 'fp16',
      session_options: { executionProviders: ['no-such-ep'] } as never })));
  } else {
    const m = await tf.AutoModel.from_pretrained(MASK.repo, { revision: MASK.revision, device: 'webgpu', dtype: 'fp16' });
    // force an inference failure: wrong rank input
    log.push(await attempt('webgpu run (forced failure)', () => m({ input: new tf.Tensor('float32', new Float32Array(10), [10]) })));
  }
  const wasm = await attempt('wasm create after failure', async () => {
    const m = await tf.AutoModel.from_pretrained(MASK.repo, { revision: MASK.revision, device: 'wasm', dtype: 'fp16' });
    log.push(await attempt('wasm run after failure', () => m({ input: new tf.Tensor('float32', new Float32Array(3 * 64 * 64), [1, 3, 64, 64]) })));
  });
  log.push(wasm);
  void DEPTH; void recovery;
  return log;
}
declare global { interface Window { fallback: { run: typeof run } } }
window.fallback = { run };
