// A segmented control as a radiogroup (ui.md §5: subject mode, compose mode and where are radiogroups): one tab stop,
// arrow keys move the choice, the checked option has an outline as well as a tint.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/ui/lib/utils';

export interface Option<T extends string> {
  value: T;
  label: ReactNode;
  /** Tooltip (e.g. what a download costs). */
  title?: string;
}

interface Props<T extends string> {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  className?: string;
  mono?: boolean;
  /** A visible label's id (then `label` is not used as the name) and a description's id. */
  labelledBy?: string;
  describedBy?: string;
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  mono,
  labelledBy,
  describedBy,
}: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const j = (i + step + options.length) % options.length;
    refs.current[j]?.focus();
    onChange(options[j].value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={cn('flex flex-wrap gap-1', className)}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => void (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            title={o.title}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => move(e, i)}
            className={cn(
              'h-8 rounded-[3px] border px-2.5 text-xs whitespace-nowrap transition-colors',
              mono && 'font-mono',
              on
                ? 'border-(--hi) bg-accent text-foreground'
                : 'border-border text-(--text-2) hover:bg-accent hover:text-foreground',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
