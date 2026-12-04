// The home page (docs/spec/ui.md §2.1): what the tool does, shown rather than told. The strip draws the pipeline,
// photo → the field a look reads → the look, and the look square is a fast slideshow of every look, with one button
// under it: "Try it with your photo", which opens the photo with the look on screen. Below, every look as a tile that
// does the same for its look. Nothing is "selected" here: the editor switches looks instantly once a photo is open.
// Everything is static (tools/export_images.py renders it from fixture b), so browsing downloads no model.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import type { Family, LookInfo } from '@/core/effects';
import { Button } from '@/ui/components/ui/button';
import { Thumb } from '@/ui/components/Thumb';
import { fieldImage, lookImage } from '@/ui/lib/assets';
import { cn } from '@/ui/lib/utils';

export const REPO = 'https://github.com/luclacombe/depth-atlas';
const CLI_DOCS = `${REPO}#using-it-from-an-agent`;
/** How long the slideshow holds each look. */
export const SLIDE_MS = 1200;

/** Labels of the catalogue models the strip names. */
export interface StripModels {
  depth: string;
  edges: string;
  features: string;
}

interface Props {
  looks: LookInfo[];
  families: Family[];
  /** The look the slideshow starts on (a recipe link's look, or the default). */
  start: LookInfo;
  /** Open a photo with this look (the one on screen, or a tile's). */
  onOpen: (look: LookInfo) => void;
  /** The look on screen, each time it changes: a dropped or pasted photo opens with it. */
  onShow?: (look: LookInfo) => void;
  onModels: () => void;
  /** Set once a photo is open: a way back to it. */
  onEditor?: () => void;
  assets: string;
  models: StripModels;
  /** The slideshow plays on its own (App: a fresh visit, motion allowed); otherwise it waits on the arrows. */
  autoplay: boolean;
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
  const show = useSlideshow(p);
  const look = show.look;
  const { onShow } = p;
  useEffect(() => onShow?.(look), [onShow, look]);
  const field = fieldOf(look, p.models);
  const family = p.families.find((f) => f.id === look.family)?.label ?? '';
  const out = <ArrowUpRight aria-hidden className="mb-0.5 inline size-3.5" />;
  const control =
    'flex size-9 items-center justify-center rounded-[3px] text-(--text-2) hover:bg-(--hover) hover:text-foreground';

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

        {/* Hovering any of this with a mouse holds the slideshow; a touch or keyboard focus in it stops it, so the
            button opens the look that was on screen. On phones the button stays at the bottom of the screen until
            its place under the slideshow scrolls into view. */}
        <div
          className="flex flex-col"
          onPointerEnter={(e) => e.pointerType === 'mouse' && show.hold(true)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && show.hold(false)}
          onPointerDown={(e) => e.pointerType !== 'mouse' && show.stop()}
          onFocus={(e) => e.target.matches(':focus-visible') && show.stop()}
        >
          <figure
            aria-label="The photo, the field a look reads, then the look"
            className="m-0 grid grid-cols-[1fr_28px_1fr] items-center gap-x-2 gap-y-1 [grid-template-areas:'photo_a1_field'_'a2_a2_a2'_'look_look_look'] md:grid-cols-[minmax(0,36vh)_40px_minmax(0,36vh)_40px_minmax(0,42vh)] md:gap-x-3 md:[grid-template-areas:'photo_a1_field_a2_look']"
          >
            <Panel
              area="photo"
              src={fieldImage(p.assets, 'photo')}
              alt="The sample photo"
              title="photo"
              sub="Sample photo (CC0)"
            />
            <Arrow area="a1" />
            <Panel
              area="field"
              src={fieldImage(p.assets, field.id)}
              alt={`Its ${field.id}: ${field.by}`}
              title={field.id}
              sub={field.by}
            />
            <Arrow area="a2" down />
            <div
              role="group"
              aria-roledescription="slideshow"
              aria-label="Every look"
              className="flex min-w-0 flex-col gap-2 [grid-area:look]"
            >
              <Fade
                src={lookImage(p.assets, look.id, true)}
                alt={`${look.label}, drawn on the sample photo`}
              />
              <div className="flex h-10 items-start gap-0.5">
                {/* announced when stepped by hand, not while it plays */}
                <div
                  className="mr-auto flex min-w-0 flex-col leading-tight"
                  aria-live={show.playing ? 'off' : 'polite'}
                >
                  <span className="truncate text-[15px] font-medium" data-testid="hero-label">
                    {look.label}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {family} · {show.index + 1}/{p.looks.length}
                  </span>
                </div>
                <button
                  type="button"
                  className={control}
                  aria-label="Previous look"
                  onClick={() => show.step(-1)}
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className={control}
                  aria-label={show.playing ? 'Pause the slideshow' : 'Play the slideshow'}
                  onClick={show.toggle}
                >
                  {show.playing ? (
                    <Pause className="size-4" aria-hidden />
                  ) : (
                    <Play className="size-4" aria-hidden />
                  )}
                </button>
                <button type="button" className={control} aria-label="Next look" onClick={() => show.step(1)}>
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </div>
            </div>
          </figure>

          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 bg-background px-4 py-3 md:static md:mx-0 md:px-0 md:pt-6 md:pb-0">
            <Button
              onClick={() => p.onOpen(look)}
              disabled={p.busy}
              className="h-12 w-full border-foreground bg-foreground px-6 text-[15px] text-background hover:bg-(--text-2) md:w-auto"
            >
              {p.busy ? 'Opening…' : 'Try it with your photo'}
            </Button>
            {p.onEditor && (
              <Button variant="outline" onClick={p.onEditor} className="h-12 w-full md:w-auto">
                Back to the photo
              </Button>
            )}
            <span className="hidden text-xs text-muted-foreground md:inline">
              or drop or paste an image anywhere
            </span>
          </div>
        </div>

        <section
          id="looks"
          aria-labelledby="looks-h"
          className="mt-10 flex flex-col gap-5 border-t pt-6 pb-10 lg:gap-6"
        >
          <div className="flex flex-col gap-1">
            <h2 id="looks-h" className="flex items-baseline gap-2 text-lg font-medium">
              All looks{' '}
              <span className="font-mono text-xs font-normal text-muted-foreground">{p.looks.length}</span>
            </h2>
            <p className="m-0 text-[13px] text-(--text-2)">
              Choose one to try it with your photo. Once it is open, you switch looks in the editor.
            </p>
          </div>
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
                  {looks.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      data-look={l.id}
                      title={`Try ${l.label} with your photo`}
                      onClick={() => p.onOpen(l)}
                      disabled={p.busy}
                      className="flex min-w-0 flex-col gap-1.5 rounded-[4px] border border-border bg-(--panel) p-1 text-left transition-colors hover:border-(--text-2) hover:bg-(--hover) lg:p-1.5"
                    >
                      <Thumb
                        src={lookImage(p.assets, l.id)}
                        alt=""
                        name={l.label}
                        className="w-full rounded-[2px]"
                      />
                      <span className="px-0.5 pb-0.5 text-[11px] leading-tight lg:text-xs">{l.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      </main>

      <footer className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t py-4 text-xs text-muted-foreground">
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
function Panel(p: { area: string; src: string; alt: string; title: string; sub: string }) {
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
        <path d="M0 6h37M32 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    </div>
  );
}

/** A square image that crossfades to a new `src` once it has loaded (instant with reduced motion). */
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
          duration: instant ? 0 : 160,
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
 * The slideshow (ui.md §2.1): every look in catalogue order, SLIDE_MS each, once round, then it rests on the look it
 * started on. The clock starts once the look on screen has loaded (on landing it is the LCP image: the next one's
 * preload must not compete with it) and moves on once the next look's images have loaded. Plays when `autoplay`;
 * the pause button and `stop` stop it, `hold` holds it, the arrows step.
 */
function useSlideshow(p: Props) {
  const [first] = useState(() =>
    Math.max(
      0,
      p.looks.findIndex((l) => l.id === p.start.id),
    ),
  );
  const [index, setIndex] = useState(first);
  const [playing, setPlaying] = useState(p.autoplay);
  const [held, hold] = useState(false);
  const n = p.looks.length;
  const latest = useRef(p);
  useEffect(() => {
    latest.current = p;
  });
  useEffect(() => {
    if (!playing || held || !n) return;
    let live = true;
    let t = 0;
    const { looks, assets } = latest.current;
    void preload(lookImage(assets, looks[index]!.id, true)).then(() => {
      if (!live) return;
      t = window.setTimeout(() => {
        const { looks, assets, models } = latest.current;
        const j = (index + 1) % n;
        const next = looks[j]!;
        const srcs = [lookImage(assets, next.id, true), fieldImage(assets, fieldOf(next, models).id)];
        void Promise.all(srcs.map(preload)).then(() => {
          if (!live) return;
          setIndex(j);
          if (j === first) setPlaying(false);
        });
      }, SLIDE_MS);
    });
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [playing, held, index, n, first]);
  return {
    look: p.looks[index] ?? p.start,
    index,
    playing,
    hold,
    toggle: () => setPlaying((on) => !on),
    stop: () => setPlaying(false),
    step: (d: number) => {
      setPlaying(false);
      setIndex((i) => (i + d + n) % n);
    },
  };
}

const preload = (src: string) =>
  new Promise<void>((done) => {
    const img = new Image();
    img.onload = img.onerror = () => done();
    img.src = src;
  });
