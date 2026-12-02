// The home page (docs/spec/ui.md §2.1): the catalogue, usable before any upload. Everything on it is static: U7's
// renders of each look on fixture b, so browsing downloads no model. Picking a tile changes the hero; opening a photo
// keeps that look. Phone: the hero, the families as strips, "Open a photo" in a sticky bar; no pipeline section.
import type { ReactNode } from 'react';
import type { Family, LookInfo } from '@/core/effects';
import { Button } from '@/ui/components/ui/button';
import { Thumb } from '@/ui/components/Thumb';
import { lookImage, modelImage, pipelineImage } from '@/ui/lib/assets';
import { cn } from '@/ui/lib/utils';

export const REPO = 'https://github.com/luclacombe/depth-atlas';
const CLI_DOCS = `${REPO}#using-it-from-an-agent`;

interface Props {
  looks: LookInfo[];
  families: Family[];
  selected: LookInfo;
  onPick: (look: LookInfo) => void;
  onOpen: () => void;
  onModels: () => void;
  /** Set once a photo is open: a way back to it. */
  onEditor?: () => void;
  assets: string;
  /** Labels of the depth and person-mask models (the catalogue's), for the pipeline cards. */
  models: { depth: { id: string; label: string }; mask: { id: string; label: string } };
  licencesUrl?: string;
  /** A message in place of the opening flow (no WebGL2, a failed engine), or an opening error. */
  notice?: ReactNode;
  /** One line about a recipe link that will be applied to the photo. */
  linkNote?: string;
  busy?: boolean;
}

export function Home(p: Props) {
  const open = (
    <Button onClick={p.onOpen} disabled={p.busy} className="h-9 px-3.5">
      {p.busy ? 'Opening…' : 'Open a photo'}
    </Button>
  );
  const stages = [
    { field: 'image', name: 'Photo, cropped', src: pipelineImage(p.assets, 'image') },
    { field: 'depth', name: p.models.depth.label, src: modelImage(p.assets, p.models.depth.id) },
    { field: 'mask', name: p.models.mask.label, src: modelImage(p.assets, p.models.mask.id) },
    { field: 'eq', name: 'Rank equalisation', src: pipelineImage(p.assets, 'eq') },
    { field: 'normals', name: 'Normals from ∇d', src: pipelineImage(p.assets, 'normals') },
    { field: 'fft', name: 'FFT, on demand', src: pipelineImage(p.assets, 'fft') },
    { field: 'output', name: 'Fragment shader', src: lookImage(p.assets, p.selected.id) },
  ];

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 lg:px-10">
      <header className="flex flex-wrap items-center gap-x-7 gap-y-3 border-b py-4 lg:py-5">
        <h1 className="mr-auto text-[17px] font-semibold tracking-[0.01em]">Depth Atlas</h1>
        <nav aria-label="Sections" className="hidden flex-wrap gap-5 text-[13px] lg:flex">
          <a className="text-(--text-2) hover:text-foreground" href="#looks">
            Looks
          </a>
          <a className="text-(--text-2) hover:text-foreground" href="#pipeline">
            Pipeline
          </a>
          <button type="button" className="text-(--text-2) hover:text-foreground" onClick={p.onModels}>
            Models
          </button>
          <a className="text-(--text-2) hover:text-foreground" href={CLI_DOCS}>
            CLI
          </a>
          <a className="text-(--text-2) hover:text-foreground" href={REPO}>
            Source
          </a>
        </nav>
        <div className="hidden items-center gap-2 lg:flex">
          {p.onEditor && (
            <Button variant="outline" onClick={p.onEditor} className="h-9">
              Back to the photo
            </Button>
          )}
          {open}
        </div>
      </header>

      {p.notice && <div className="pt-4">{p.notice}</div>}
      {p.linkNote && (
        <p className="pt-4 text-[13px] text-(--text-2)" role="status">
          {p.linkNote}
        </p>
      )}

      <section
        aria-label="Selected look"
        className="flex flex-wrap gap-6 pt-4 pb-6 lg:gap-10 lg:pt-10 lg:pb-8"
      >
        <figure className="m-0 flex w-full flex-col gap-2 lg:max-w-[520px] lg:flex-[1_1_380px]">
          <Thumb
            key={p.selected.id}
            src={lookImage(p.assets, p.selected.id, true)}
            size={768}
            loading="eager"
            priority
            alt={`${p.selected.label}, drawn on the sample portrait`}
            name={p.selected.label}
            className="w-full rounded-[2px]"
          />
          <figcaption
            className="text-[15px] font-medium lg:text-[13px] lg:font-normal"
            data-testid="hero-label"
          >
            {p.selected.label}
          </figcaption>
        </figure>
        <div className="hidden min-w-0 flex-[1_1_420px] flex-col justify-center gap-5 lg:flex">
          <p className="m-0 text-[30px] leading-tight font-medium tracking-[-0.01em]">
            Neural depth maps and real-time shaders that redraw any photo.
          </p>
          <p className="m-0 max-w-[48ch] text-(--text-2)">
            Runs in your browser. The photo never leaves the device.
          </p>
        </div>
      </section>

      <section
        id="pipeline"
        aria-labelledby="pipeline-h"
        className="hidden flex-col gap-3.5 border-t pt-6 pb-9 lg:flex"
      >
        <h2 id="pipeline-h" className="text-lg font-medium">
          Pipeline
        </h2>
        <ol className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
          {stages.map((s, i) => (
            <li key={s.field} className="flex flex-col gap-2 rounded-[4px] border bg-(--panel) p-2.5">
              <Thumb src={s.src} alt="" name={s.field} className="w-full rounded-[2px]" />
              <span className="font-mono text-xs text-muted-foreground">
                {i} → {s.field}
              </span>
              <span className="text-[13px] leading-snug font-medium">{s.name}</span>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="looks"
        aria-labelledby="looks-h"
        className="flex flex-col gap-5 border-t pt-5 pb-28 lg:gap-6 lg:pt-6 lg:pb-16"
      >
        <h2 id="looks-h" className="text-lg font-medium">
          Looks
        </h2>
        {p.families.map((f) => {
          const looks = p.looks.filter((l) => l.family === f.id);
          if (!looks.length) return null;
          return (
            <div
              key={f.id}
              role="group"
              aria-labelledby={`fam-${f.id}`}
              className="flex flex-col gap-1.5 lg:flex-row lg:gap-6"
            >
              <h3 id={`fam-${f.id}`} className="font-medium lg:w-40 lg:shrink-0">
                {f.label}
              </h3>
              <div className="strip -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 lg:mx-0 lg:grid lg:flex-1 lg:grid-cols-[repeat(auto-fill,minmax(104px,1fr))] lg:gap-2.5 lg:overflow-visible lg:px-0">
                {looks.map((l) => {
                  const on = l.id === p.selected.id;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={on}
                      data-look={l.id}
                      onClick={() => p.onPick(l)}
                      className="flex w-[76px] shrink-0 flex-col gap-1 text-left lg:w-auto"
                    >
                      <Thumb
                        src={lookImage(p.assets, l.id)}
                        alt=""
                        name={l.label}
                        className={cn(
                          'w-full rounded-[2px] outline-offset-2',
                          on ? 'outline outline-1 outline-(--hi)' : 'outline-none',
                        )}
                      />
                      <span className="text-xs leading-tight">{l.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>

      <footer className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t py-4 pb-24 text-xs text-muted-foreground lg:pb-4">
        <button type="button" className="hover:text-foreground lg:hidden" onClick={p.onModels}>
          Models
        </button>
        <a className="hover:text-foreground lg:hidden" href={CLI_DOCS}>
          CLI
        </a>
        <a className="hover:text-foreground" href={REPO}>
          Source code (MIT)
        </a>
        {p.licencesUrl && (
          <a className="hover:text-foreground" href={p.licencesUrl}>
            Licences and notices
          </a>
        )}
      </footer>

      <div className="fixed inset-x-0 bottom-0 z-10 flex gap-2 border-t bg-background px-4 pt-2.5 pb-4 lg:hidden">
        {p.onEditor && (
          <Button variant="outline" onClick={p.onEditor} className="h-11 flex-1">
            Back to the photo
          </Button>
        )}
        <Button onClick={p.onOpen} disabled={p.busy} className="h-11 flex-1 font-medium">
          {p.busy ? 'Opening…' : 'Open a photo'}
        </Button>
      </div>
    </div>
  );
}
