// Contract (docs/spec/README.md §3). Changing it after M1 needs a note in the PR and a spec update.

export const REF_SIZE = 1024; // all effect parameters are in pixels of a 1024 x 1024 image

export interface CropBox {
  x: number;
  y: number;
  size: number;
} // in source-image pixels, square

export interface RawSignals {
  size: number; // square side in px, REF_SIZE in v0
  image: Uint8ClampedArray; // RGBA8, size*size*4, the cropped photo
  depth: Float32Array; // size*size, 0..1, bigger = closer, robust-normalised over the crop (p1..p99.5)
  mask: Float32Array; // size*size, 0..1 subject alpha
  meta: { depthModel: string; maskModel: string; backend: 'webgpu' | 'wasm'; ms: number };
}
