// The avatar rail (docs/spec/ui.md §2): the render in circles at 296 (GitHub profile), 96 and 40 px on GitHub dark
// and light page backgrounds. Images come from renderer.toBitmap, at most ~5 times per second during slider drags
// and at once when a slider is released.
import { useEffect, useRef, useState } from 'react';
import type { Renderer } from '@/core/renderer';
import { REF_SIZE } from '@/core/signals';
import { cn } from '@/ui/lib/utils';
import { throttle, type RenderBus } from '@/ui/lib/schedule';

const RAIL_SIZES = [296, 96, 40] as const;
/** ~5 updates per second while a slider moves. */
const RAIL_INTERVAL_MS = 200;

const PAGES = [
  {
    id: 'dark',
    caption: 'GitHub dark',
    bg: '#0d1117',
    fg: 'text-[#9198a1]',
    ring: 'shadow-[0_0_0_1px_#3d444db3]',
  },
  {
    id: 'light',
    caption: 'GitHub light',
    bg: '#ffffff',
    fg: 'text-[#59636e]',
    ring: 'shadow-[0_0_0_1px_#1f232826]',
  },
] as const;

interface Props {
  getRenderer: () => Renderer | null;
  bus: RenderBus;
  /** False while the current look cannot be drawn: the circles show a placeholder instead of a stale look. */
  ok: boolean;
}

export function AvatarRail({ getRenderer, bus, ok }: Props) {
  // canvases[page][size index]
  const canvases = useRef<(HTMLCanvasElement | null)[][]>(PAGES.map(() => RAIL_SIZES.map(() => null)));
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    let seq = 0;
    let alive = true;
    // Whether the renderer's last render() drew the current look. Tracked from the bus, not from props: a
    // refresh runs right after the render event, before React has re-rendered this component.
    let drawable = false;
    let lastFlush = -Infinity;
    const refresh = async () => {
      const r = getRenderer();
      // after a failed render, toBitmap would still return the previous look
      if (!r || !drawable) return;
      const mine = ++seq;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      let bitmaps: ImageBitmap[] = [];
      try {
        // toBitmap reads the last render synchronously, so all three come from the same look
        bitmaps = await Promise.all(
          RAIL_SIZES.map((s) => r.toBitmap(Math.min(REF_SIZE, Math.round(s * dpr)))),
        );
        if (!alive || mine !== seq) return; // a newer refresh is on its way
        bitmaps.forEach((bmp, i) => {
          for (const row of canvases.current) {
            const c = row[i];
            if (!c) continue;
            c.width = bmp.width;
            c.height = bmp.height;
            c.getContext('2d')?.drawImage(bmp, 0, 0);
          }
        });
        setDrawn(true);
      } catch {
        // nothing rendered yet, or the context is lost: keep what is shown, the next render retries
      } finally {
        bitmaps.forEach((b) => b.close());
      }
    };
    const t = throttle(() => void refresh(), RAIL_INTERVAL_MS);
    const off = bus.on((e) => {
      // A release is reported before the last value is rendered: the commit refresh waits for that frame.
      if (e === 'rendered') {
        drawable = true;
        t.request();
      } else if (e === 'failed' || e === 'cleared') {
        drawable = false;
        seq++; // drop a refresh in flight
        t.cancel();
        setDrawn(false);
      } else if (e === 'commit')
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!alive) return;
            // Held arrow keys commit ~30 times a second: within the throttle window, just request.
            if (performance.now() - lastFlush < RAIL_INTERVAL_MS) t.request();
            else {
              lastFlush = performance.now();
              t.flush();
            }
          }),
        );
    });
    return () => {
      alive = false;
      off();
      t.cancel();
    };
  }, [getRenderer, bus]);

  const show = ok && drawn;
  const circle = (page: (typeof PAGES)[number], pi: number, si: number) => {
    const size = RAIL_SIZES[si];
    return (
      <span
        key={si}
        className={cn('block aspect-square max-w-full shrink-0 overflow-hidden rounded-full', page.ring)}
        style={{ width: size, background: show ? undefined : '#8080801f' }}
      >
        <canvas
          ref={(el) => {
            canvases.current[pi][si] = el;
          }}
          role="img"
          aria-label={`Avatar at ${size} px on a ${page.id} page`}
          data-size={size}
          width={1}
          height={1}
          className={cn('block size-full', !show && 'invisible')}
        />
      </span>
    );
  };
  return (
    <section aria-labelledby="rail-title" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="rail-title" className="text-sm font-semibold">
          As an avatar
        </h2>
        <p className="text-xs text-muted-foreground">GitHub sizes: 296, 96 and 40 px</p>
      </div>
      <div className="grid gap-3">
        {PAGES.map((page, pi) => (
          <figure
            key={page.id}
            data-testid={`rail-${page.id}`}
            className="@container/fig rounded-lg border p-3"
            style={{ background: page.bg }}
          >
            {/* 296 first, at true size whenever it fits (CSS-scaled down on narrow phones); 96 and 40 below it,
                or beside it when the panel is wide enough */}
            <div className="flex flex-col gap-3 @[540px]/fig:flex-row @[540px]/fig:items-end">
              {circle(page, pi, 0)}
              <div className="flex flex-1 items-end gap-3">
                {circle(page, pi, 1)}
                {circle(page, pi, 2)}
                <figcaption className={cn('ml-auto self-end text-right text-xs', page.fg)}>
                  {page.caption}
                  {!ok && <span className="block">No image for this look</span>}
                </figcaption>
              </div>
            </div>
          </figure>
        ))}
      </div>
    </section>
  );
}
