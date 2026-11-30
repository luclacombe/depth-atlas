// Field groups (docs/spec/engine.md §4.2): each group is a pure function in render/fields/<group>.ts, run in the
// derive worker on the current photo's GroupFields plus, for edges and dino, a model output.
import type { FieldGroup, FieldInputs } from '@/core/renderer';
import type { Fields } from '../derive';

/** The fields every group may read, kept by the derive worker per photo and mode (the rest of Fields is dropped). */
export type GroupFields = Pick<Fields, 'size' | 'lum' | 'eq' | 'mask' | 'nx' | 'ds'>;

/** The sampler a group texture binds to; each has a fixed texture unit (render/renderer.ts). */
export type GroupTextureName = 'uRelief' | 'uTone' | 'uEdges' | 'uF0' | 'uF1' | 'uD0' | 'uD1' | 'uBlocks';
export type GroupTextureFormat = 'R32F' | 'RG32F' | 'RGBA32F';

export const CHANNELS: Record<GroupTextureFormat, number> = { R32F: 1, RG32F: 2, RGBA32F: 4 };

export interface GroupTexture {
  name: GroupTextureName;
  format: GroupTextureFormat;
  size: number; // 1024, or 48 for uBlocks
  /** size * size * channels, row-major (row 0 = image top), channels interleaved. The worker transfers its buffer
   * to the main thread, so it must not be one of the GroupFields arrays (the worker copies those first). */
  data: Float32Array;
}

export type GroupFn<G extends FieldGroup> = (f: GroupFields, input: FieldInputs[G]) => GroupTexture[];
