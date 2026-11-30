// The editor (docs/spec/ui.md §2): preview (the hero), avatar rail, effect tabs, preset chips, generated controls
// and the actions. Mobile: one column, the preview stays at the top while the panel below scrolls. From `md`: the
// preview and rail on the left, the controls on the right.
// It stays mounted for the whole session (hidden outside the editor): the renderer is bound to its canvas.
import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type RefObject } from 'react';
import { Download, Eye, ImagePlus, Crop, Link2, RotateCcw, Shuffle } from 'lucide-react';
import type { EffectInfo, ParamValue } from '@/core/effects';
import type { EffectId, Renderer } from '@/core/renderer';
import { Button } from '@/ui/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/ui/tabs';
import { AvatarRail } from '@/ui/editor/AvatarRail';
import { Controls, PresetChips } from '@/ui/editor/Controls';
import { ExportDialog } from '@/ui/editor/ExportDialog';
import { CUSTOM, fileName, lookLabel, presetParams, shuffle, withParam } from '@/ui/look';
import { cn } from '@/ui/lib/utils';
import type { RenderBus } from '@/ui/lib/schedule';
import { writeHash } from '@/ui/lib/url';
import type { Action, State } from '@/ui/state';

export interface RenderProblem {
  /** 'unavailable': the renderer does not implement this effect / style yet. */
  kind: 'unavailable' | 'failed';
  message: string;
}

interface Props {
  hidden: boolean;
  effects: EffectInfo[];
  look: Pick<State, 'effect' | 'params' | 'presetId' | 'basePreset'>;
  dispatch: Dispatch<Action>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  getRenderer: () => Renderer | null;
  bus: RenderBus;
  problem?: RenderProblem;
  /** The cropped photo, for press-and-hold comparison. */
  original: ImageData | null;
  onChangeCrop?: () => void;
  onNewPhoto: () => void;
}

export function EditorScreen({
  hidden,
  effects,
  look,
  dispatch,
  canvasRef,
  getRenderer,
  bus,
  problem,
  original,
  onChangeCrop,
  onNewPhoto,
}: Props) {
  const { effect, params, presetId, basePreset } = look;
  const info = effects.find((e) => e.id === effect) ?? effects[0];
  const label = `${info.label}, ${lookLabel(info, presetId, basePreset)}`;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [notice, setNotice] = useState('');
  const originalRef = useRef<HTMLCanvasElement>(null);

  // The original crop, drawn once per photo into the comparison layer.
  useEffect(() => {
    const c = originalRef.current;
    if (!c || !original) return;
    c.width = original.width;
    c.height = original.height;
    c.getContext('2d')?.putImageData(original, 0, 0);
  }, [original]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const selectEffect = (id: string) => {
    const next = effects.find((e) => e.id === id);
    if (!next) return;
    const preset = next.presets[0].id;
    dispatch({
      type: 'selectEffect',
      effect: next.id,
      fallback: { params: presetParams(next, preset), presetId: preset, basePreset: preset },
    });
  };
  const applyPreset = (id: string) =>
    dispatch({ type: 'setLook', effect: info.id, params: presetParams(info, id), presetId: id });
  const setParam = (id: string, value: ParamValue) => {
    const next = withParam(info, params, id, value);
    if (next) dispatch({ type: 'setParam', id, value: next[id] });
  };
  const onShuffle = () => {
    const s = shuffle(info);
    dispatch({
      type: 'setLook',
      effect: info.id,
      params: s.params,
      presetId: CUSTOM,
      basePreset: s.presetId,
    });
  };
  const onReset = () => applyPreset(basePreset);
  const onCopyLink = async () => {
    const link = writeHash(effect, params);
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Link copied. It restores this look (never the photo).');
    } catch {
      setNotice('Could not copy automatically: the link is in the address bar.');
    }
  };

  const unavailable = !!problem;
  const holdKeys = (e: KeyboardEvent, down: boolean) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (down && e.repeat) return;
    setComparing(down && !!original);
  };

  return (
    <section
      aria-label="Editor"
      className={cn(
        'grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]',
        hidden && 'hidden',
      )}
    >
      <header className="flex flex-wrap items-center gap-2 md:col-span-2">
        <h1 className="mr-auto text-lg font-semibold tracking-tight">Portrait Lab</h1>
        {onChangeCrop && (
          <Button variant="ghost" size="sm" onClick={onChangeCrop}>
            <Crop aria-hidden />
            Change crop
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onNewPhoto}>
          <ImagePlus aria-hidden />
          New photo
        </Button>
      </header>

      {/* Preview: sticky on phones so it stays in view while the controls below scroll. */}
      <div className="sticky top-0 z-10 -mx-4 bg-background px-4 pt-1 pb-3 md:static md:mx-0 md:p-0">
        <div className="relative mx-auto aspect-square w-full max-w-[min(100%,46svh)] md:max-w-[min(100%,calc(100svh-6rem))]">
          <canvas
            ref={canvasRef}
            data-testid="preview"
            role="img"
            aria-label={`Preview: ${label}`}
            className="block size-full rounded-lg border bg-card"
            onPointerDown={(e) => e.pointerType === 'mouse' && e.button === 0 && setComparing(!!original)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
          />
          <canvas
            ref={originalRef}
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-0 size-full rounded-lg',
              !comparing && 'invisible',
            )}
          />
          {comparing && (
            <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-background/85 px-2 py-1 text-xs font-medium">
              Original
            </span>
          )}
          {problem && !comparing && (
            <div
              role="status"
              data-testid="render-problem"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg border bg-card p-6 text-center"
            >
              <p className="font-medium">
                {problem.kind === 'unavailable'
                  ? 'This look is not available yet.'
                  : 'This look could not be drawn.'}
              </p>
              <p className="text-sm text-muted-foreground">
                {problem.kind === 'unavailable'
                  ? 'Pick another preset or effect.'
                  : 'Try another preset, or reload the page.'}
              </p>
              <p className="text-xs break-words text-muted-foreground">{problem.message}</p>
            </div>
          )}
          {original && (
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
              onKeyDown={(e) => holdKeys(e, true)}
              onKeyUp={(e) => holdKeys(e, false)}
              onBlur={() => setComparing(false)}
              onContextMenu={(e) => e.preventDefault()}
              title="Press and hold to see the original photo"
              className="absolute right-2 bottom-2 touch-none bg-background/85 select-none"
            >
              <Eye aria-hidden />
              Hold to compare
            </Button>
          )}
        </div>
      </div>

      <div className="@container flex flex-col gap-4 md:sticky md:top-4 md:row-span-2 md:max-h-[calc(100svh-2rem)] md:self-start md:overflow-y-auto md:pr-1 md:pb-4">
        <div className="grid grid-cols-2 gap-2 @sm:grid-cols-4">
          <Button variant="secondary" onClick={onShuffle}>
            <Shuffle aria-hidden />
            Shuffle
          </Button>
          <Button variant="secondary" onClick={onReset} disabled={presetId !== CUSTOM}>
            <RotateCcw aria-hidden />
            Reset
          </Button>
          <Button variant="secondary" onClick={onCopyLink}>
            <Link2 aria-hidden />
            Copy link
          </Button>
          <Button onClick={() => setExportOpen(true)} disabled={unavailable}>
            <Download aria-hidden />
            Export
          </Button>
        </div>
        <p role="status" className="min-h-4 text-xs text-muted-foreground empty:hidden">
          {notice}
        </p>

        <Tabs value={effect} onValueChange={selectEffect}>
          <TabsList aria-label="Effect">
            {effects.map((e) => (
              <TabsTrigger key={e.id} value={e.id}>
                {e.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {effects.map((e) => (
            <TabsContent key={e.id} value={e.id} className="flex flex-col gap-5 pt-1">
              {e.id === info.id && (
                <>
                  <PresetChips
                    info={info}
                    presetId={presetId}
                    basePreset={basePreset}
                    onPreset={applyPreset}
                  />
                  <Controls
                    info={info}
                    params={params}
                    onChange={setParam}
                    onCommit={() => bus.emit('commit')}
                    advancedOpen={advancedOpen}
                    onAdvancedOpen={setAdvancedOpen}
                  />
                </>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </div>

      <div className="md:col-start-1">
        <AvatarRail getRenderer={getRenderer} bus={bus} ok={!unavailable} />
      </div>

      <ExportDialog
        open={exportOpen && !unavailable}
        onOpenChange={setExportOpen}
        getRenderer={getRenderer}
        suggestedName={fileName(effect as EffectId, presetId)}
        lookLabel={label}
      />
    </section>
  );
}
