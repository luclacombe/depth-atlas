// The app flow (docs/spec/ui.md §1): start -> crop -> processing -> editor. Owns the one renderer (bound to the
// preview canvas for the whole session), the signals calls and the URL hash; the editor owns the look's controls.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { resolveParams } from '@/core/params';
import type { Renderer } from '@/core/renderer';
import type { CropBox, RawSignals } from '@/core/signals';
import { CropScreen } from './screens/CropScreen';
import { EditorScreen, type RenderProblem } from './screens/EditorScreen';
import { ProcessingScreen } from './screens/ProcessingScreen';
import { StartScreen } from './screens/StartScreen';
import { createRenderBus } from './lib/schedule';
import { lookFromHash, writeHash, type SharedLook } from './lib/url';
import { cn } from './lib/utils';
import { lookLabel } from './look';
import { initialState, reducer, sameCrop } from './state';
import type { AppDeps } from './types';

const MAX_CANVAS = 1024;
/** The address bar follows the look this long after the last change (Safari limits replaceState calls). */
const HASH_DEBOUNCE_MS = 400;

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

/** The cropped photo as pixels for the comparison layer (a copy: never detach a buffer another module owns). */
function toImageData(raw: RawSignals): ImageData | null {
  try {
    return new ImageData(new Uint8ClampedArray(raw.image), raw.size, raw.size);
  } catch {
    return null; // no ImageData (tests) or a bad size: the comparison is simply not offered
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Plain-language messages for the typed SignalsApi errors (core/signals-api.ts); others keep their text. */
function signalsMessage(e: unknown): string {
  switch ((e as Error)?.name) {
    case 'ModelLoadFailed':
      return `The models could not be downloaded. Check your connection and try again. (${message(e)})`;
    case 'OutOfMemory':
      return 'This device ran out of memory reading the photo. Close other tabs and try again.';
    default:
      return message(e);
  }
}

export function PortraitApp({ deps }: { deps: AppDeps }) {
  const { effects } = deps;
  const moire = effects.find((e) => e.id === 'moire') ?? effects[0];
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    initialState(moire.id, resolveParams(moire), moire.presets[0].id),
  );
  // A look from the URL hash, applied once the signals are ready (ui.md §3).
  const [shared] = useState<SharedLook | null>(() => lookFromHash(location.hash, effects));
  const sharedPending = useRef(shared);
  const [sharedApplied, setSharedApplied] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bus = useMemo(createRenderBus, []);
  const getRenderer = useCallback(() => rendererRef.current, []);
  const [noWebGL, setNoWebGL] = useState(false);
  /** The renderer could not be created for another reason (its error text): the start screen offers a reload. */
  const [rendererFailed, setRendererFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<RenderProblem>();
  /** The renderer has drawn the current signals at least once (export needs a render to read). */
  const [drawn, setDrawn] = useState(false);
  const [original, setOriginal] = useState<ImageData | null>(null);

  // One renderer for the preview canvas, for the whole session.
  useEffect(() => {
    try {
      rendererRef.current = deps.createRenderer(canvasRef.current!);
    } catch (e) {
      // The renderer is an external system bound to the mounted canvas; its one-time verdict becomes state.
      if ((e as Error)?.name === 'WebGL2Unavailable') setNoWebGL(true);
      else {
        console.error('Portrait Lab: the renderer could not be created', e);
        setRendererFailed(message(e));
      }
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
      setProblem(undefined);
      setDrawn(true);
      bus.emit('rendered');
    } catch (e) {
      // Effects the renderer cannot draw yet (EffectNotImplemented) degrade to a message, never a crash.
      const kind = (e as Error)?.name === 'EffectNotImplemented' ? 'unavailable' : 'failed';
      setProblem((p) => (p?.kind === kind && p.message === message(e) ? p : { kind, message: message(e) }));
      bus.emit('failed');
    }
  }, [state.effect, state.params, state.signalsReady, bus]);
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // Rendering is a side effect of state: one frame per change (slider drags render every frame).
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
      if (c.clientWidth === 0) return; // hidden (crop / processing): no render until the editor shows again
      const target = Math.max(1, Math.min(MAX_CANVAS, Math.round(c.clientWidth * devicePixelRatio)));
      if (c.width !== target || c.height !== target) {
        c.width = c.height = target;
        drawRef.current();
      }
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  // The address bar follows the look in the editor, so a reload or a copied URL keeps it.
  useEffect(() => {
    if (state.stage !== 'editor') return;
    const t = setTimeout(() => writeHash(state.effect, state.params), HASH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [state.stage, state.effect, state.params]);

  /** Hand the signals to the renderer, keep the crop for comparison, then open the editor. Returns false (and
   * stays out of the editor) if `alive()` turned false meanwhile. */
  const applySignals = useCallback(
    async (raw: RawSignals, alive: () => boolean = () => true) => {
      const r = rendererRef.current;
      if (!r) throw new Error('The renderer is not available.');
      // Never hand stale signals to the renderer (e.g. StrictMode's discarded fixture load): setSignals drops
      // the last render, and nothing would redraw it.
      if (!alive()) return false;
      setDrawn(false);
      bus.emit('cleared'); // the rail must not show the previous photo
      await r.setSignals(raw);
      setOriginal(toImageData(raw)); // the renderer holds this photo now, whatever happens next
      if (!alive()) return false;
      const look = sharedPending.current;
      if (look) {
        sharedPending.current = null;
        setSharedApplied(true);
        dispatch({ type: 'setLook', ...look });
      }
      dispatch({ type: 'ready' });
      return true;
    },
    [bus],
  );

  // ?fixture=<name>: skip upload, crop and compute.
  const [fixtureTry, setFixtureTry] = useState(0);
  useEffect(() => {
    const fx = deps.fixture;
    if (!fx || !rendererRef.current) return;
    let alive = true;
    dispatch({ type: 'process' });
    fx.load(fx.name)
      .then((raw) => applySignals(raw, () => alive))
      .catch((e) => alive && dispatch({ type: 'error', message: `Fixture "${fx.name}": ${message(e)}` }));
    return () => {
      alive = false;
    };
  }, [deps.fixture, applySignals, fixtureTry]);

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
      if (ac.signal.aborted) {
        dispatch({ type: 'cancelled' });
        return;
      }
      dispatch({ type: 'computed', backend: raw.meta.backend });
      if (!(await applySignals(raw, () => !ac.signal.aborted))) {
        // Cancelled while the renderer took the new signals: they are in place, so record them as computed
        // (Continue with this crop will not recompute), then go back to the crop as asked.
        dispatch({ type: 'ready' });
        dispatch({ type: 'changeCrop' });
      }
    } catch (e) {
      if ((e as Error)?.name === 'Cancelled') dispatch({ type: 'cancelled' });
      else dispatch({ type: 'error', message: signalsMessage(e) });
    } finally {
      abortRef.current = null;
    }
  };

  // Abort a running compute; after an error nothing is running, so go back to the crop directly.
  const cancel = () => {
    if (abortRef.current) abortRef.current.abort();
    else dispatch({ type: 'cancelled' });
  };

  const newPhoto = () => {
    abortRef.current?.abort();
    if (state.source) {
      URL.revokeObjectURL(state.source.url);
      state.source.bitmap.close();
    }
    setOriginal(null);
    dispatch({ type: 'reset' });
  };

  const sharedInfo = shared && effects.find((e) => e.id === shared.effect);
  const sharedLabel =
    !sharedApplied && sharedInfo
      ? `${sharedInfo.label}, ${lookLabel(sharedInfo, shared!.presetId, shared!.basePreset)}`
      : undefined;

  return (
    <main
      className={cn(
        'mx-auto flex w-full flex-col gap-6 px-4 py-6',
        state.stage === 'editor' ? 'max-w-6xl md:py-6' : 'max-w-xl sm:py-10',
      )}
      data-backend={state.backend}
    >
      {state.stage === 'start' && (
        <StartScreen
          examples={deps.examples}
          licencesUrl={deps.licencesUrl}
          onFile={onFile}
          busy={busy}
          error={state.error || undefined}
          noWebGL={noWebGL}
          rendererFailed={rendererFailed}
          sharedLook={sharedLabel}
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
          onRetry={state.source ? process : deps.fixture ? () => setFixtureTry((n) => n + 1) : undefined}
        />
      )}

      <EditorScreen
        hidden={state.stage !== 'editor'}
        effects={effects}
        look={state}
        dispatch={dispatch}
        canvasRef={canvasRef}
        getRenderer={getRenderer}
        bus={bus}
        problem={problem}
        drawn={drawn}
        original={original}
        onChangeCrop={state.source ? () => dispatch({ type: 'changeCrop' }) : undefined}
        onNewPhoto={newPhoto}
      />
    </main>
  );
}
