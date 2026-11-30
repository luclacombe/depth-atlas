import { describe, expect, it } from 'vitest';
import type { Task } from '@/core/signals-api';
import { CATALOGUE, fileUrl, modelFor, pickVariant } from './catalogue';
import files from './files.json';

const TASKS: Task[] = ['depth', 'mask-person', 'mask-object', 'edges', 'features'];

describe('catalogue', () => {
  it('has exactly one model per task (phase 1) and unique ids', () => {
    for (const task of TASKS) {
      expect(
        CATALOGUE.filter((m) => m.task === task),
        task,
      ).toHaveLength(1);
      expect(modelFor(task).task).toBe(task);
    }
    expect(CATALOGUE).toHaveLength(TASKS.length);
    expect(new Set(CATALOGUE.map((m) => m.id)).size).toBe(CATALOGUE.length);
  });

  it('takes every size and hash from files.json, which names no other file', () => {
    const urls = new Set<string>();
    for (const m of CATALOGUE)
      for (const v of m.variants) {
        const url = fileUrl(v.file);
        urls.add(url);
        const meta = (files as Record<string, { bytes: number; sha256: string }>)[url];
        expect(meta, url).toBeDefined();
        expect(v.file.bytes, url).toBe(meta.bytes);
        expect(v.file.bytes, url).toBeGreaterThan(0);
        expect(v.file.sha256, url).toBe(meta.sha256);
        expect(v.file.sha256, url).toMatch(/^[0-9a-f]{64}$/);
      }
    expect(Object.keys(files).sort()).toEqual([...urls].sort()); // a stale entry means: re-run the tool
  });

  it('matches the sizes in engine.md §7.1 (MB = 10^6 bytes)', () => {
    const mb = (id: string) =>
      CATALOGUE.find((m) => m.id === id)!.variants.map((v) => +(v.file.bytes / 1e6).toFixed(1));
    expect(mb('da-v2-small')).toEqual([99.1, 49.6]);
    expect(mb('modnet')).toEqual([13.0, 25.9, 13.0]);
    expect(mb('birefnet-lite')).toEqual([114.8, 98.5]);
    expect(mb('teed')).toEqual([0.2, 0.2]);
    expect(mb('dinov2-small')).toEqual([44.4, 88.5, 44.4]);
  });

  it('marks every fp16 WebGPU variant as needing shader-f16, and nothing else', () => {
    for (const m of CATALOGUE)
      for (const v of m.variants)
        expect(v.requires, `${m.id} ${v.backend} ${v.dtype}`).toBe(
          v.backend === 'webgpu' && v.dtype === 'fp16' ? 'shader-f16' : undefined,
        );
  });

  it('pickVariant: WebGPU with and without shader-f16, and WASM', () => {
    const picks = Object.fromEntries(
      CATALOGUE.map((m) => [
        m.id,
        [pickVariant(m, 'webgpu', true), pickVariant(m, 'webgpu', false), pickVariant(m, 'wasm', false)],
      ]),
    );
    expect(picks).toEqual({
      'da-v2-small': [0, 0, 1], // fp32 on WebGPU either way
      modnet: [0, 1, 2],
      'birefnet-lite': [0, undefined, 1], // no f16: the object worker starts in WASM
      teed: [0, 0, 1],
      'dinov2-small': [0, 1, 2],
    });
    // the WASM pick never depends on the adapter
    for (const m of CATALOGUE) expect(pickVariant(m, 'wasm', true)).toBe(pickVariant(m, 'wasm', false));
  });

  it('keeps the dtype rules of v0 and §3.4: depth fp32 on WebGPU, fp16 for every WASM model but TEED', () => {
    const variant = (id: string, backend: 'webgpu' | 'wasm', f16: boolean) => {
      const m = CATALOGUE.find((e) => e.id === id)!;
      return m.variants[pickVariant(m, backend, f16)!];
    };
    expect(variant('da-v2-small', 'webgpu', true).dtype).toBe('fp32');
    expect(variant('birefnet-lite', 'webgpu', true).inputSize).toBe(1024);
    expect(variant('birefnet-lite', 'wasm', false).inputSize).toBe(512);
    for (const id of ['da-v2-small', 'modnet', 'birefnet-lite', 'dinov2-small'])
      expect(variant(id, 'wasm', false).dtype, id).toBe('fp16');
  });

  it('keeps BiRefNet and DINOv2 optional (downloaded only with consent) and the rest automatic', () => {
    expect(CATALOGUE.filter((m) => m.tier === 'web-optional').map((m) => m.id)).toEqual([
      'birefnet-lite',
      'dinov2-small',
    ]);
  });
});
