// One control per Param kind (docs/spec/ui.md §2): number -> slider with readout, color -> swatch (native colour
// input) + hex field, select -> segmented control (<= 4 options) or a select, boolean -> switch.
import { useId, useState } from 'react';
import type { Param, ParamValue } from '@/core/effects';
import type { EffectId } from '@/core/renderer';
import { Input } from '@/ui/components/ui/input';
import { Label } from '@/ui/components/ui/label';
import { NativeSelect } from '@/ui/components/ui/native-select';
import { Slider } from '@/ui/components/ui/slider';
import { Switch } from '@/ui/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/ui/toggle-group';
import { parseHex, readout } from '@/ui/look';

export interface ControlProps<P extends Param = Param> {
  effect: EffectId;
  param: P;
  value: ParamValue;
  onChange: (id: string, value: ParamValue) => void;
  /** A slider was released or stepped by keyboard (the avatar rail refreshes at once). */
  onCommit?: () => void;
}

type Of<K extends Param['kind']> = Extract<Param, { kind: K }>;

/** At most this many options show as a segmented control; more become a select. */
export const SEGMENTED_MAX = 4;

function NumberControl({ effect, param, value, onChange, onCommit }: ControlProps<Of<'number'>>) {
  const labelId = useId();
  const v = typeof value === 'number' ? value : param.default;
  return (
    <div className="flex flex-col gap-2" data-param={param.id}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span id={labelId} className="font-medium">
          {param.label}
        </span>
        <span aria-hidden className="text-muted-foreground tabular-nums">
          {readout(effect, param, v)}
        </span>
      </div>
      <Slider
        min={param.min}
        max={param.max}
        step={param.step}
        value={[v]}
        onValueChange={([x]) => onChange(param.id, x)}
        onValueCommit={() => onCommit?.()}
        thumbProps={{ 'aria-labelledby': labelId, 'aria-valuetext': readout(effect, param, v, true) }}
      />
    </div>
  );
}

function ColorControl({ param, value, onChange }: ControlProps<Of<'color'>>) {
  const hexId = useId();
  const v = typeof value === 'string' ? value : param.default;
  // null while not editing: the field shows the current value; while typing it shows the draft
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parseHex(draft) === undefined;
  const commit = () => {
    const hex = draft === null ? undefined : parseHex(draft);
    if (hex) onChange(param.id, hex);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-2" data-param={param.id}>
      <Label htmlFor={hexId} className="min-w-0 flex-1">
        {param.label}
      </Label>
      <input
        type="color"
        value={v}
        onChange={(e) => onChange(param.id, e.target.value)}
        aria-label={`${param.label}: colour picker`}
        className="size-9 shrink-0 cursor-pointer appearance-none rounded-md border border-input bg-transparent p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring [&::-moz-color-swatch]:rounded-[4px] [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-[4px] [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
      />
      <Input
        id={hexId}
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
        aria-invalid={invalid || undefined}
        placeholder="#rrggbb"
        spellCheck={false}
        autoComplete="off"
        maxLength={7}
        className="w-[6.5rem] shrink-0 font-mono"
      />
    </div>
  );
}

function SelectControl({ param, value, onChange }: ControlProps<Of<'select'>>) {
  const id = useId();
  const v = typeof value === 'string' ? value : param.default;
  if (param.options.length <= SEGMENTED_MAX) {
    return (
      <div className="flex flex-col gap-2" data-param={param.id}>
        <span id={id} className="text-sm font-medium">
          {param.label}
        </span>
        <ToggleGroup
          type="single"
          value={v}
          // a segmented control always has a value: ignore the "deselect" Radix sends for the active item
          onValueChange={(x) => x && onChange(param.id, x)}
          aria-labelledby={id}
        >
          {param.options.map((o) => (
            <ToggleGroupItem key={o.value} value={o.value}>
              {o.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-param={param.id}>
      <Label htmlFor={id}>{param.label}</Label>
      <NativeSelect id={id} value={v} onChange={(e) => onChange(param.id, e.target.value)}>
        {param.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

function BooleanControl({ param, value, onChange }: ControlProps<Of<'boolean'>>) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3" data-param={param.id}>
      <Label htmlFor={id}>{param.label}</Label>
      <Switch id={id} checked={value === true} onCheckedChange={(c) => onChange(param.id, c)} />
    </div>
  );
}

export function ParamControl(props: ControlProps) {
  const { param } = props;
  switch (param.kind) {
    case 'number':
      return <NumberControl {...props} param={param} />;
    case 'color':
      return <ColorControl {...props} param={param} />;
    case 'select':
      return <SelectControl {...props} param={param} />;
    case 'boolean':
      return <BooleanControl {...props} param={param} />;
  }
}
