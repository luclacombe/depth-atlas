// Fixtures: RawSignals stored on disk (docs/spec/foundation.md §5). Dev and test only: the dev server serves
// app/fixtures/ at /fixtures/; production builds do not contain them.
import { REF_SIZE, type RawSignals } from './signals';

export interface FixtureMeta {
  name: string;
  source_url: string;
  licence: string;
  author: string;
  crop: { x: number; y: number; size: number; source_size: [number, number] };
  depthModel: string;
  maskModel: string;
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
    get(fixtureUrl(name, 'depth.u16')).then((r) => r.arrayBuffer()),
    get(fixtureUrl(name, 'mask.u8')).then((r) => r.arrayBuffer()),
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
      depthModel: meta.depthModel,
      maskModel: meta.maskModel,
      backend: 'wasm',
      ms: performance.now() - t0,
    },
  };
}
