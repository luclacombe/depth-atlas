// The engine draws into one canvas for the whole session (its WebGL context lives with it). Screens place that same
// element wherever they show the picture: the first-run square, the editor's preview, the compose result. Moving a
// canvas in the DOM keeps its context; React only owns the empty host <div>. The canvas is created with the classes
// `block size-full`, so it fills the host.
import { useLayoutEffect, useRef } from 'react';
import { cn } from '@/ui/lib/utils';

export function CanvasSlot({ canvas, className }: { canvas: HTMLCanvasElement; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const h = host.current!;
    h.appendChild(canvas);
    return () => {
      if (canvas.parentNode === h) h.removeChild(canvas);
    };
  }, [canvas]);
  return <div ref={host} className={cn('size-full', className)} />;
}
