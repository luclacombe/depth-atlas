// The home page (docs/spec/ui.md §2.1): it shows what the tool does, what you can pick and how to start, with images
// rather than copy. The strip draws the pipeline for the selected look (photo → the field it reads → the look); the
// catalogue's tiles are buttons; the bar at the bottom holds the selection and "Open a photo" at every width. On a
// fresh visit a tour steps the selection through the catalogue until the first interaction. Everything here is
// static (tools/export_images.py renders it from fixture b), so browsing downloads no model.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, Pause } from 'lucide-react';
import type { Family, LookInfo } from '@/core/effects';
import { Button } from '@/ui/components/ui/button';
import { Thumb } from '@/ui/components/Thumb';
import { fieldImage, lookImage } from '@/ui/lib/assets';
import { cn } from '@/ui/lib/utils';

export const REPO = 'https://github.com/luclacombe/depth-atlas';
const CLI_DOCS = `${REPO}#using-it-from-an-agent`;
/** How long the tour holds each of its looks. */
export const TOUR_MS = 3500;

/** Labels of the catalogue models the strip names. */
export interface StripModels {
  depth: string;
  edges: string;
  features: string;
}

interface Props {
  looks: LookInfo[];
  families: Family[];
  selected: LookInfo;
  /** `tour`: the tour's step, not the user's pick. */
  onPick: (look: LookInfo, tour?: boolean) => void;
  onOpen: () => void;
  onModels: () => void;
  /** Set once a photo is open: a way back to it. */
  onEditor?: () => void;
  assets: string;
  models: StripModels;
  /** The tour runs while this is set (App decides: a fresh visit, motion allowed); it calls this to stop it. */
  onStopTour?: () => void;
  licencesUrl?: string;
  /** A message in place of the opening flow (no WebGL2, a failed engine), or an opening error. */
  notice?: ReactNode;
  /** One line about a recipe link that will be applied to the photo. */
  linkNote?: string;
  busy?: boolean;
}

/** The field the strip shows for a look: the extra field group it reads (LookInfo.fields), else depth. */
function fieldOf(look: LookInfo, m: StripModels): { id: string; by: string } {
  const g = look.fields;
  if (g.includes('dino')) return { id: 'features', by: m.features };
  if (g.includes('fourier')) return { id: 'spectrum', by: 'FFT of the luminance' };
  if (g.includes('edges')) return { id: 'edges', by: m.edges };
  if (g.includes('relief')) return { id: 'normals', by: 'Gradient of depth' };
  return { id: 'depth', by: m.depth };
}

export function Home(p: Props) {
  const field = fieldOf(p.selected, p.models);
  const family = p.families.find((f) => f.id === p.selected.family)?.label;
  useTour(p);
  // Keyboard focus never lands under the fixed bar (WCAG 2.4.11).
  useEffect(() => {
    const html = document.documentElement;
    html.style.scrollPaddingBottom = '6rem';
    return () => void (html.style.scrollPaddingBottom = '');
  }, []);
  const out = <ArrowUpRight aria-hidden className="mb-0.5 inline size-3.5" />;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 lg:px-10">
      <header className="flex items-center gap-x-5 border-b py-4 lg:py-5">
        <h1 className="mr-auto text-[17px] font-semibold tracking-[0.01em]">Depth Atlas</h1>
        <nav aria-label="Site" className="flex gap-4 text-[13px] whitespace-nowrap lg:gap-6">
          <button type="button" className="text-(--text-2) hover:text-foreground" onClick={p.onModels}>
            Models
          </button>
          <a className="text-(--text-2) hover:text-foreground" href={CLI_DOCS}>
            Command line{out}
          </a>
          <a className="text-(--text-2) hover:text-foreground" href={REPO}>
            GitHub{out}
          </a>
        </nav>
      </header>

      <main className="flex flex-col">
        <section aria-labelledby="lead" className="flex flex-col gap-2 pt-6 pb-5 lg:pt-7 lg:pb-6">
          <p
            id="lead"
            className="m-0 text-[22px] leading-tight font-medium tracking-[-0.01em] lg:text-[30px]"
          >
            Redraw a photo from what neural networks see in it.
          </p>
          <p className="m-0 max-w-[64ch] text-(--text-2)">
            Depth, subject mask and features are estimated in your browser, then a shader draws a look from
            them. The photo never leaves the device.
          </p>
        </section>

        {p.notice && <div className="pb-4">{p.notice}</div>}
        {p.linkNote && (
          <p className="pb-4 text-[13px] text-(--text-2)" role="status">
            {p.linkNote}
          </p>
        )}

        <figure
          aria-label={`How ${p.selected.label} is made: the photo, its ${field.id}, then the look`}
          className="m-0 grid grid-cols-[1fr_28px_1fr] items-center gap-x-2 gap-y-1 [grid-template-areas:'photo_a1_field'_'a2_a2_a2'_'look_look_look'] md:grid-cols-[minmax(0,36vh)_40px_minmax(0,36vh)_40px_minmax(0,42vh)] md:gap-x-3 md:[grid-template-areas:'photo_a1_field_a2_look']"
        >
          <Panel
            area="photo"
            src={fieldImage(p.assets, 'photo')}
            alt="The sample photo"
            name="photo"
            title="photo"
            sub="Sample photo (CC0)"
          />
          <Arrow area="a1" />
          <Panel
            area="field"
            src={fieldImage(p.assets, field.id)}
            alt={`Its ${field.id}: ${field.by}`}
            name={field.id}
            title={field.id}
            sub={field.by}
          />
          <Arrow area="a2" down />
          <div className="flex min-w-0 flex-col gap-2 [grid-area:look]">
            <div className="relative">
              <Fade
                src={lookImage(p.assets, p.selected.id, true)}
                alt={`${p.selected.label}, drawn on the sample photo`}
              />
              {p.onStopTour && (
                <button
                  type="button"
                  onClick={p.onStopTour}
                  className="absolute top-2 right-2 flex h-8 items-center gap-1.5 rounded-[3px] border border-border bg-background/85 px-2.5 text-xs text-(--text-2) hover:text-foreground"
                >
                  <Pause className="size-3.5" aria-hidden />
                  Stop the tour
                </button>
              )}
            </div>
            <div className="flex h-10 flex-col justify-start leading-tight">
              <span className="text-[15px] font-medium" data-testid="hero-label">
                {p.selected.label}
              </span>
              <span className="font-mono text-xs text-muted-foreground">shader · {family}</span>
            </div>
          </div>
        </figure>

        {/* The bar: fixed at the bottom, but right after the strip in reading and tab order. */}
        <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-(--panel)">
          <div className="mx-auto flex w-full max-w-[1280px] items-center gap-3 px-4 py-3 lg:px-10">
            <Thumb
              src={lookImage(p.assets, p.selected.id)}
              alt=""
              name={p.selected.label}
              size={44}
              loading="eager"
              className="size-11 shrink-0 rounded-[2px]"
            />
            <div className="mr-auto flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-medium" data-testid="bar-label">
                {p.selected.label}
              </span>
              <span className="truncate font-mono text-xs text-muted-foreground">{family}</span>
            </div>
            <span className="hidden text-xs text-muted-foreground lg:inline">or drop or paste an image</span>
            {p.onEditor && (
              <Button variant="outline" onClick={p.onEditor} className="h-11">
                Back<span className="sr-only sm:not-sr-only"> to the photo</span>
              </Button>
            )}
            <Button
              onClick={p.onOpen}
              disabled={p.busy}
              className="h-11 border-foreground bg-foreground px-5 text-background hover:bg-(--text-2)"
            >
              {p.busy ? 'Opening…' : 'Open a photo'}
            </Button>
          </div>
        </div>

        <section
          id="looks"
          aria-labelledby="looks-h"
          className="mt-6 flex flex-col gap-5 border-t pt-6 pb-10 lg:mt-6 lg:gap-6 lg:pt-6"
        >
          <h2 id="looks-h" className="flex items-baseline gap-2 text-lg font-medium">
            Pick a look{' '}
            <span className="font-mono text-xs font-normal text-muted-foreground">{p.looks.length}</span>
          </h2>
          {p.families.map((f) => {
            const looks = p.looks.filter((l) => l.family === f.id);
            if (!looks.length) return null;
            return (
              <div
                key={f.id}
                role="group"
                aria-labelledby={`fam-${f.id}`}
                className="flex flex-col gap-2 lg:flex-row lg:gap-6"
              >
                <h3 id={`fam-${f.id}`} className="font-medium lg:w-32 lg:shrink-0 lg:pt-1.5">
                  {f.label}
                </h3>
                <div className="grid flex-1 grid-cols-4 gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(112px,1fr))] lg:gap-2.5">
                  {looks.map((l) => {
                    const on = l.id === p.selected.id;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        aria-pressed={on}
                        data-look={l.id}
                        onClick={() => p.onPick(l)}
                        className={cn(
                          'flex min-w-0 flex-col gap-1.5 rounded-[4px] border bg-(--panel) p-1 text-left transition-colors hover:border-(--text-2) hover:bg-(--hover) lg:p-1.5',
                          on ? 'border-(--hi)' : 'border-border',
                        )}
                      >
                        <span className="relative block">
                          <Thumb
                            src={lookImage(p.assets, l.id)}
                            alt=""
                            name={l.label}
                            className="w-full rounded-[2px]"
                          />
                          {on && (
                            <Check
                              aria-hidden
                              className="absolute top-1 right-1 size-4 rounded-full bg-(--hi) p-0.5 text-background"
                            />
                          )}
                        </span>
                        <span className="px-0.5 pb-0.5 text-[11px] leading-tight lg:text-xs">{l.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      </main>

      <footer className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t py-4 pb-28 text-xs text-muted-foreground">
        <a className="hover:text-foreground" href={REPO}>
          Source code (MIT)
        </a>
        {p.licencesUrl && (
          <a className="hover:text-foreground" href={p.licencesUrl}>
            Licences and notices
          </a>
        )}
      </footer>
    </div>
  );
}

/** One square of the strip with its two-line caption (the same height for each, so the arrows line up). */
function Panel(p: { area: string; src: string; alt: string; name: string; title: string; sub: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2" style={{ gridArea: p.area }}>
      <Fade src={p.src} alt={p.alt} size={512} />
      <div className="flex h-10 flex-col leading-tight">
        <span className="font-mono text-[13px] text-(--text-2)">{p.title}</span>
        <span className="truncate text-[11px] text-muted-foreground sm:text-xs" title={p.sub}>
          {p.sub}
        </span>
      </div>
    </div>
  );
}

/** A step of the strip, centred on the squares (mb-12: the caption's height and gap); `down` points down on phones. */
function Arrow({ area, down }: { area: string; down?: boolean }) {
  const right = <path d="M0 6h37M32 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.2" />;
  return (
    <div
      aria-hidden
      style={{ gridArea: area }}
      className={cn('flex justify-center text-muted-foreground', down ? 'py-1 md:mb-12 md:py-0' : 'mb-12')}
    >
      {down && (
        <svg viewBox="0 0 12 28" className="h-7 w-3 md:hidden">
          <path d="M6 0v25M1 20l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )}
      <svg viewBox="0 0 40 12" className={cn('w-full', down && 'hidden md:block')}>
        {right}
      </svg>
    </div>
  );
}

/** A square image that crossfades to a new `src` once it has loaded (instant with reduced motion, index.css). */
function Fade({ src, alt, size = 768 }: { src: string; alt: string; size?: number }) {
  const [under, setUnder] = useState(src);
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-[2px] bg-(--panel)">
      <img
        src={under}
        alt={under === src ? alt : ''}
        width={size}
        height={size}
        fetchPriority={size === 768 ? 'high' : 'low'} // the look square is the LCP: the two small ones wait
        className="absolute inset-0 size-full object-cover"
      />
      {under !== src && <Layer key={src} src={src} alt={alt} size={size} onShown={() => setUnder(src)} />}
    </div>
  );
}

/** The new image, faded in over the old one once it has loaded; then it becomes the one underneath. */
function Layer(p: { src: string; alt: string; size: number; onShown: () => void }) {
  return (
    <img
      src={p.src}
      alt={p.alt}
      width={p.size}
      height={p.size}
      onLoad={(e) => {
        const instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const fade = e.currentTarget.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: instant ? 0 : 240,
          fill: 'forwards',
        });
        fade.finished.then(p.onShown, p.onShown); // cancelled (unmounted): onShown is harmless
      }}
      onError={p.onShown}
      className="absolute inset-0 size-full object-cover opacity-0"
    />
  );
}

/**
 * The tour's looks: one per family, from the family after the start's, each the first that reads a field other
 * than depth when one does (so the strip's middle square changes too), and back to the start look to finish.
 */
function tourStops(p: Props): LookInfo[] {
  const at = p.families.findIndex((f) => f.id === p.selected.family);
  const order = [...p.families.slice(at + 1), ...p.families.slice(0, Math.max(at, 0))];
  const stops = order.flatMap((f) => {
    const looks = p.looks.filter((l) => l.family === f.id);
    const pick = looks.find((l) => fieldOf(l, p.models).id !== 'depth') ?? looks[0];
    return pick ? [pick] : [];
  });
  return [...stops, p.selected];
}

/**
 * The tour (ui.md §2.1): while `onStopTour` is set, step through tourStops() once, holding each look TOUR_MS and
 * switching only when the next look's images have loaded, then stop. Any key, pointer press, wheel or focus stops it.
 */
function useTour(p: Props) {
  const latest = useRef(p);
  useEffect(() => {
    latest.current = p;
  });
  const touring = !!p.onStopTour;
  const stops = useRef<LookInfo[]>([]);
  useEffect(() => {
    if (!touring) return;
    stops.current = tourStops(latest.current);
    const stop = () => latest.current.onStopTour?.();
    const events = ['pointerdown', 'keydown', 'wheel', 'focusin'] as const;
    for (const e of events) window.addEventListener(e, stop, { capture: true, passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, stop, { capture: true });
    };
  }, [touring]);
  const shown = p.selected.id;
  useEffect(() => {
    if (!touring) return;
    let live = true;
    const t = setTimeout(() => {
      const { assets, models, onPick, onStopTour } = latest.current;
      const next = stops.current.shift();
      if (!next) return onStopTour?.();
      const srcs = [
        lookImage(assets, next.id, true),
        lookImage(assets, next.id),
        fieldImage(assets, fieldOf(next, models).id),
      ];
      void Promise.all(srcs.map(preload)).then(() => live && onPick(next, true));
    }, TOUR_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [touring, shown]);
}

const preload = (src: string) =>
  new Promise<void>((done) => {
    const img = new Image();
    img.onload = img.onerror = () => done();
    img.src = src;
  });
