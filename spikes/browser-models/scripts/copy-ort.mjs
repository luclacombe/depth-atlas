// Copy the ONNX Runtime wasm files that transformers.js loads into public/ort/,
// so they are served from our own origin (CSP: no jsdelivr). Only the asyncify build is used (WebGPU and WASM).
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
// transformers.js pins an exact onnxruntime-web version: prefer its nested copy, else the hoisted one.
const tfDir = 'node_modules/@huggingface/transformers';
const want = JSON.parse(readFileSync(join(tfDir, 'package.json'), 'utf8')).dependencies['onnxruntime-web'];
const ortDir = [join(tfDir, 'node_modules/onnxruntime-web'), 'node_modules/onnxruntime-web'].find(existsSync);
const have = JSON.parse(readFileSync(join(ortDir, 'package.json'), 'utf8')).version;
if (have !== want) throw new Error(`onnxruntime-web ${have} != ${want} required by transformers.js`);
const dist = join(ortDir, 'dist');
mkdirSync('public/ort', { recursive: true });
for (const f of readdirSync(dist).filter((f) => /^ort-wasm-simd-threaded\.asyncify\.(wasm|mjs)$/.test(f))) {
  cpSync(join(dist, f), join('public/ort', f));
}
console.log(`copied onnxruntime-web ${have} wasm files from ${dist}`);
