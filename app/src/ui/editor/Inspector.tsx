// The inspector (docs/spec/ui.md §2.4): look label, preset and the "edited" mark; the formula behind a toggle;
// every preset; the first MAIN_MAX visible params of `main`, open; the look's colours (palette, inks, background),
// open; "All parameters", folded, in `params` order; Randomise with its seed, and Reset. Everything comes from the
// look's data.
import { useId, useState, type Dispatch } from 'react';
import { Sigma } from 'lucide-react';
import type { LookInfo } from '@/core/effects';
import type { SubjectMode } from '@/core/engine';
import { Formula } from '@/ui/components/Formula';
import { Button } from '@/ui/components/ui/button';
import { PALETTES, sampleStops } from '@/effects/palettes';
import { CUSTOM, RAMP_STOPS } from '@/effects/params-kit';
import { groupParams, isEdited, newSeed, presetParams, randomise, withParam } from '@/ui/look';
import { cn } from '@/ui/lib/utils';
import type { Action, Layer } from '@/ui/state';
import { ParamRow } from './ParamRow';

interface Props {
  info: LookInfo;
  layer: Layer;
  subject: SubjectMode;
  seed?: number;
  dispatch: Dispatch<Action>;
  /** "A · " or "B · " in a compose. */
  prefix?: string;
  /** Phone: the label is in the header, so it is not repeated here. */
  hideTitle?: boolean;
}

export function Inspector({ info, layer, subject, seed, dispatch, prefix, hideTitle }: Props) {
  const [allOpen, setAllOpen] = useState(false);
  const allId = useId();
  const { main, colours, rest } = groupParams(info, layer.params, subject);
  const [formula, showFormula] = useFormula();
  const formulaId = useId();
  const edited = isEdited(info, layer.preset, layer.params);
  const preset = info.presets.find((p) => p.id === layer.preset);
  const change = (id: string, value: unknown) => {
    const next = withParam(info, layer.params, id, value);
    if (!next) return;
    // Custom starts from the palette on screen (its colours at 0, 0.5 and 1: close, exact for 3-stop palettes),
    // unless its colours were already changed
    const from = PALETTES[String(layer.params.palette)];
    const untouched = RAMP_STOPS.every((k) => {
      const p = info.params.find((q) => q.id === k);
      return p?.kind === 'color' && layer.params[k] === p.default;
    });
    if (id === 'palette' && value === CUSTOM && from && untouched) {
      const seeded = Object.fromEntries(RAMP_STOPS.map((k, i) => [k, sampleStops(from.stops, i / 2)]));
      dispatch({ type: 'setParams', params: { ...next, ...seeded }, seed });
    } else dispatch({ type: 'setParam', id, value: next[id] });
  };
  const draw = (s: number) =>
    dispatch({ type: 'setParams', params: randomise(info, layer.preset, s, layer.params), seed: s });
  const [seedDraft, setSeedDraft] = useState<string | null>(null);

  return (
    <section aria-label="Inspector" className="flex flex-col gap-4" data-testid="inspector">
      <div className="flex items-start gap-2">
        <div
          className={cn('flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2', hideTitle && 'max-lg:hidden')}
        >
          <h2 className="text-lg font-medium">
            {prefix}
            {info.label}
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">{preset?.label}</span>
          {edited && (
            <span className="text-[11px] text-(--hi)" data-testid="edited">
              edited
            </span>
          )}
        </div>
        {info.formula && (
          <button
            type="button"
            aria-expanded={formula}
            aria-controls={formulaId}
            onClick={() => showFormula(!formula)}
            title={formula ? 'Hide the formula' : 'Show the formula'}
            className="ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-[3px] px-1.5 text-xs text-(--text-2) hover:bg-accent hover:text-foreground"
          >
            <Sigma aria-hidden className="size-3.5" />
            Formula
          </button>
        )}
      </div>
      {formula && <Formula id={formulaId} lines={info.formula} />}

      <div
        role="group"
        aria-label={`${info.label} presets`}
        className="strip -mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
      >
        {info.presets.map((p) => {
          const on = p.id === layer.preset;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              onClick={() => dispatch({ type: 'pickPreset', info, preset: p.id })}
              className={cn(
                'h-8 shrink-0 rounded-[3px] border px-2.5 text-xs',
                on ? 'border-(--hi)' : 'border-border text-(--text-2) hover:bg-accent hover:text-foreground',
              )}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3" data-testid="main-params">
        {main.map((p) => (
          <ParamRow key={p.id} param={p} value={layer.params[p.id]} onChange={change} />
        ))}
      </div>

      {colours.length > 0 && (
        <div className="flex flex-col gap-3 border-t pt-2.5" data-testid="colours">
          <h3 className="text-[13px] font-medium">Colours</h3>
          {colours.map((p) => (
            <ParamRow
              key={p.id}
              param={p}
              value={layer.params[p.id]}
              values={layer.params}
              onChange={change}
            />
          ))}
        </div>
      )}

      {rest.length > 0 && (
        <div className="flex flex-col gap-3 border-t pt-2.5">
          <button
            type="button"
            aria-expanded={allOpen}
            aria-controls={allId}
            onClick={() => setAllOpen((o) => !o)}
            className="flex min-h-8 items-center justify-between text-[13px] font-medium"
          >
            All parameters
            <span aria-hidden className="font-mono text-[11px] text-muted-foreground">
              {allOpen ? '−' : '+'}
            </span>
          </button>
          {allOpen && (
            <div id={allId} className="flex flex-col gap-3">
              {rest.map((p) => (
                <ParamRow key={p.id} param={p} value={layer.params[p.id]} onChange={change} />
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 border-t pt-2.5">
        <Button variant="outline" size="sm" onClick={() => draw(newSeed())}>
          Randomise
        </Button>
        <label className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
          seed
          <input
            aria-label="Seed (Enter draws it again)"
            inputMode="numeric"
            className="mono w-12 bg-transparent text-[11px] text-(--text-2) outline-none focus-visible:text-foreground"
            value={seedDraft ?? (seed === undefined ? '' : String(seed))}
            placeholder="····"
            onChange={(e) => setSeedDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
            onBlur={() => setSeedDraft(null)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !seedDraft) return;
              draw(Number(seedDraft));
              setSeedDraft(null);
            }}
          />
        </label>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={!edited}
          onClick={() => dispatch({ type: 'setParams', params: presetParams(info, layer.preset) })}
        >
          Reset
        </Button>
      </div>
    </section>
  );
}

const FORMULA_KEY = 'depth-atlas:formula';

/** The formula is folded by default (owner, 2026-12-04); opening it is remembered on this device. */
function useFormula(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(FORMULA_KEY) === 'open';
    } catch {
      return false;
    }
  });
  const set = (o: boolean) => {
    setOpen(o);
    try {
      if (o) localStorage.setItem(FORMULA_KEY, 'open');
      else localStorage.removeItem(FORMULA_KEY);
    } catch {
      // storage off: the choice lasts this page only
    }
  };
  return [open, set];
}
