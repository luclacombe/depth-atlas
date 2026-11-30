// The derive worker's logic: base fields per photo, field groups on the kept GroupFields, what it may transfer.
import { describe, expect, it } from 'vitest';
import { createDeriveHost, type DeriveResponse } from './derive-host';
import { GROUPS } from './fields';
import type { GroupFields } from './fields/types';

const n = 16;
const raw = (maskValue: number) => ({
  size: n,
  image: new Uint8ClampedArray(n * n * 4).map((_, i) => (i * 37) % 256),
  depth: Float32Array.from({ length: n * n }, (_, i) => (i % n) / n),
  mask: new Float32Array(n * n).fill(maskValue),
});

function ok<T extends 'derive' | 'group'>(res: DeriveResponse, type: T) {
  if (!res.ok) throw new Error(res.message);
  expect(res.type).toBe(type);
  return res as Extract<DeriveResponse, { ok: true; type: T }>;
}

describe('derive host', () => {
  it('derive returns T0 to T3 and transfers only those buffers', () => {
    const host = createDeriveHost();
    const { res, transfer } = host({ id: 1, type: 'derive', raw: raw(1) });
    const d = ok(res, 'derive');
    expect([d.t0.length, d.t1.length, d.t2.length, d.t3.length]).toEqual([4, 4, 4, 2].map((c) => c * n * n));
    expect(transfer).toEqual([d.t0.buffer, d.t1.buffer, d.t2.buffer, d.t3.buffer]);
  });

  it('a group before any photo is an error, not a crash', () => {
    const { res } = createDeriveHost()({
      id: 1,
      type: 'group',
      group: 'edges',
      input: new Float32Array(n * n),
    });
    expect(res).toMatchObject({ id: 1, ok: false, message: expect.stringMatching(/no photo/) });
  });

  it('edges uploads its input as one R32F texture and checks its size', () => {
    const host = createDeriveHost();
    host({ id: 1, type: 'derive', raw: raw(1) });
    const input = Float32Array.from({ length: n * n }, (_, i) => i / (n * n));
    const { res, transfer } = host({ id: 2, type: 'group', group: 'edges', input });
    const g = ok(res, 'group');
    expect(g.textures).toEqual([{ name: 'uEdges', format: 'R32F', size: n, data: input }]);
    expect(transfer).toEqual([input.buffer]);
    const bad = host({ id: 3, type: 'group', group: 'edges', input: new Float32Array(5) }).res;
    expect(bad).toMatchObject({
      ok: false,
      message: expect.stringMatching(/edges: expected 256 values, got 5/),
    });
  });

  it('never transfers a kept field: a texture that shares one is copied', () => {
    const host = createDeriveHost();
    host({ id: 1, type: 'derive', raw: raw(1) });
    let kept: GroupFields | undefined;
    const original = GROUPS.relief;
    GROUPS.relief = (f) => {
      kept = f;
      return [{ name: 'uRelief', format: 'R32F', size: f.size, data: f.eq }];
    };
    try {
      const { res, transfer } = host({ id: 2, type: 'group', group: 'relief', input: undefined });
      const tex = ok(res, 'group').textures[0];
      expect(tex.data).not.toBe(kept!.eq);
      expect(Array.from(tex.data)).toEqual(Array.from(kept!.eq));
      expect(transfer).not.toContain(kept!.eq.buffer);
    } finally {
      GROUPS.relief = original;
    }
  });

  it('groups read the latest photo; a failed derive leaves none behind', () => {
    const host = createDeriveHost();
    const seen: number[] = [];
    const original = GROUPS.tone;
    GROUPS.tone = (f) => {
      seen.push(f.mask[0]);
      return [];
    };
    try {
      host({ id: 1, type: 'derive', raw: raw(1) });
      host({ id: 2, type: 'group', group: 'tone', input: undefined });
      host({ id: 3, type: 'derive', raw: raw(0.75) });
      host({ id: 4, type: 'group', group: 'tone', input: undefined });
      expect(seen).toEqual([1, 0.75]);
      expect(host({ id: 5, type: 'derive', raw: null as never }).res.ok).toBe(false); // e.g. a broken message
      expect(host({ id: 6, type: 'group', group: 'tone', input: undefined }).res).toMatchObject({
        ok: false,
        message: expect.stringMatching(/no photo/),
      });
    } finally {
      GROUPS.tone = original;
    }
  });
});
