// The editor (docs/spec/ui.md §2.4 to §2.7): from lg, three columns (look rail | preview | inspector); on phones one
// column (header, preview, field tabs, inspector, "Compose +"), looks in a sheet from the look label. A compose adds
// the A + B = C row over the preview and the blend controls and recipe panel on the right. The App owns the engine,
// the session and drawing; this screen lays out what it is given.
import { lazy, Suspense, useId, useState, type Dispatch, type ReactNode } from 'react';
import type { Family, LookInfo } from '@/core/effects';
import type { Engine, SubjectMode } from '@/core/engine';
import type { Recipe } from '@/core/recipe';
import type { FieldView } from '@/core/renderer';
import { Segmented, type Option } from '@/ui/components/Segmented';
import { Button } from '@/ui/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/ui/dialog';
import { Inspector } from '@/ui/editor/Inspector';
import { LookRail } from '@/ui/editor/LookRail';
import { Preview, type Ask } from '@/ui/editor/Preview';
import { DESKTOP, useMedia } from '@/ui/lib/media';
import { useShrink } from '@/ui/lib/shrink';
import type { Saved } from '@/ui/lib/saved';
import { isEdited } from '@/ui/look';
import type { Status } from '@/ui/session';
import { selectedLayer, type Action, type State } from '@/ui/state';

const RecipePanel = lazy(() => import('@/ui/editor/RecipePanel'));
const composeChunk = () => import('@/ui/editor/Compose');
const ComposeRow = lazy(() => composeChunk().then((m) => ({ default: m.ComposeRow })));
const ComposeControls = lazy(() => composeChunk().then((m) => ({ default: m.ComposeControls })));

/** What the subject mode does to this look, in words (owner 2026-12-04: person / scene / object were not clear). */
function subjectAbout(subject: SubjectMode, look: LookInfo): string {
  // the Fourier looks draw the spectrum of the whole frame: no mask
  if (look.fields.includes('fourier')) return 'This look draws on the whole photo, whatever the subject.';
  if (subject === 'scene') return 'No mask: the look draws on the whole photo.';
  const rest = look.params.some((p) => p.id === 'bg')
    ? 'the rest takes the background colour.'
    : 'the rest goes dark.';
  return subject === 'person'
    ? `A model finds the people in the photo. The look draws on them; ${rest}`
    : `A model finds the main object in the photo. The look draws on it; ${rest}`;
}

export interface EditorProps {
  state: State;
  dispatch: Dispatch<Action>;
  looks: LookInfo[];
  families: Family[];
  engine: Engine;
  canvas: HTMLCanvasElement;
  status: Status;
  ask?: Ask;
  onAnswer: (yes: boolean) => void;
  onRetry: () => void;
  views: FieldView[];
  caption: string;
  original?: Uint8ClampedArray;
  /** The canvas shows the current looks (export has pixels). */
  drawn: boolean;
  /** Changes after each compose render: the A, B, C tiles follow it. */
  drawnAt: number;
  /** One line over the preview (a fallback, an opening error). */
  note?: string;
  subjectFound: boolean;
  /** The subject modes offered here, with their tooltips (object only on desktops, behind the flag). */
  subjects: Option<SubjectMode>[];
  needs: ReadonlySet<string>;
  saved: Saved[];
  onSaved: (s: Saved) => void;
  onRemoveSaved: (s: Saved) => void;
  /** Undefined where storage fails: Save is hidden. */
  onSave?: (name: string) => void;
  recipe: Recipe;
  onApplyRecipe: (r: Recipe) => void;
  onExport: () => void;
  onHome: () => void;
  onNewPhoto: () => void;
  onChangeCrop?: () => void;
  assets: string;
}

const info = (looks: LookInfo[], id: string) => looks.find((l) => l.id === id)!;

export function Editor(p: EditorProps) {
  const { state: s, dispatch } = p;
  const desktop = useMedia(DESKTOP);
  const { markRef: shrinkMark, blockRef: shrinkBlock, spacerRef: shrinkSpacer } = useShrink(!desktop, 49);
  const uid = useId();
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const layer = selectedLayer(s);
  const look = info(p.looks, layer.look);
  const a = info(p.looks, s.a.look);
  const composing = !!s.b;
  const preset = (l: LookInfo, pr: string, params: State['a']['params']) =>
    isEdited(l, pr, params) ? 'custom' : (l.presets.find((x) => x.id === pr)?.label ?? pr);
  const title = composing
    ? `${a.label} + ${info(p.looks, s.b!.look).label}`
    : `${a.label} · ${preset(a, s.a.preset, s.a.params)}`;
  const fieldName = s.field === 'output' ? 'the look' : s.field;

  const subject = (
    <div className="flex flex-col gap-2 border-b pb-4" data-testid="subject">
      <span id={`${uid}-subject`} className="text-[13px] font-medium">
        Subject
      </span>
      <Segmented
        label="Subject"
        labelledBy={`${uid}-subject`}
        describedBy={`${uid}-subject-about`}
        value={s.subject}
        options={p.subjects}
        onChange={(subject) => dispatch({ type: 'subject', subject })}
      />
      <p id={`${uid}-subject-about`} className="text-xs text-(--text-2)">
        {subjectAbout(s.subject, look)}
      </p>
    </div>
  );
  const notice: ReactNode =
    p.note ??
    (!p.subjectFound && s.subject !== 'scene' && p.status.kind === 'ready' ? (
      <>
        <span>No {s.subject} found.</span>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          onClick={() => dispatch({ type: 'subject', subject: 'scene' })}
        >
          Whole photo
        </Button>
        {s.subject === 'person' && p.subjects.some((o) => o.value === 'object') && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => dispatch({ type: 'subject', subject: 'object' })}
          >
            Main object
          </Button>
        )}
      </>
    ) : undefined);

  const rail = (
    <LookRail
      looks={p.looks}
      families={p.families}
      current={layer.look}
      needs={p.needs}
      onPick={(l) => {
        dispatch({ type: 'pickLook', info: l });
        setSheet(false);
      }}
      saved={p.saved}
      onSaved={(x) => {
        p.onSaved(x);
        setSheet(false);
      }}
      onRemoveSaved={p.onRemoveSaved}
      assets={p.assets}
    />
  );
  const recipePanel = (
    <Suspense fallback={null}>
      <RecipePanel
        recipe={p.recipe}
        base={location.href.split('#')[0]}
        onApply={p.onApplyRecipe}
        onSave={p.onSave}
      />
    </Suspense>
  );
  const composeButton = composing ? (
    <Button variant="outline" size="sm" onClick={() => dispatch({ type: 'compose' })}>
      Single look
    </Button>
  ) : (
    <Button
      variant="outline"
      size="sm"
      onClick={() => dispatch({ type: 'compose', b: p.looks.find((l) => l.id !== s.a.look) })}
    >
      + Compose
    </Button>
  );
  const photoButtons = (
    <div className="flex flex-wrap gap-x-3 text-xs">
      <button
        type="button"
        className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={p.onNewPhoto}
      >
        New photo
      </button>
      {p.onChangeCrop && (
        <button
          type="button"
          className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={p.onChangeCrop}
        >
          Change crop
        </button>
      )}
    </div>
  );

  const composeRow = composing && (
    <div className="w-full px-3 pt-3 lg:max-w-[620px] lg:px-0 lg:pt-0">
      <Suspense fallback={null}>
        <ComposeRow
          engine={p.engine}
          scene={s}
          looks={p.looks}
          families={p.families}
          dispatch={dispatch}
          drawnAt={p.drawnAt}
        />
      </Suspense>
    </div>
  );
  const preview = (
    <Preview
      className="lg:max-w-[620px] [&>p]:px-3 lg:[&>p]:px-0"
      canvas={p.canvas}
      label={`${title}, ${fieldName}`}
      field={s.field}
      views={p.views}
      onField={(field) => dispatch({ type: 'field', field })}
      caption={p.caption}
      original={p.original}
      status={p.status}
      ask={p.ask}
      onAnswer={p.onAnswer}
      onRetry={p.onRetry}
      drawn={p.drawn}
      notice={notice}
    />
  );
  const inspector = (
    <>
      {subject}
      <Inspector
        key={`${s.selected}-${layer.look}`}
        info={look}
        layer={layer}
        subject={s.subject}
        seed={s.seed}
        dispatch={dispatch}
        prefix={composing ? `${s.selected.toUpperCase()} · ` : undefined}
        hideTitle={!composing}
      />
      {composing && (
        <Suspense fallback={null}>
          <div className="border-t pt-4">
            <ComposeControls scene={s} dispatch={dispatch} />
          </div>
        </Suspense>
      )}
      {!desktop && <div className="border-t pt-3">{composeButton}</div>}
      {desktop && (composing || recipeOpen) && <div className="border-t pt-4">{recipePanel}</div>}
    </>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-3 py-2 lg:gap-3 lg:px-4">
        {desktop ? (
          <>
            <button type="button" onClick={p.onHome} className="mr-2 text-[15px] font-semibold">
              Depth Atlas
            </button>
            <div className="ml-auto flex items-center gap-2">
              {composeButton}
              {!composing && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={recipeOpen}
                  onClick={() => setRecipeOpen((o) => !o)}
                >
                  Recipe
                </Button>
              )}
              <Button size="sm" onClick={p.onExport} disabled={!p.drawn}>
                Export PNG
              </Button>
            </div>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={p.onHome}
              aria-label="Back to looks"
              className="px-2"
            >
              ‹
            </Button>
            <button
              type="button"
              onClick={() => setSheet(true)}
              aria-haspopup="dialog"
              className="min-w-0 flex-1 truncate text-left text-[13px] font-medium"
            >
              {title} <span aria-hidden>▾</span>
              <span className="sr-only">, change look</span>
            </button>
            <Button variant="outline" size="sm" onClick={() => setRecipeOpen(true)}>
              Recipe
            </Button>
            <Button size="sm" onClick={p.onExport} disabled={!p.drawn}>
              Export
            </Button>
          </>
        )}
      </header>

      <div className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-[minmax(0,1fr)] lg:grid-cols-[220px_minmax(0,1fr)_340px] xl:grid-cols-[240px_minmax(0,1fr)_360px]">
        {desktop && (
          <aside className="overflow-y-auto border-r lg:sticky lg:top-[49px] lg:h-[calc(100dvh-49px)]">
            {rail}
          </aside>
        )}

        <main className="flex min-w-0 flex-col gap-3 px-0 pb-3 lg:items-center lg:px-6 lg:py-5">
          <h1 className="sr-only">Depth Atlas editor</h1>
          {composeRow}
          {desktop ? (
            preview
          ) : (
            // Phone: the preview sticks under the header and shrinks as the controls scroll up (lib/shrink.ts); the
            // inspector lives in <main> here so the sticky block stays for its whole length.
            <>
              <div ref={shrinkMark} aria-hidden className="-mb-3" />
              <div ref={shrinkBlock} className="sticky top-[49px] z-[5] bg-background pb-1">
                {preview}
              </div>
              <div ref={shrinkSpacer} aria-hidden className="-mt-3" />
            </>
          )}
          <div className="w-full px-3 lg:max-w-[620px] lg:px-0">{photoButtons}</div>
          {!desktop && <div className="flex flex-col gap-5 border-t px-4 py-4">{inspector}</div>}
        </main>

        {desktop && (
          <aside className="flex flex-col gap-5 border-t px-4 py-4 lg:sticky lg:top-[49px] lg:h-[calc(100dvh-49px)] lg:overflow-y-auto lg:border-t-0 lg:border-l">
            {inspector}
          </aside>
        )}
      </div>

      {!desktop && (
        <>
          <Dialog open={sheet} onOpenChange={setSheet}>
            <DialogContent className="max-h-[85dvh] overflow-y-auto p-0">
              <DialogTitle className="px-4 pt-4 text-base">Looks</DialogTitle>
              <DialogDescription className="sr-only">
                Pick the look {composing ? `for ${s.selected.toUpperCase()}` : ''}
              </DialogDescription>
              {rail}
            </DialogContent>
          </Dialog>
          <Dialog open={recipeOpen} onOpenChange={setRecipeOpen}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
              <DialogTitle className="sr-only">Recipe</DialogTitle>
              <DialogDescription className="sr-only">
                The recipe in four forms, to copy, paste or save
              </DialogDescription>
              {recipePanel}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
