// First run (docs/spec/ui.md §2.3): the loading screen of a photo that takes more than about a second. A square that
// shows each field as soon as it exists (the photo, then depth, mask, eq and normals once the base fields are up,
// then any field group the look needs, then the look), crossfading; under it the bare step list.
import { useEffect, useRef, useState } from 'react';
import type { Engine } from '@/core/engine';
import type { FieldView } from '@/core/renderer';
import type { CropBox } from '@/core/signals';
import { CanvasSlot } from '@/ui/components/CanvasSlot';
import { StepList } from '@/ui/components/StepList';
import { Button } from '@/ui/components/ui/button';
import { errorMessage } from '@/ui/lib/errors';
import type { Status } from '@/ui/session';
import type { Step } from '@/ui/steps';

/** How long each field stays before the next (none with reduced motion: the screen then jumps to the look). */
const DWELL_MS = 300;
const BASE_VIEWS: FieldView[] = ['depth', 'mask', 'eq', 'normals'];
/** The view of each field group that has one (engine.md §4.4). */
const GROUP_VIEW: Record<string, FieldView> = { edges: 'edges', dino: 'dino', fourier: 'spectrum' };

type Shown = 'photo' | FieldView | 'output';

/** The fields that exist now, in order, from the step list (so the screen follows what the engine reported). */
function available(steps: Step[], ready: boolean): Shown[] {
  const done = (id: string) => steps.some((s) => s.id === id && s.state === 'done');
  const out: Shown[] = ['photo'];
  if (done('upload fields') || ready) out.push(...BASE_VIEWS);
  for (const s of steps) {
    const g = s.id.startsWith('derive ') ? GROUP_VIEW[s.id.slice(7)] : undefined;
    if (g && s.state === 'done') out.push(g);
  }
  if (ready) out.push('output');
  return out;
}

interface Props {
  canvas: HTMLCanvasElement;
  engine: Engine;
  status: Status;
  /** The photo and its crop, drawn first (the engine has no field yet). */
  photo?: { bitmap: ImageBitmap; crop: CropBox };
  wasm: boolean;
  /** Draws the look into the canvas (the App's draw). */
  drawLook: () => void;
  onDone: () => void;
  onCancel: () => void;
  onRetry: () => void;
}

export function FirstRun({
  canvas,
  engine,
  status,
  photo,
  wasm,
  drawLook,
  onDone,
  onCancel,
  onRetry,
}: Props) {
  const snap = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Shown>('photo');
  const shownRef = useRef<Shown>('photo');
  const steps = status.kind === 'busy' || status.kind === 'error' ? status.steps : [];
  // The list stays on screen once the job is done (a ready status carries no steps).
  const [kept, setKept] = useState<Step[]>(steps);
  if (steps.length && steps !== kept) setKept(steps);
  const ready = status.kind === 'ready';
  const queue = available(kept, ready);
  const next = queue[queue.indexOf(shown) + 1];
  // The App passes new callbacks on each render: read them from a ref so a render does not restart the dwell.
  const callbacks = useRef({ drawLook, onDone });
  useEffect(() => {
    callbacks.current = { drawLook, onDone };
  });

  // The photo, from the crop the user chose.
  useEffect(() => {
    const c = snap.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !photo) return;
    const { bitmap, crop } = photo;
    try {
      ctx.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, c.width, c.height);
    } catch {
      // a closed bitmap (a newer photo): the square stays empty until the first field
    }
  }, [photo]);

  // Step to the next field that exists, holding each one a moment; the look last, then the editor.
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delay = reduce ? 0 : DWELL_MS;
    if (!next) {
      if (shown !== 'output') return;
      const t = setTimeout(() => callbacks.current.onDone(), delay);
      return () => clearTimeout(t);
    }
    const t = setTimeout(
      () => {
        const c = snap.current;
        const ctx = c?.getContext('2d');
        const draw = (v: Shown) =>
          v === 'output' ? callbacks.current.drawLook() : v !== 'photo' && engine.renderField(v);
        if (c && ctx && shownRef.current !== 'photo') {
          // The canvas keeps no frame (preserveDrawingBuffer is off): redraw the current one, copy it, then fade it.
          draw(shownRef.current);
          ctx.drawImage(canvas, 0, 0, c.width, c.height);
        }
        if (c) {
          c.classList.remove('fade');
          c.style.opacity = '1';
        }
        draw(next);
        shownRef.current = next;
        setShown(next);
        requestAnimationFrame(() => {
          if (!c) return;
          c.classList.add('fade');
          c.style.opacity = '0';
        });
      },
      shown === 'photo' ? 0 : delay,
    );
    return () => clearTimeout(t);
  }, [next, shown, canvas, engine]);

  const failed = status.kind === 'error';
  return (
    <main className="mx-auto flex w-full max-w-[560px] flex-col gap-3 px-4 py-4">
      <header className="flex min-h-8 items-center">
        <h1 className="text-[15px] font-semibold">Depth Atlas</h1>
      </header>
      <div className="relative aspect-square w-full overflow-hidden bg-(--panel)">
        <CanvasSlot canvas={canvas} />
        <canvas ref={snap} width={512} height={512} aria-hidden className="absolute inset-0 size-full" />
        <span
          className="absolute top-2 left-2 rounded-[2px] bg-background/85 px-1.5 py-0.5 font-mono text-[11px]"
          data-testid="showing"
        >
          {shown === 'photo' ? 'image' : shown}
        </span>
      </div>
      <StepList
        steps={kept}
        failure={
          failed && (
            <div role="alert" className="flex flex-col items-start gap-2 text-[13px] text-foreground">
              <p>{errorMessage(status.error)}</p>
              <Button size="sm" onClick={onRetry}>
                Retry
              </Button>
            </div>
          )
        }
      />
      {failed && !kept.some((s) => s.state === 'failed') && (
        <div role="alert" className="flex flex-col items-start gap-2 text-[13px]">
          <p>{errorMessage(status.error)}</p>
          <Button size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
      {wasm && <p className="font-mono text-xs text-muted-foreground">WASM backend: about 10 times slower</p>}
      <div>
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </main>
  );
}
