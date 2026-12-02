// The look rail (docs/spec/ui.md §2.4): families as small-caps headings, looks as rows with a 26 px thumbnail. A look
// whose model is not on this device carries ↓. Saved recipes come first once there are any. On phones the same list
// opens in a sheet from the look label.
import type { Family, LookInfo } from '@/core/effects';
import { Thumb } from '@/ui/components/Thumb';
import { lookImage } from '@/ui/lib/assets';
import { cn } from '@/ui/lib/utils';
import type { Saved } from '@/ui/lib/saved';

interface Props {
  looks: LookInfo[];
  families: Family[];
  current: string;
  /** Looks that would download a model first. */
  needs: ReadonlySet<string>;
  onPick: (look: LookInfo) => void;
  saved: Saved[];
  onSaved: (s: Saved) => void;
  onRemoveSaved: (s: Saved) => void;
  assets: string;
}

const heading = 'px-4 pb-1 font-mono text-[10px] tracking-[0.08em] text-muted-foreground uppercase';

export function LookRail(p: Props) {
  return (
    <nav aria-label="Looks" className="flex flex-col gap-2.5 py-3">
      {p.saved.length > 0 && (
        <div role="group" aria-labelledby="rail-saved">
          <h3 id="rail-saved" className={heading}>
            Saved
          </h3>
          <ul>
            {p.saved.map((s) => (
              <li key={s.name} className="group flex items-center pr-2 hover:bg-accent">
                <button
                  type="button"
                  onClick={() => p.onSaved(s)}
                  className="flex min-h-8 min-w-0 flex-1 items-center px-4 text-left text-[13px]"
                >
                  <span className="truncate">{s.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove saved recipe ${s.name}`}
                  onClick={() => p.onRemoveSaved(s)}
                  className="size-6 font-mono text-xs text-muted-foreground hover:text-foreground"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.families.map((f) => {
        const looks = p.looks.filter((l) => l.family === f.id);
        if (!looks.length) return null;
        return (
          <div key={f.id} role="group" aria-labelledby={`rail-${f.id}`}>
            <h3 id={`rail-${f.id}`} className={heading}>
              {f.label}
            </h3>
            {looks.map((l) => {
              const on = l.id === p.current;
              const needs = p.needs.has(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={on}
                  data-look={l.id}
                  onClick={() => p.onPick(l)}
                  className={cn(
                    'flex min-h-9 w-full items-center gap-2.5 border-l-2 px-4 py-1 text-left text-[13px]',
                    on ? 'border-(--hi) bg-accent' : 'border-transparent hover:bg-accent',
                  )}
                >
                  <Thumb
                    src={lookImage(p.assets, l.id)}
                    alt=""
                    name=""
                    size={26}
                    className="size-[26px] shrink-0 rounded-[2px]"
                  />
                  <span className="flex-1">{l.label}</span>
                  {needs && (
                    <span
                      className="font-mono text-[11px] text-muted-foreground"
                      title="Downloads a model first"
                    >
                      ↓<span className="sr-only">, downloads a model first</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
