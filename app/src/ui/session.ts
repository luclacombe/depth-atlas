// The editor's side of the engine (docs/spec/ui.md §2.3, §3.3; engine.md §5): one job at a time brings the engine
// to what the user wants (a photo, a subject mode, one or two looks prepared), asking before an optional download.
// The App draws once a job is done; this module never renders.
//
// Rules (engine.md §3.3, §5):
//   - A new job detaches the previous one (its AbortSignal): the engine finishes what it started, so the newer job
//     waits for or reuses that work.
//   - web-default models download inside setPhoto / prepare. A web-optional one (a look's or the object mask's)
//     needs a yes first, then store.download, then prepare (UX decision 3). A photo opened in object mode with that
//     model missing opens in person mode first; the editor then asks.
//   - After a WebGL context loss render() throws FieldsMissing: the App calls invalidate(), which prepares again.
import type { LookId, LookInfo } from '@/core/effects';
import type { Engine, EngineProgress, Readiness, SubjectMode } from '@/core/engine';
import type { ModelStore } from '@/core/models';
import type { CropBox } from '@/core/signals';
import { Cancelled } from '@/core/signals-api';
import { applyProgress, fail, finish, planSteps, type Step } from './steps';

/** What the editor needs drawable: the mode and the looks (A, then B in a compose). */
export interface Want {
  subject: SubjectMode;
  looks: LookId[];
}

export type Download = Readiness['downloads'][number];

export type Status =
  | { kind: 'idle' } // no photo yet, or the last job was cancelled
  | { kind: 'busy'; steps: Step[]; photo: boolean } // photo: a new photo (the first-run screen)
  | { kind: 'confirm'; downloads: Download[] } // waiting for the user's yes to optional downloads
  | { kind: 'error'; error: unknown; steps: Step[]; photo: boolean }
  | { kind: 'ready' };

/** How a photo job ended for the App: the editor opens (ready, or at a download question), or it does not. */
export type PhotoResult = 'ready' | 'confirm' | 'failed' | 'cancelled';

export const wantKey = (w: Want) => `${w.subject}|${w.looks.join('+')}`;
const unique = (ds: Download[]) => [...new Map(ds.map((d) => [d.model, d])).values()];

export class Session {
  status: Status = { kind: 'idle' };
  /** False when the last photo or mode found no subject (its mask covers under 1% of the frame). */
  subjectFound = true;
  backend: 'webgpu' | 'wasm' | undefined;
  private job: AbortController | undefined;
  private want: Want | undefined;
  private readyKey: string | undefined;
  private photoArgs: { bitmap: ImageBitmap; crop: CropBox } | undefined;
  /** The engine does not hold photoArgs yet (a new photo, or its setPhoto failed): every job starts with it. */
  private photoPending = false;
  /** The last photo whose setPhoto resolved: what the editor goes back to when a new photo is cancelled. */
  private good: { bitmap: ImageBitmap; crop: CropBox } | undefined;
  /** The mode subjectFound was measured in (a superseded setSubject never reports). */
  private foundFor: SubjectMode | undefined;
  private answer: ((yes: boolean) => void) | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly engine: Engine,
    private readonly store: ModelStore,
    private readonly looks: LookInfo[],
    /** The user said no to these downloads: the App goes back to what it drew before. */
    private readonly onDecline: (want: Want, declined: Download[]) => void,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** The engine can draw exactly this (render would not throw, unless the context was lost meanwhile). */
  readyFor(w: Want): boolean {
    return this.status.kind === 'ready' && this.readyKey === wantKey(w);
  }

  /** A new photo (or crop), then the wanted mode and looks. */
  photo(bitmap: ImageBitmap, crop: CropBox, want: Want): Promise<PhotoResult> {
    this.photoArgs = { bitmap, crop };
    this.photoPending = true;
    return this.start(want, true);
  }

  /** Bring the engine to this mode and these looks, unless it is there or on its way. */
  update(want: Want): void {
    if (!this.photoArgs) return;
    const key = wantKey(want);
    // after a failure the same want waits for Retry; another look or mode tries again
    if (this.status.kind === 'error' && this.want && wantKey(this.want) === key) return;
    if (this.job && this.want && wantKey(this.want) === key) return; // on its way
    if (this.readyKey === key && this.status.kind === 'ready') return;
    void this.start(want, this.photoPending);
  }

  /** render() threw FieldsMissing (a context loss dropped the field groups): prepare again. */
  invalidate(): void {
    this.readyKey = undefined;
    if (this.want && this.photoArgs) void this.start(this.want, this.photoPending);
  }

  /** The user's answer to the download question. */
  confirm(yes: boolean): void {
    const answer = this.answer;
    this.answer = undefined;
    answer?.(yes);
  }

  /** Try the failed job again (Retry). */
  retry(): Promise<PhotoResult> | undefined {
    if (!this.want || this.status.kind !== 'error') return undefined;
    return this.start(this.want, this.photoPending);
  }

  /**
   * Stop waiting (Cancel on the first-run screen). The engine finishes what it started, unseen, so after a cancelled
   * new photo it may hold that photo: the next job sets the last good one again (the App still holds its bitmap).
   */
  cancel(): void {
    this.job?.abort();
    this.job = undefined;
    this.answer = undefined;
    if (this.photoPending && this.good) {
      this.photoArgs = this.good;
      this.readyKey = undefined;
    }
    this.set(this.readyKey ? { kind: 'ready' } : { kind: 'idle' });
  }

  dispose(): void {
    this.job?.abort();
    this.listeners.clear();
  }

  private set(status: Status) {
    this.status = status;
    this.listeners.forEach((l) => l());
  }

  private groups(look: LookId): string[] {
    return this.looks.find((l) => l.id === look)?.fields ?? [];
  }

  private start(want: Want, photo: boolean): Promise<PhotoResult> {
    this.job?.abort();
    this.answer = undefined;
    const job = (this.job = new AbortController());
    const before = this.readyKey;
    this.want = want;
    this.readyKey = undefined;
    // A photo job settles for the App as soon as the editor can open: at a download question, or at the end.
    let settle!: (r: PhotoResult) => void;
    const settled = new Promise<PhotoResult>((r) => (settle = r));
    void this.run(want, photo, job.signal, before, () => settle('confirm')).then(settle);
    return settled;
  }

  private async run(
    want: Want,
    photo: boolean,
    signal: AbortSignal,
    before: string | undefined,
    asking: () => void,
  ): Promise<PhotoResult> {
    const { engine } = this;
    let steps: Step[] = [];
    // The first-run screen shows a photo's steps; once the editor opens at a question, the preview shows them.
    let first = photo;
    const busy = () => this.set({ kind: 'busy', steps, photo: first });
    const progress = (p: EngineProgress) => {
      if (signal.aborted) return;
      if (p.stage === 'backend') this.backend = p.backend;
      steps = applyProgress(steps, p);
      busy();
    };
    const optional = async (target: { look?: LookId; subject: SubjectMode }) =>
      (await engine.readiness(target)).downloads.filter((d) => d.optional);

    try {
      if (photo) {
        const { bitmap, crop } = this.photoArgs!;
        const deferObject = want.subject === 'object' && (await optional({ subject: 'object' })).length > 0;
        const subject = deferObject ? 'person' : want.subject;
        const r = await engine.readiness({ subject });
        steps = planSteps({
          downloads: r.downloads.filter((d) => !d.optional),
          photo: { subject },
          groups: want.looks.flatMap((l) => this.groups(l)),
        });
        busy();
        this.subjectFound = (await engine.setPhoto(bitmap, crop, subject, progress, signal)).subjectFound;
        this.foundFor = subject;
        this.photoPending = false;
        this.good = { bitmap, crop };
      }

      // What the looks still need in the wanted mode (its mask model included, when the mode changes).
      const rs = await Promise.all(
        want.looks.map((look) => engine.readiness({ look, subject: want.subject })),
      );
      if (signal.aborted) throw new Cancelled();
      const downloads = unique(rs.flatMap((r) => r.downloads));
      const asked = downloads.filter((d) => d.optional);
      const remask = want.subject !== engine.subject;
      if (asked.length) {
        this.set({ kind: 'confirm', downloads: asked });
        if (photo) asking();
        first = false;
        const yes = await new Promise<boolean>((resolve, reject) => {
          this.answer = resolve;
          signal.addEventListener('abort', () => reject(new Cancelled()), { once: true });
        });
        if (!yes) {
          this.job = undefined;
          // a new photo is in the engine: what was ready was for the old one
          this.readyKey = photo ? undefined : before;
          this.set({ kind: 'ready' });
          this.onDecline(want, asked);
          return 'cancelled';
        }
      }
      // A photo's plan already lists its groups; after a question, or for a switch, plan what is left.
      if (asked.length || (!photo && (remask || !rs.every((r) => r.ready)))) {
        const groups = want.looks.flatMap((l, i) => (rs[i].ready ? [] : this.groups(l)));
        steps = planSteps({ downloads, remask: remask ? want.subject : undefined, groups });
        busy();
      }
      for (const d of asked)
        await this.store.download(
          { model: d.model, variant: d.variant },
          ({ loaded, total }) => progress({ stage: 'download', model: d.label, loaded, total }),
          signal,
        );
      // setSubject for the current mode reuses its mask: it reports subjectFound after a superseded switch
      if (remask || this.foundFor !== want.subject) {
        this.subjectFound = (await engine.setSubject(want.subject, progress, signal)).subjectFound;
        this.foundFor = want.subject;
      }
      for (const look of want.looks) await engine.prepare(look, progress, signal);
      if (signal.aborted) throw new Cancelled();

      this.job = undefined;
      this.readyKey = wantKey(want);
      if (steps.length) this.set({ kind: 'busy', steps: finish(steps), photo: first });
      this.set({ kind: 'ready' });
      return 'ready';
    } catch (error) {
      if (signal.aborted || error instanceof Cancelled) return 'cancelled';
      this.job = undefined;
      this.set({ kind: 'error', error, steps: fail(steps), photo: first });
      return 'failed';
    }
  }
}
