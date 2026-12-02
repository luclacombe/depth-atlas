import { describe, expect, it, vi } from 'vitest';
import type { LookInfo } from '@/core/effects';
import type { Engine, Readiness, SubjectMode } from '@/core/engine';
import type { ModelStore } from '@/core/models';
import { Session, type Want } from './session';

const LOOKS = [
  { id: 'plain', fields: [] },
  { id: 'feat', fields: ['dino'] },
] as unknown as LookInfo[];
const DINO = { model: 'dinov2-small', variant: 0, label: 'DINOv2-small', bytes: 44.4e6, optional: true };

/** An engine that answers at once; `missing` lists the web-optional models not on the device. */
function fakeEngine(missing: Set<string>) {
  let subject: SubjectMode = 'person';
  const engine = {
    get subject() {
      return subject;
    },
    setPhoto: vi.fn(async (_b: unknown, _c: unknown, s: SubjectMode, on: (p: unknown) => void) => {
      subject = s;
      on({ stage: 'depth', done: true });
      on({ stage: 'fields', group: 'base', done: true });
      return { subjectFound: true };
    }),
    setSubject: vi.fn(async (s: SubjectMode) => {
      subject = s;
      return { subjectFound: false };
    }),
    readiness: vi.fn(async ({ look }: { look?: string }): Promise<Readiness> => {
      const downloads = look === 'feat' && missing.has(DINO.model) ? [DINO] : [];
      return { ready: downloads.length === 0, downloads };
    }),
    prepare: vi.fn(async () => {}),
  };
  return engine;
}

function fakeStore(missing: Set<string>) {
  return {
    download: vi.fn(async ({ model }: { model: string }) => void missing.delete(model)),
  } as unknown as ModelStore & { download: ReturnType<typeof vi.fn> };
}

const bitmap = {} as ImageBitmap;
const crop = { x: 0, y: 0, size: 10 };
const want = (looks: string[], subject: SubjectMode = 'person'): Want => ({ subject, looks });
const settled = () => new Promise((r) => setTimeout(r, 0));

function setup(missing = new Set<string>()) {
  const engine = fakeEngine(missing);
  const store = fakeStore(missing);
  const onDecline = vi.fn();
  const session = new Session(engine as unknown as Engine, store, LOOKS, onDecline);
  return { engine, store, onDecline, session };
}

describe('Session', () => {
  it('a photo: setPhoto, prepare each look, then ready for exactly that want', async () => {
    const { engine, session } = setup();
    expect(await session.photo(bitmap, crop, want(['plain']))).toBe('ready');
    expect(engine.setPhoto).toHaveBeenCalledOnce();
    expect(engine.prepare).toHaveBeenCalledWith('plain', expect.any(Function), expect.any(AbortSignal));
    expect(session.readyFor(want(['plain']))).toBe(true);
    expect(session.readyFor(want(['feat']))).toBe(false);
  });

  it('a web-optional model: asks first; yes downloads through the store, then prepares', async () => {
    const { engine, store, session } = setup(new Set([DINO.model]));
    await session.photo(bitmap, crop, want(['plain']));
    session.update(want(['plain', 'feat']));
    await settled();
    expect(session.status).toEqual({ kind: 'confirm', downloads: [DINO] });
    session.confirm(true);
    await vi.waitFor(() => expect(session.status.kind).toBe('ready'));
    expect(store.download).toHaveBeenCalledOnce();
    expect(engine.prepare).toHaveBeenCalledWith('feat', expect.any(Function), expect.any(AbortSignal));
    expect(session.readyFor(want(['plain', 'feat']))).toBe(true);
  });

  it('no to a download: nothing fetched, the previous scene stays ready, the App is told', async () => {
    const { store, onDecline, session } = setup(new Set([DINO.model]));
    await session.photo(bitmap, crop, want(['plain']));
    session.update(want(['feat']));
    await settled();
    session.confirm(false);
    await vi.waitFor(() => expect(onDecline).toHaveBeenCalledWith(want(['feat'])));
    expect(store.download).not.toHaveBeenCalled();
    expect(session.readyFor(want(['plain']))).toBe(true);
  });

  it('a photo opening at a download question settles as confirm, so the editor opens and asks', async () => {
    const { session } = setup(new Set([DINO.model]));
    expect(await session.photo(bitmap, crop, want(['feat']))).toBe('confirm');
    expect(session.status.kind).toBe('confirm');
  });

  it('another mode remasks the same photo and reports whether a subject was found', async () => {
    const { engine, session } = setup();
    await session.photo(bitmap, crop, want(['plain']));
    session.update(want(['plain'], 'scene'));
    await vi.waitFor(() => expect(session.readyFor(want(['plain'], 'scene'))).toBe(true));
    expect(engine.setSubject).toHaveBeenCalledOnce();
    expect(session.subjectFound).toBe(false);
  });

  it('a failure shows the failed step; Retry runs the job again', async () => {
    const { engine, session } = setup();
    engine.prepare.mockRejectedValueOnce(new Error('boom'));
    expect(await session.photo(bitmap, crop, want(['plain']))).toBe('failed');
    expect(session.status.kind).toBe('error');
    expect(await session.retry()).toBe('ready');
  });

  it('after a failed look, the same look waits for Retry but another look tries', async () => {
    const { engine, session } = setup();
    await session.photo(bitmap, crop, want(['plain']));
    engine.prepare.mockRejectedValueOnce(new Error('boom'));
    session.update(want(['feat']));
    await vi.waitFor(() => expect(session.status.kind).toBe('error'));
    session.update(want(['feat']));
    expect(session.status.kind).toBe('error');
    session.update(want(['plain']));
    await vi.waitFor(() => expect(session.readyFor(want(['plain']))).toBe(true));
  });

  it('a failed photo: Retry starts again from setPhoto', async () => {
    const { engine, session } = setup();
    engine.setPhoto.mockRejectedValueOnce(new Error('no memory'));
    expect(await session.photo(bitmap, crop, want(['plain']))).toBe('failed');
    expect(await session.retry()).toBe('ready');
    expect(engine.setPhoto).toHaveBeenCalledTimes(2);
  });

  it('invalidate (FieldsMissing after a context loss) prepares again', async () => {
    const { engine, session } = setup();
    await session.photo(bitmap, crop, want(['feat']));
    session.invalidate();
    expect(session.readyFor(want(['feat']))).toBe(false);
    await vi.waitFor(() => expect(session.readyFor(want(['feat']))).toBe(true));
    expect(engine.prepare).toHaveBeenCalledTimes(2);
  });
});
