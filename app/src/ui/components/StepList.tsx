// The bare step list (ui.md §2.3): mono, one line per step, a mark per state, a thin bar under a fetch in progress.
// A failed step shows the error and Retry in place of its mark's line end.
import type { ReactNode } from 'react';
import type { Step } from '@/ui/steps';
import { cn } from '@/ui/lib/utils';

const MARK: Record<Step['state'], string> = { done: '✓', current: '›', pending: '', failed: '×' };
const SPOKEN: Record<Step['state'], string> = {
  done: 'done',
  current: 'in progress',
  pending: 'waiting',
  failed: 'failed',
};

export function StepList({ steps, failure }: { steps: Step[]; failure?: ReactNode }) {
  return (
    <ol className="flex flex-col font-mono text-xs" aria-label="Steps" aria-live="polite" data-testid="steps">
      {steps.map((s) => (
        <li
          key={s.id}
          data-state={s.state}
          className={cn(
            'grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 py-1',
            s.state === 'pending' && 'text-(--faint)',
            s.state === 'current' && 'text-foreground',
            s.state === 'done' && 'text-(--text-2)',
            s.state === 'failed' && 'text-destructive',
          )}
        >
          <span aria-hidden>{MARK[s.state]}</span>
          <span>
            {s.id}
            <span className="sr-only">: {SPOKEN[s.state]}</span>
          </span>
          {s.state === 'current' && s.progress !== undefined && (
            <span className="col-start-2 mt-1 block h-0.5 bg-secondary" aria-hidden>
              <span
                className="block h-full bg-(--hi)"
                style={{ width: `${Math.round(s.progress * 100)}%` }}
              />
            </span>
          )}
          {s.state === 'failed' && failure && <div className="col-start-2 mt-1 font-sans">{failure}</div>}
        </li>
      ))}
    </ol>
  );
}
