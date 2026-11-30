// The app flow (docs/spec/ui.md §1): start -> crop -> processing -> editor. M1: bare editor (moiré sunset,
// export). The M2 UI session builds the real editor (tabs, presets, controls, avatar rail) on top.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { resolveParams } from '@/core/params';
import type { Renderer } from '@/core/renderer';
import type { CropBox } from '@/core/signals';
import { CropScreen } from './screens/CropScreen';
import { EditorControls } from './screens/EditorScreen';
import { ProcessingScreen } from './screens/ProcessingScreen';
import { StartScreen } from './screens/StartScreen';
import { initialState, reducer, sameCrop } from './state';
import type { AppDeps } from './types';
import { cn } from './lib/utils';

const MAX_CANVAS = 1024;

/** Top-centred square of side min(W, H): the crop the cropper starts with. */
const topCentred = (w: number, h: number): CropBox => {
  const size = Math.min(w, h);
  return { x: Math.floor((w - size) / 2), y: 0, size };
};

async function bitmapUrl(bitmap: ImageBitmap): Promise<string> {
  const c = document.createElement('canvas');
  c.width = bitmap.width;
  c.height = bitmap.height;
  c.getContext('2d')!.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) throw new Error('could not prepare the image for cropping');
  return URL.createObjectURL(blob);
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PortraitApp({ deps }: { deps: AppDeps }) {
  const moire = deps.effects.find((e) => e.id === 'moire') ?? deps.effects[0];
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    initialState(moire.id, resolveParams(moire), moire.presets[0].id),
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [noWebGL, setNoWebGL] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [editorError, setEditorError] = useState<string>();

  // One renderer for the preview canvas, for the whole session.
  useEffect(() => {
    try {
      rendererRef.current = deps.createRenderer(canvasRef.current!);
    } catch (e) {
      // The renderer is an external system bound to the mounted canvas; its one-time verdict becomes state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if ((e as Error)?.name === 'WebGL2Unavailable') setNoWebGL(true);
      else throw e;
    }
    return () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [deps]);

  const draw = useCallback(() => {
    const r = rendererRef.current;
    if (!r || !state.signalsReady) return;
    try {
      r.render(state.effect, state.params);
      setEditorError(undefined);
    } catch (e) {
      setEditorError(message(e));
    }
  }, [state.effect, state.params, state.signalsReady]);

  // Rendering is a side effect of state: one frame per change.
  useEffect(() => {
    if (state.stage !== 'editor') return;
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [state.stage, draw]);

  // Canvas backing size follows its CSS size (x devicePixelRatio, at most 1024), then redraws.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const target = Math.max(1, Math.min(MAX_CANVAS, Math.round(c.clientWidth * devicePixelRatio)));
      if (c.width !== target || c.height !== target) {
        c.width = c.height = target;
        draw();
      }
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw]);

  // ?fixture=<name>: skip upload, crop and compute.
  useEffect(() => {
    const fx = deps.fixture;
    if (!fx) return;
    let alive = true;
    dispatch({ type: 'process' });
    fx.load(fx.name)
      .then(async (raw) => {
        await rendererRef.current?.setSignals(raw);
        if (alive) dispatch({ type: 'ready' });
      })
      .catch((e) => alive && dispatch({ type: 'error', message: `Fixture "${fx.name}": ${message(e)}` }));
    return () => {
      alive = false;
    };
  }, [deps.fixture]);

  const onFile = async (file: File) => {
    setBusy(true);
    dispatch({ type: 'error', message: '' });
    try {
      const bitmap = await deps.signals.decode(file);
      const url = await bitmapUrl(bitmap);
      if (state.source) {
        URL.revokeObjectURL(state.source.url);
        state.source.bitmap.close();
      }
      dispatch({
        type: 'loaded',
        source: { bitmap, url, name: file.name },
        crop: topCentred(bitmap.width, bitmap.height),
      });
    } catch (e) {
      dispatch({ type: 'error', message: message(e) });
    } finally {
      setBusy(false);
    }
  };

  const process = async () => {
    const { source, crop } = state;
    if (!source || !crop) return;
    if (state.signalsReady && sameCrop(crop, state.computedCrop)) {
      dispatch({ type: 'ready' }); // crop unchanged: no recompute
      return;
    }
    dispatch({ type: 'process' });
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const raw = await deps.signals.compute(
        source.bitmap,
        crop,
        (progress) => dispatch({ type: 'progress', progress }),
        ac.signal,
      );
      dispatch({ type: 'computed', backend: raw.meta.backend });
      await rendererRef.current?.setSignals(raw);
      dispatch({ type: 'ready' });
    } catch (e) {
      if ((e as Error)?.name === 'Cancelled') dispatch({ type: 'cancelled' });
      else dispatch({ type: 'error', message: message(e) });
    } finally {
      abortRef.current = null;
    }
  };

  // Abort a running compute; after an error nothing is running, so go back to the crop directly.
  const cancel = () => {
    if (abortRef.current) abortRef.current.abort();
    else dispatch({ type: 'cancelled' });
  };

  const onExport = async () => {
    const r = rendererRef.current;
    if (!r) return;
    setExporting(true);
    try {
      const blob = await r.exportPNG(1024);
      download(blob, `portrait-lab-${state.effect}-${state.presetId}.png`);
    } catch (e) {
      setEditorError(message(e));
    } finally {
      setExporting(false);
    }
  };

  const newPhoto = () => {
    abortRef.current?.abort();
    if (state.source) {
      URL.revokeObjectURL(state.source.url);
      state.source.bitmap.close();
    }
    dispatch({ type: 'reset' });
  };

  const effectInfo = deps.effects.find((e) => e.id === state.effect);
  const preset = effectInfo?.presets.find((p) => p.id === state.presetId);
  const label = `${effectInfo?.label ?? state.effect}, ${preset?.label ?? 'custom'}`;

  return (
    <main
      className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6 sm:py-10"
      data-backend={state.backend}
    >
      {state.stage === 'start' && (
        <StartScreen
          examples={deps.examples}
          onFile={onFile}
          busy={busy}
          error={state.error || undefined}
          noWebGL={noWebGL}
        />
      )}
      {state.stage === 'crop' && state.source && state.crop && (
        <CropScreen
          imageUrl={state.source.url}
          imageSize={{ width: state.source.bitmap.width, height: state.source.bitmap.height }}
          initial={state.crop}
          onChange={(crop) => dispatch({ type: 'cropChanged', crop })}
          onContinue={process}
          onBack={newPhoto}
        />
      )}
      {state.stage === 'processing' && (
        <ProcessingScreen
          downloads={state.downloads}
          steps={state.steps}
          backend={state.backend}
          error={state.error || undefined}
          onCancel={state.source ? cancel : undefined}
          onRetry={state.source ? process : undefined}
        />
      )}

      {/* The preview canvas lives for the whole session (the renderer is bound to it). */}
      <canvas
        ref={canvasRef}
        data-testid="preview"
        role="img"
        aria-label={`Preview: ${label}`}
        className={cn('aspect-square w-full rounded-lg border bg-card', state.stage !== 'editor' && 'hidden')}
      />

      {state.stage === 'editor' && (
        <EditorControls
          label={label}
          exporting={exporting}
          error={editorError}
          onExport={onExport}
          onChangeCrop={state.source ? () => dispatch({ type: 'changeCrop' }) : undefined}
          onNewPhoto={newPhoto}
        />
      )}
    </main>
  );
}
