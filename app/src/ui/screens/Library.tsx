// The model library (docs/spec/ui.md §2.8): one row per catalogue entry with its example image, task, licence, state,
// the size of the variant this device would use, Download / Cancel / Delete, and the upstream credit. Everything
// goes through the ModelStore, so downloads the engine starts show here too. Loaded on first use.
import { useEffect, useState } from 'react';
import type { ModelState, ModelStore } from '@/core/models';
import type { Task } from '@/core/signals-api';
import { Thumb } from '@/ui/components/Thumb';
import { modelImage } from '@/ui/lib/assets';
import { Button } from '@/ui/components/ui/button';
import type { AppDeps } from '@/ui/types';

interface Props {
  store: ModelStore;
  models: AppDeps['models'];
  assets: string;
  onBack: () => void;
}

interface Row {
  variant: number;
  state: ModelState;
}

const TASK: Record<Task, string> = {
  depth: 'depth',
  'mask-person': 'person mask',
  'mask-object': 'object mask',
  edges: 'edges',
  features: 'features',
};
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function stateText(s: ModelState): string {
  switch (s.kind) {
    case 'absent':
      return 'not downloaded';
    case 'downloading':
      return `downloading ${s.total ? Math.round((100 * s.loaded) / s.total) : 0}%`;
    case 'ready':
      return 'ready';
    case 'evicted':
      return 'removed by the browser';
    case 'failed':
      return { network: 'failed: network', quota: 'failed: storage full', integrity: 'failed: file check' }[
        s.reason
      ];
  }
}

export default function Library({ store, models, assets, onBack }: Props) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [used, setUsed] = useState<number>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let alive = true;
    // Reads overlap during a download: a row keeps only its newest read (an older one can resolve later).
    let reads = 0;
    const newest = new Map<string, number>();
    const read = async (ids: string[]) => {
      const n = ++reads;
      for (const id of ids) newest.set(id, n);
      const next = await Promise.all(
        models.entries
          .filter((e) => ids.includes(e.id))
          .map(async (e) => {
            const variant = await models.variant(e);
            return [e.id, { variant, state: await store.state({ model: e.id, variant }) }] as const;
          }),
      );
      const bytes = await store.usedBytes();
      if (!alive) return;
      const fresh = next.filter(([id]) => newest.get(id) === n);
      setRows((r) => ({ ...r, ...Object.fromEntries(fresh) }));
      setUsed(bytes);
    };
    void read(models.entries.map((e) => e.id));
    // The store reports every chunk of a download: re-read at most once per frame.
    const dirty = new Set<string>();
    let frame = 0;
    const off = store.onChange((id) => {
      dirty.add(id);
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        const ids = [...dirty];
        dirty.clear();
        void read(ids);
      });
    });
    return () => {
      alive = false;
      off();
      cancelAnimationFrame(frame);
    };
  }, [store, models]);

  const act = async (f: () => Promise<void> | void) => {
    setError(undefined);
    try {
      await f();
    } catch (e) {
      if ((e as Error)?.name !== 'Cancelled') setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-4 py-5 lg:px-8">
      <header className="flex items-center gap-3 border-b pb-4">
        <Button variant="outline" size="sm" onClick={onBack}>
          Back
        </Button>
        <h1 className="text-[17px] font-semibold">Models</h1>
        <span className="ml-auto font-mono text-xs text-muted-foreground" data-testid="used">
          {used === undefined ? '' : `${mb(used)} stored`}
        </span>
      </header>
      <p className="text-[13px] text-(--text-2)">
        Every model runs in this browser and is stored here after its first download. Delete frees the space;
        a look that needs a deleted model downloads it again.
      </p>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <ul className="flex flex-col">
        {models.entries.map((e) => {
          const row = rows[e.id];
          const ref = row && { model: e.id, variant: row.variant };
          const s = row?.state;
          return (
            <li key={e.id} className="flex flex-col gap-3 border-b py-4 sm:flex-row" data-model={e.id}>
              <Thumb
                src={modelImage(assets, e.id)}
                alt={`${e.label}: its ${TASK[e.task]} on the sample photo`}
                name={e.label}
                size={96}
                className="size-24 shrink-0 rounded-[3px]"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2 className="font-medium">{e.label}</h2>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {TASK[e.task]} · {e.licence.spdx} · {row ? mb(e.variants[row.variant].file.bytes) : ''}
                  </span>
                </div>
                <p className="text-[13px] text-(--text-2)">{e.summary}</p>
                <p className="text-xs text-muted-foreground">
                  From{' '}
                  <a href={e.upstream} className="underline underline-offset-2 hover:text-foreground">
                    {e.licence.attribution}
                  </a>
                </p>
                {s?.kind === 'evicted' && (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-(--text-2)">
                    The browser removed this model to free space. It downloads again when a look needs it.
                    <Button variant="outline" size="sm" className="h-7" onClick={() => store.dismiss(e.id)}>
                      Dismiss
                    </Button>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-start gap-1.5 sm:w-40 sm:items-end">
                <span className="font-mono text-xs" data-testid="state" aria-hidden>
                  {s ? stateText(s) : '…'}
                </span>
                {/* read out when the state changes, not at every percent */}
                <span className="sr-only" aria-live="polite">
                  {s && (s.kind === 'downloading' ? 'downloading' : stateText(s))}
                </span>
                {s?.kind === 'downloading' && (
                  <div className="h-0.5 w-full bg-secondary" aria-hidden>
                    <div
                      className="h-full bg-(--hi)"
                      style={{ width: `${(100 * s.loaded) / (s.total || 1)}%` }}
                    />
                  </div>
                )}
                {ref && s?.kind === 'downloading' && (
                  <Button variant="outline" size="sm" onClick={() => store.cancel(ref)}>
                    Cancel
                  </Button>
                )}
                {ref && s && s.kind !== 'downloading' && s.kind !== 'ready' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => act(() => store.download(ref, () => {}))}
                  >
                    Download
                  </Button>
                )}
                {s?.kind === 'ready' && (
                  <Button variant="outline" size="sm" onClick={() => act(() => store.remove(e.id))}>
                    Delete
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
