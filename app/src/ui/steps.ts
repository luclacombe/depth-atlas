// The step list of the first run and of a look's preparation (docs/spec/ui.md §2.3): one line per step, each with a
// state the user reads from its mark (done ✓, current ›, pending blank). Lines come from what the engine says it
// still needs (Readiness) and what it reports (EngineProgress), never from knowing the looks.
import type { EngineProgress, Readiness, SubjectMode } from '@/core/engine';

export type StepState = 'pending' | 'current' | 'done' | 'failed';

export interface Step {
  id: string;
  state: StepState;
  /** 0..1 while a fetch runs (a thin bar, no numbers). */
  progress?: number;
}

/** `fetch <model>` with the model's label as an id: "Depth Anything V2 Small" -> "depth-anything-v2-small". */
export const fetchStep = (label: string) =>
  `fetch ${label
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-|-$/g, '')}`;

const pending = (id: string): Step => ({ id, state: 'pending' });

/**
 * The lines known before anything runs: the downloads; for a new photo or mode the models, derive and the upload of
 * the base fields; each field group the looks need. `render` closes the list.
 * Model runs of groups (edges, features) are inserted when the engine reports them.
 */
export function planSteps(opts: {
  downloads: Readiness['downloads'];
  /** A new photo in this mode: depth, its mask, the base fields. */
  photo?: { subject: SubjectMode };
  /** The same photo in another mode: its mask, the base fields again. */
  remask?: SubjectMode;
  groups?: string[];
}): Step[] {
  const lines = opts.downloads.map((d) => fetchStep(d.label));
  const subject = opts.photo?.subject ?? opts.remask;
  if (opts.photo) lines.push('depth');
  if (subject !== undefined) {
    if (subject !== 'scene') lines.push('mask');
    lines.push('derive', 'upload fields');
  }
  for (const g of opts.groups ?? []) lines.push(`derive ${g}`);
  lines.push('render');
  return [...new Set(lines)].map(pending);
}

/** The step a progress event is about, with its new state; undefined for events that are not steps. */
function stepOf(p: EngineProgress): { ids: string[]; state: StepState; progress?: number } | undefined {
  switch (p.stage) {
    case 'download': {
      const done = p.total > 0 && p.loaded >= p.total;
      return {
        ids: [fetchStep(p.model)],
        state: done ? 'done' : 'current',
        progress: p.loaded / (p.total || 1),
      };
    }
    case 'fields':
      // the renderer derives and uploads the base fields in one call (engine.md UX decision 10)
      if (p.group === 'base')
        return { ids: p.done ? ['derive', 'upload fields'] : ['derive'], state: p.done ? 'done' : 'current' };
      return { ids: [`derive ${p.group}`], state: p.done ? 'done' : 'current' };
    case 'backend':
      return undefined;
    default:
      return { ids: [p.stage], state: p.done ? 'done' : 'current' };
  }
}

/** The list after one progress event. A step the plan did not name (a group's model run) goes before `render`. */
export function applyProgress(steps: Step[], p: EngineProgress): Step[] {
  const s = stepOf(p);
  if (!s) return steps;
  let out = steps;
  for (const id of s.ids) {
    const next: Step = {
      id,
      state: s.state,
      ...(s.state === 'current' && s.progress !== undefined ? { progress: s.progress } : {}),
    };
    const at = out.findIndex((x) => x.id === id);
    if (at >= 0) {
      if (out[at].state === 'done') continue; // a shared download reports again for each waiter
      out = out.map((x, i) => (i === at ? next : x));
    } else {
      const end = out.findIndex((x) => x.id === 'render');
      const i = end < 0 ? out.length : end;
      out = [...out.slice(0, i), next, ...out.slice(i)];
    }
  }
  return out;
}

/** Every step done (the last draw happened). */
export const finish = (steps: Step[]): Step[] => steps.map((s) => ({ id: s.id, state: 'done' }));

/** The step that failed: the current one, else the first pending one. */
export function fail(steps: Step[]): Step[] {
  const at = steps.findIndex((s) => s.state === 'current');
  const i = at >= 0 ? at : steps.findIndex((s) => s.state === 'pending');
  return i < 0 ? steps : steps.map((s, j) => (j === i ? { id: s.id, state: 'failed' } : s));
}
