// Controls generated from an effect's Param[] (docs/spec/ui.md §2): params hidden by `when` are never shown; the
// most important come first, the rest sit under "Advanced".
import { ChevronRight, Check, Pencil } from 'lucide-react';
import type { EffectInfo, ParamValue } from '@/core/effects';
import type { Params } from '@/core/renderer';
import { Button } from '@/ui/components/ui/button';
import { CUSTOM, groupParams } from '@/ui/look';
import { ParamControl } from './ParamControl';

interface ControlsProps {
  info: EffectInfo;
  params: Params;
  onChange: (id: string, value: ParamValue) => void;
  onCommit?: () => void;
  advancedOpen: boolean;
  onAdvancedOpen: (open: boolean) => void;
}

export function Controls({ info, params, onChange, onCommit, advancedOpen, onAdvancedOpen }: ControlsProps) {
  const { main, advanced } = groupParams(info, params);
  const control = (p: (typeof main)[number]) => (
    <ParamControl
      key={p.id}
      effect={info.id}
      param={p}
      value={params[p.id]}
      onChange={onChange}
      onCommit={onCommit}
    />
  );
  return (
    <div className="flex flex-col gap-5">
      {main.map(control)}
      {advanced.length > 0 && (
        <details
          open={advancedOpen}
          onToggle={(e) => onAdvancedOpen(e.currentTarget.open)}
          className="group rounded-lg border"
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium outline-none select-none hover:bg-secondary focus-visible:ring-[3px] focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden
              className="size-4 text-muted-foreground transition-transform group-open:rotate-90"
            />
            Advanced
            <span className="text-muted-foreground tabular-nums">({advanced.length})</span>
          </summary>
          <div className="flex flex-col gap-5 border-t px-3 pt-3 pb-4">{advanced.map(control)}</div>
        </details>
      )}
    </div>
  );
}

interface PresetChipsProps {
  info: EffectInfo;
  presetId: string;
  basePreset: string;
  onPreset: (id: string) => void;
}

/** Preset chips: the active one is highlighted with a check mark and aria-pressed; "Custom" once edited. */
export function PresetChips({ info, presetId, basePreset, onPreset }: PresetChipsProps) {
  const custom = presetId === CUSTOM;
  const base = info.presets.find((p) => p.id === basePreset)?.label;
  return (
    <div role="group" aria-label={`${info.label} presets`} className="flex flex-wrap gap-2">
      {info.presets.map((p) => {
        const active = p.id === presetId;
        return (
          <Button
            key={p.id}
            size="sm"
            variant="outline"
            aria-pressed={active}
            onClick={() => onPreset(p.id)}
            className="rounded-full aria-pressed:border-gh-blue aria-pressed:bg-gh-blue/15 aria-pressed:text-foreground"
          >
            {active && <Check aria-hidden />}
            {p.label}
          </Button>
        );
      })}
      {custom && (
        <span
          data-testid="custom-chip"
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-gh-blue px-3 text-sm font-medium"
        >
          <Pencil aria-hidden className="size-3.5" />
          Custom
          {base && <span className="font-normal text-muted-foreground"> from {base}</span>}
        </span>
      )}
    </div>
  );
}
