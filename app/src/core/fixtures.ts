// Fixtures: a crop and its model outputs stored on disk (docs/spec/foundation.md §5, engine.md §5), written by
// tools/export_fixtures.py (format: app/fixtures/README.md). Dev and test only: the dev server serves app/fixtures/
// at /fixtures/; production builds do not contain them.
import type { Task, TaskOutputs } from './signals-api';
import { REF_SIZE, type RawSignals } from './signals';

/** The file of each task output (explore/appref/signals_onnx.py OUTPUT_FILES). */
export const OUTPUT_FILES: Record<Task, string> = {
  depth: 'depth.u16',
  'mask-person': 'mask.u8',
  'mask-object': 'mask-object.u8',
  edges: 'edges.u8',
  features: 'features.f16',
};
/** DINOv2-small at 518: 37 x 37 patches, 384 dims. */
const FEATURES = { grid: 37, dims: 384 };

export interface FixtureMeta {
  name: string;
  source_url: string;
  licence: string;
  author: string;
  crop: { x: number; y: number; size: number; source_size: [number, number] };
  /** The model pin of every task output the fixture has; its file is OUTPUT_FILES[task]. */
  models: Partial<Record<Task, string>>;
}

/** Decode raw little-endian uint16 depth (depth * 65535) to 0..1 floats. */
export function decodeDepthU16(buf: ArrayBuffer): Float32Array {
  const dv = new DataView(buf);
  const n = buf.byteLength / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dv.getUint16(i * 2, true) / 65535;
  return out;
}

/** Decode raw uint8 mask (mask * 255) to 0..1 floats. */
export function decodeMaskU8(buf: ArrayBuffer): Float32Array {
  const b = new Uint8Array(buf);
  const out = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b[i] / 255;
  return out;
}

/** Decode raw little-endian float16 to float32 (bit level: Float16Array is not in every target browser). */
export function decodeF16(buf: ArrayBuffer): Float32Array {
  const dv = new DataView(buf);
  const out = new Float32Array(buf.byteLength / 2);
  for (let i = 0; i < out.length; i++) {
    const h = dv.getUint16(i * 2, true);
    const e = (h >> 10) & 0x1f;
    const f = h & 0x3ff;
    const v = e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15);
    out[i] = h & 0x8000 ? -v : v;
  }
  return out;
}

function decodeOutput(name: string, task: Task, buf: ArrayBuffer): TaskOutputs[Task] {
  const n = REF_SIZE * REF_SIZE;
  const { grid, dims } = FEATURES;
  const bytes = task === 'features' ? 2 * grid * grid * dims : task === 'depth' ? 2 * n : n;
  if (buf.byteLength !== bytes) throw new Error(`fixture ${name}: ${OUTPUT_FILES[task]} has a bad size`);
  if (task === 'features') return { ...FEATURES, data: decodeF16(buf) };
  return task === 'depth' ? decodeDepthU16(buf) : decodeMaskU8(buf);
}

async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`fixture: ${url} -> HTTP ${r.status}`);
  return r;
}

/** RGBA8 pixels of a PNG, decoded without colour management or premultiplication. */
export async function decodePngRgba(
  blob: Blob,
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2d canvas unavailable');
  ctx.drawImage(bmp, 0, 0);
  const { width, height } = bmp;
  bmp.close();
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}

export function fixtureUrl(name: string, file: string): string {
  return `${import.meta.env.BASE_URL}fixtures/${encodeURIComponent(name)}/${file}`;
}

export async function loadFixtureMeta(name: string): Promise<FixtureMeta> {
  return (await (await get(fixtureUrl(name, 'meta.json'))).json()) as FixtureMeta;
}

/** Load fixture `name` as RawSignals (dev/test only). */
export async function loadFixture(name: string): Promise<RawSignals> {
  const t0 = performance.now();
  const [meta, png, depthBuf, maskBuf] = await Promise.all([
    loadFixtureMeta(name),
    get(fixtureUrl(name, 'image.png')).then((r) => r.blob()),
    get(fixtureUrl(name, OUTPUT_FILES.depth)).then((r) => r.arrayBuffer()),
    get(fixtureUrl(name, OUTPUT_FILES['mask-person'])).then((r) => r.arrayBuffer()),
  ]);
  const img = await decodePngRgba(png);
  const n = REF_SIZE * REF_SIZE;
  if (img.width !== REF_SIZE || img.height !== REF_SIZE)
    throw new Error(`fixture ${name}: image is not 1024x1024`);
  if (depthBuf.byteLength !== n * 2 || maskBuf.byteLength !== n)
    throw new Error(`fixture ${name}: bad sizes`);
  return {
    size: REF_SIZE,
    image: img.data,
    depth: decodeDepthU16(depthBuf),
    mask: decodeMaskU8(maskBuf),
    meta: {
      depthModel: meta.models.depth ?? '',
      maskModel: meta.models['mask-person'] ?? '',
      backend: 'wasm',
      ms: performance.now() - t0,
    },
  };
}

/** Every task output fixture `name` has (the tasks its meta.json lists), decoded (dev/test only). */
export async function loadFixtureOutputs(name: string): Promise<Partial<TaskOutputs>> {
  const tasks = Object.keys((await loadFixtureMeta(name)).models) as Task[];
  const bufs = await Promise.all(
    tasks.map((t) => get(fixtureUrl(name, OUTPUT_FILES[t])).then((r) => r.arrayBuffer())),
  );
  return Object.fromEntries(tasks.map((t, i) => [t, decodeOutput(name, t, bufs[i])])) as Partial<TaskOutputs>;
}
