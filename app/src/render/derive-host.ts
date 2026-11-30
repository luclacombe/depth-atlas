// What the derive worker does with each message, apart from the worker plumbing, so it runs in unit tests.
// State: the current photo's GroupFields (engine.md §4.3: about 21 MB), replaced by every derive request.
import type { FieldGroup, FieldInputs } from '@/core/renderer';
import type { RawSignals } from '@/core/signals';
import { derive, packTextures } from './derive';
import { computeGroup } from './fields';
import type { GroupFields, GroupTexture } from './fields/types';

export type DeriveRequest =
  | { id: number; type: 'derive'; raw: Pick<RawSignals, 'size' | 'image' | 'depth' | 'mask'> }
  | { id: number; type: 'group'; group: FieldGroup; input: FieldInputs[FieldGroup] };

export type DeriveResponse =
  | {
      id: number;
      ok: true;
      type: 'derive';
      size: number;
      t0: Float32Array;
      t1: Float32Array;
      t2: Float32Array;
      t3: Float32Array;
      ms: number;
      subjectFallback: boolean;
      backgroundFallback: boolean;
    }
  | { id: number; ok: true; type: 'group'; textures: GroupTexture[]; ms: number }
  | { id: number; ok: false; message: string };

export interface Reply {
  res: DeriveResponse;
  /** Buffers the worker created for this reply, safe to transfer. */
  transfer: ArrayBuffer[];
}

export function createDeriveHost(): (req: DeriveRequest) => Reply {
  let kept: GroupFields | undefined;

  function run(req: DeriveRequest): Reply {
    const t = performance.now();
    if (req.type === 'derive') {
      kept = undefined; // a failed derive must not leave the previous photo's fields behind
      const f = derive(req.raw);
      const { t0, t1, t2, t3 } = packTextures(f);
      kept = { size: f.size, lum: f.lum, eq: f.eq, mask: f.mask, nx: f.nx, ds: f.ds };
      return {
        res: {
          id: req.id,
          ok: true,
          type: 'derive',
          size: f.size,
          t0,
          t1,
          t2,
          t3,
          ms: performance.now() - t,
          subjectFallback: f.subjectFallback,
          backgroundFallback: f.backgroundFallback,
        },
        transfer: [t0.buffer, t1.buffer, t2.buffer, t3.buffer] as ArrayBuffer[],
      };
    }
    if (!kept) throw new Error(`field group ${req.group}: no photo (setSignals first)`);
    const textures = computeGroup(req.group, kept, req.input);
    // Transferring a kept field's buffer would empty it for the next group: copy any texture that shares one.
    const keptBuffers = new Set<ArrayBufferLike>(
      [kept.lum, kept.eq, kept.mask, kept.nx, kept.ds].map((a) => a.buffer),
    );
    const transfer = new Set<ArrayBuffer>();
    for (const tex of textures) {
      if (keptBuffers.has(tex.data.buffer)) tex.data = tex.data.slice();
      transfer.add(tex.data.buffer as ArrayBuffer);
    }
    return {
      res: { id: req.id, ok: true, type: 'group', textures, ms: performance.now() - t },
      transfer: [...transfer],
    };
  }

  return (req) => {
    try {
      return run(req);
    } catch (err) {
      return {
        res: { id: req.id, ok: false, message: String((err as Error)?.message ?? err) },
        transfer: [],
      };
    }
  };
}
