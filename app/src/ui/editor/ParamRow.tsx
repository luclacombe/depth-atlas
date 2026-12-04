// One param row per Param kind (docs/spec/ui.md §2.4, UX decision 6): the symbol (if any) and the label, then the
// control. Numbers: a number field with its unit and a slider under them. Colours: a swatch and a hex field.
// Selects: palette swatches, a segmented control (up to 4 options) or a list. Booleans: a switch. The hint is a
// tooltip and the control's description, never visible text.
import { useId, useState, type ReactNode } from 'react';
import type { Param, ParamValue } from '@/core/effects';
import { PALETTES } from '@/effects/palettes';
import { CUSTOM, RAMP_STOPS } from '@/effects/params-kit';
import { MathText } from '@/ui/components/Formula';
import { Segmented } from '@/ui/components/Segmented';
import { Input } from '@/ui/components/ui/input';
import { NativeSelect } from '@/ui/components/ui/native-select';
import { Slider } from '@/ui/components/ui/slider';
import { Switch } from '@/ui/components/ui/switch';
import { formatNumber, parseHex, readout, spokenSymbol } from '@/ui/look';
import { cn } from '@/ui/lib/utils';

interface Props {
  param: Param;
  value: ParamValue;
  onChange: (id: string, value: ParamValue) => void;
  /** Every param of the layer: a palette row draws its custom swatch from the custom colours. */
  values?: Record<string, ParamValue>;
}

type Of<K extends Param['kind']> = Extract<Param, { kind: K }>;

/** At most this many options show as a segmented control; more become a list. */
const SEGMENTED_MAX = 4;

/** CSS gradient of a palette, for its swatch; the custom one from its three colours. */
function paletteGradient(id: string, values?: Record<string, ParamValue>): string {
  const stops =
    id === CUSTOM
      ? RAMP_STOPS.map((k, i): [number, string] => [i / 2, String(values?.[k] ?? '#808080')])
      : PALETTES[id]?.stops;
  if (!stops) return 'transparent';
  return `linear-gradient(to right, ${stops.map(([at, hex]) => `${hex} ${Math.round(at * 100)}%`).join(', ')})`;
}

/** Label line: symbol and label, an element for the control's description (hint, spoken symbol). */
function Head({
  param,
  labelId,
  descId,
  children,
}: {
  param: Param;
  labelId: string;
  descId: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center gap-2">
      <span className="flex min-w-0 flex-1 items-baseline gap-2" title={param.hint}>
        {/* the name is the label; the symbol is read from the description, in words */}
        {param.symbol && (
          <span aria-hidden>
            <MathText text={param.symbol} className="min-w-[22px] text-[15px]" />
          </span>
        )}
        <span id={labelId} className="truncate">
          {param.label}
        </span>
      </span>
      <span id={descId} className="sr-only">
        {[param.symbol && `Symbol ${spokenSymbol(param.symbol)}.`, param.hint].filter(Boolean).join(' ')}
      </span>
      {children}
    </div>
  );
}

function NumberRow({ param, value, onChange }: Props & { param: Of<'number'> }) {
  const labelId = useId();
  const descId = useId();
  const v = typeof value === 'number' ? value : param.default;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft)))
      onChange(param.id, Number(draft));
    setDraft(null);
  };
  return (
    <div className="flex flex-col" data-param={param.id}>
      <Head param={param} labelId={labelId} descId={descId}>
        <label className="flex h-7 w-[84px] shrink-0 items-center rounded-[3px] border px-1.5 focus-within:border-(--hi)">
          <span className="sr-only">{param.label}, value</span>
          <input
            className="mono w-full min-w-0 bg-transparent text-right text-xs outline-none"
            inputMode="decimal"
            value={draft ?? formatNumber(param, v)}
            onFocus={(e) => {
              setDraft(formatNumber(param, v));
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setDraft(null);
            }}
            aria-describedby={descId}
            spellCheck={false}
            autoComplete="off"
          />
          {param.unit && (
            <span className="mono pl-0.5 text-xs text-muted-foreground">{param.unit.short.trim()}</span>
          )}
        </label>
      </Head>
      <Slider
        min={param.min}
        max={param.max}
        step={param.step}
        value={[v]}
        onValueChange={([x]) => onChange(param.id, x)}
        className="h-6"
        thumbProps={{
          'aria-labelledby': labelId,
          'aria-describedby': descId,
          'aria-valuetext': readout(param, v, true),
        }}
      />
    </div>
  );
}

function ColorRow({ param, value, onChange }: Props & { param: Of<'color'> }) {
  const labelId = useId();
  const descId = useId();
  const v = typeof value === 'string' ? value : param.default;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const hex = draft === null ? undefined : parseHex(draft);
    if (hex) onChange(param.id, hex);
    setDraft(null);
  };
  return (
    <div data-param={param.id}>
      <Head param={param} labelId={labelId} descId={descId}>
        <input
          type="color"
          value={v}
          onChange={(e) => onChange(param.id, e.target.value)}
          aria-label={`${param.label}: colour picker`}
          className="size-7 shrink-0 cursor-pointer appearance-none rounded-[3px] border bg-transparent p-0.5 [&::-moz-color-swatch]:rounded-[2px] [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-[2px] [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
        />
        <Input
          aria-labelledby={labelId}
          aria-describedby={descId}
          value={draft ?? v}
          onFocus={() => setDraft(v)}
          onChange={(e) => {
            setDraft(e.target.value);
            const hex = parseHex(e.target.value);
            if (hex && e.target.value.replace('#', '').length === 6) onChange(param.id, hex);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          aria-invalid={(draft !== null && parseHex(draft) === undefined) || undefined}
          placeholder="#rrggbb"
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          className="mono h-7 w-[84px] shrink-0 px-1.5 text-xs"
        />
      </Head>
    </div>
  );
}

function SelectRow({ param, value, onChange, values }: Props & { param: Of<'select'> }) {
  const labelId = useId();
  const descId = useId();
  const v = typeof value === 'string' ? value : param.default;
  let control: ReactNode;
  if (param.palette)
    control = (
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={descId}
        className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1.5"
      >
        {param.options.map((o) => {
          const on = o.value === v;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={PALETTES[o.value]?.label ?? o.label}
              title={PALETTES[o.value]?.label ?? o.label}
              onClick={() => onChange(param.id, o.value)}
              className={cn(
                'h-6 rounded-[2px] outline-offset-2',
                on ? 'outline outline-1 outline-(--hi)' : 'outline-none',
              )}
              style={{ background: paletteGradient(o.value, values) }}
            >
              {o.value === CUSTOM && (
                <span aria-hidden className="rounded-[2px] bg-background/80 px-1 text-[10px] leading-4">
                  Custom
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  else if (param.options.length <= SEGMENTED_MAX)
    control = (
      <Segmented
        label={param.label}
        value={v}
        options={param.options}
        onChange={(x) => onChange(param.id, x)}
      />
    );
  else
    control = (
      <NativeSelect
        aria-labelledby={labelId}
        aria-describedby={descId}
        value={v}
        onChange={(e) => onChange(param.id, e.target.value)}
        className="h-8"
      >
        {param.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    );
  return (
    <div className="flex flex-col gap-1.5" data-param={param.id}>
      <Head param={param} labelId={labelId} descId={descId} />
      {control}
    </div>
  );
}

function BooleanRow({ param, value, onChange }: Props & { param: Of<'boolean'> }) {
  const labelId = useId();
  const descId = useId();
  return (
    <div data-param={param.id}>
      <Head param={param} labelId={labelId} descId={descId}>
        <Switch
          aria-labelledby={labelId}
          aria-describedby={descId}
          checked={value === true}
          onCheckedChange={(c) => onChange(param.id, c)}
        />
      </Head>
    </div>
  );
}

export function ParamRow(props: Props) {
  const { param } = props;
  switch (param.kind) {
    case 'number':
      return <NumberRow {...props} param={param} />;
    case 'color':
      return <ColorRow {...props} param={param} />;
    case 'select':
      return <SelectRow {...props} param={param} />;
    case 'boolean':
      return <BooleanRow {...props} param={param} />;
  }
}
