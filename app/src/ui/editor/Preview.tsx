// The preview (docs/spec/ui.md §2.4): field tabs over it (under it on phones), the engine's canvas, one mono caption.
// Hold to compare shows the crop (kept from v0). A look that is not ready shows its preparation, the download
// question or the error inline, over the last picture.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { FieldView } from '@/core/renderer';
import { REF_SIZE } from '@/core/signals';
import { CanvasSlot } from '@/ui/components/CanvasSlot';
import { StepList } from '@/ui/components/StepList';
import { Button } from '@/ui/components/ui/button';
import { errorMessage } from '@/ui/lib/errors';
import { cn } from '@/ui/lib/utils';
import type { Download, Status } from '@/ui/session';
import type { Shown } from '@/ui/state';

/** One line per optional download (UX decision 3), with the licence from the catalogue. */
export interface Ask {
  downloads: (Download & { licence: string })[];
  /** The object mask's model is among them: it needs a desktop (engine.md §3.3). */
  object: boolean;
}

interface Props {
  canvas: HTMLCanvasElement;
  /** For the canvas's accessible name: look, preset and field (ui.md §5). */
  label: string;
  field: Shown;
  views: FieldView[];
  onField: (f: Shown) => void;
  caption: string;
  original?: Uint8ClampedArray;
  status: Status;
  ask?: Ask;
  onAnswer: (yes: boolean) => void;
  onRetry: () => void;
  /** Drawn at least once for the current look (export has pixels). */
  drawn: boolean;
  /** One line over the preview: no subject found, a fallback. */
  notice?: ReactNode;
  /** Phone: the tabs go under the picture. */
  className?: string;
}

const fmtMB = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

export function FieldTabs({ field, views, onField }: Pick<Props, 'field' | 'views' | 'onField'>) {
  const tabs: Shown[] = ['output', 'image', ...views];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const key = (e: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const j = (i + step + tabs.length) % tabs.length;
    refs.current[j]?.focus();
    onField(tabs[j]);
  };
  return (
    <div role="tablist" aria-label="Field shown" className="strip flex gap-0.5 overflow-x-auto border-b">
      {tabs.map((t, i) => {
        const on = t === field;
        return (
          <button
            key={t}
            ref={(el) => void (refs.current[i] = el)}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls="preview"
            tabIndex={on ? 0 : -1}
            onClick={() => onField(t)}
            onKeyDown={(e) => key(e, i)}
            className={cn(
              'h-9 shrink-0 border-b-2 px-2.5 font-mono text-xs lg:h-8',
              on
                ? 'border-(--hi) text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t}
          </button>
        );
      })}
    </div>
  );
}

export function Preview(p: Props) {
  const [comparing, setComparing] = useState(false);
  const crop = useRef<HTMLCanvasElement>(null);

  // The crop, drawn once per photo, for the image tab and hold to compare.
  useEffect(() => {
    const c = crop.current;
    if (!c || !p.original) return;
    c.width = c.height = REF_SIZE;
    c.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(p.original), REF_SIZE, REF_SIZE),
      0,
      0,
    );
  }, [p.original]);

  const hold = (e: KeyboardEvent, down: boolean) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (down && e.repeat) return;
    setComparing(down && !!p.original);
  };
  const showCrop = comparing || p.field === 'image';
  const busy = p.status.kind === 'busy' && !p.status.photo ? p.status : undefined;
  const failed = p.status.kind === 'error' ? p.status : undefined;

  return (
    <div className={cn('flex w-full flex-col gap-2', p.className)}>
      <div className="order-2 lg:order-1">
        <FieldTabs field={p.field} views={p.views} onField={p.onField} />
      </div>
      {/* The phone editor shrinks this square as the page scrolls (lib/shrink.ts): the box takes --pv-s, and the
          picture inside keeps its full size (no canvas resize, no redraw) and is scaled down to fit. Without the
          variables (desktop) both are simply the full square. */}
      <div
        className="relative order-1 mx-auto aspect-square w-full lg:order-2"
        style={{ width: 'var(--pv-s, 100%)', height: 'var(--pv-s, auto)' }}
      >
        <div className="absolute inset-0 overflow-hidden">
          <div
            className="relative origin-top-left"
            style={{
              width: 'var(--pv-full, 100%)',
              height: 'var(--pv-full, 100%)',
              transform: 'scale(var(--pv-k, 1))',
            }}
          >
            <div
              id="preview"
              role="img"
              aria-label={`Preview: ${p.label}`}
              data-testid="preview"
              data-rendered={p.drawn ? 'true' : undefined}
              className="size-full bg-(--panel)"
            >
              <CanvasSlot canvas={p.canvas} />
            </div>
            <canvas
              ref={crop}
              aria-hidden
              className={cn('pointer-events-none absolute inset-0 size-full', !showCrop && 'invisible')}
            />
          </div>
        </div>
        {comparing && (
          <span className="pointer-events-none absolute top-2 left-2 rounded-[2px] bg-background/85 px-1.5 py-0.5 font-mono text-[11px]">
            image
          </span>
        )}
        {p.notice && !comparing && (
          <div
            className="absolute inset-x-0 top-0 flex flex-wrap items-center gap-2 bg-background/90 px-3 py-2 text-[13px]"
            role="status"
          >
            {p.notice}
          </div>
        )}
        {(busy || failed || p.ask) && !comparing && (
          <div
            className="absolute inset-0 flex items-center justify-center bg-background/80 p-4"
            data-testid="preview-overlay"
          >
            <div
              className="flex max-h-full w-full max-w-[340px] flex-col gap-3 overflow-y-auto rounded-[4px] border bg-(--panel) p-4"
              {...(p.ask && { role: 'alertdialog', 'aria-label': 'Download a model' })}
            >
              {p.ask ? (
                <>
                  {p.ask.downloads.map((d) => (
                    <p key={d.model} className="text-[13px]">
                      Download {d.label} ({fmtMB(d.bytes)}, {d.licence})?
                    </p>
                  ))}
                  {p.ask.object && (
                    <p className="text-[13px] text-(--text-2)">
                      Desktop only: uses about 4 GB of memory for a few seconds.
                    </p>
                  )}
                  <div className="flex gap-2">
                    {/* the question appears after a click elsewhere: focus moves to it, so a keyboard user hears it */}
                    <Button size="sm" autoFocus onClick={() => p.onAnswer(true)}>
                      Download
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => p.onAnswer(false)}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <StepList
                  steps={(busy ?? failed)!.steps}
                  failure={
                    failed && (
                      <div
                        role="alert"
                        className="flex flex-col items-start gap-2 text-[13px] text-foreground"
                      >
                        <p>{errorMessage(failed.error)}</p>
                        <Button size="sm" onClick={p.onRetry}>
                          Retry
                        </Button>
                      </div>
                    )
                  }
                />
              )}
              {failed && !failed.steps.some((s) => s.state === 'failed') && (
                <div role="alert" className="flex flex-col items-start gap-2 text-[13px]">
                  <p>{errorMessage(failed.error)}</p>
                  <Button size="sm" onClick={p.onRetry}>
                    Retry
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
        {p.original && (
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={comparing}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setComparing(true);
            }}
            onPointerUp={() => setComparing(false)}
            onPointerCancel={() => setComparing(false)}
            onLostPointerCapture={() => setComparing(false)}
            onKeyDown={(e) => hold(e, true)}
            onKeyUp={(e) => hold(e, false)}
            onBlur={() => setComparing(false)}
            onContextMenu={(e) => e.preventDefault()}
            // a screen reader's activation is a click with no pointer or key events: toggle instead
            onClick={(e) => e.detail === 0 && setComparing((c) => !c && !!p.original)}
            title="Press and hold to see the photo"
            className="absolute right-2 bottom-2 h-7 touch-none text-xs select-none"
          >
            Hold to compare
          </Button>
        )}
      </div>
      <p className="order-3 font-mono text-xs text-(--text-2)" data-testid="caption">
        {p.caption}
      </p>
    </div>
  );
}
