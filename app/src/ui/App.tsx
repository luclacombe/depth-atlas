// The app (docs/spec/ui.md): home -> crop -> first run -> editor, and the model library. Owns the one engine (created
// on the first photo, bound to one canvas for the session), the session that brings it to what the editor wants,
// drawing (a side effect of state, one frame per change), the address bar, and the photo's bitmap.
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { SubjectMode } from '@/core/engine';
import type { LookInfo } from '@/core/effects';
import { encodeCode, encodeHash, type Recipe } from '@/core/recipe';
import { FieldsMissing, type FieldView } from '@/core/renderer';
import type { CropBox } from '@/core/signals';
import type { Task } from '@/core/signals-api';
import type { Option } from './components/Segmented';
import type { Ask } from './editor/Preview';
import { ReloadNotice } from './ErrorBoundary';
import { errorDetail, errorMessage } from './lib/errors';
import { FINE_POINTER, matches } from './lib/media';
import { loadSaved, storeSaved, type Saved } from './lib/saved';
import { fileName, isEdited } from './look';
import { fromRecipe, recipeFromHash, recipeFromText, toRecipe } from './recipe';
import { Home } from './screens/Home';
import { Session, wantKey, type Download, type PhotoResult, type Status, type Want } from './session';
import { initialState, reducer, sceneOf, type Scene, type State } from './state';
import type { AppDeps, EngineKit } from './types';

const Library = lazy(() => import('./screens/Library'));
// Only Home is in the main chunk (its first paint is what a visitor waits for). The other screens load with the
// engine, which starts when the user picks a photo; none is needed before that.
const cropChunk = () => import('./screens/Crop');
const runChunk = () => import('./screens/FirstRun');
const editorChunk = () => import('./screens/Editor');
const exportChunk = () => import('./editor/ExportDialog');
const Crop = lazy(() => cropChunk().then((m) => ({ default: m.Crop })));
const FirstRun = lazy(() => runChunk().then((m) => ({ default: m.FirstRun })));
const Editor = lazy(() => editorChunk().then((m) => ({ default: m.Editor })));
const ExportDialog = lazy(() => exportChunk().then((m) => ({ default: m.ExportDialog })));

/** A photo that is not ready after this long gets the first-run screen; a cached one opens the editor directly. */
const RUN_AFTER_MS = 1000;
/** The address bar follows the editor this long after the last change (Safari limits replaceState calls). */
const HASH_DEBOUNCE_MS = 400;
const NOTE_MS = 8000;
const MAX_CANVAS = 1024;
const IDLE: Status = { kind: 'idle' };

const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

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

interface Kit {
  engine: ReturnType<EngineKit['createEngine']>;
  session: Session;
  decode: EngineKit['decode'];
}

const isView = (f: State['field']): f is FieldView => f !== 'output' && f !== 'image';

export function App({ deps }: { deps: AppDeps }) {
  const { looks, families, models } = deps;
  const byId = useCallback((id: string) => looks.find((l) => l.id === id)!, [looks]);
  const model = (task: Task) => models.entries.find((e) => e.task === task);
  // Object mode: behind the flag, and only where a fine pointer suggests a desktop (ui.md §3.3).
  const [objectOffered] = useState(() => deps.objectMode && matches(FINE_POINTER));

  /** A scene from a recipe, with object mode falling back to person where it is not offered. */
  const sceneFrom = useCallback(
    (r: Recipe): { scene: Scene; note?: string } => {
      const scene = fromRecipe(r, looks);
      if (scene.subject !== 'object' || objectOffered) return { scene };
      return {
        scene: { ...scene, subject: 'person' },
        note: deps.objectMode
          ? 'Object mode needs a desktop: showing person mode.'
          : 'Object mode is not available yet: showing person mode.',
      };
    },
    [looks, objectOffered, deps.objectMode],
  );
  // A link opens its looks on the user's photo (ui.md §3.4).
  const [boot] = useState(() => {
    const r = recipeFromHash(location.hash);
    return r ? sceneFrom(r) : undefined;
  });
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(deps.start, boot?.scene));
  const [note, setNote] = useState(boot?.note);
  // The home slideshow plays on its own on a fresh visit only (ui.md §2.1): not after a recipe link (it shows the
  // link's look), not under reduced motion, not in an automated browser (the e2e specs, Lighthouse), whose clicks must
  // open the look they expect.
  const [autoplay] = useState(
    () => !boot && !navigator.webdriver && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  // A note says what the app chose for the user; it leaves after a while in the editor, so it never hides the
  // editor's own lines (no subject found) for long.
  useEffect(() => {
    if (note === undefined || state.stage !== 'editor') return;
    const t = setTimeout(() => setNote(undefined), NOTE_MS);
    return () => clearTimeout(t);
  }, [note, state.stage]);

  // ---- engine and session ----
  const [canvas] = useState(() => {
    const c = document.createElement('canvas');
    c.className = 'block size-full'; // fills each CanvasSlot it moves into
    return c;
  });
  const [kit, setKit] = useState<Kit>();
  const [engineError, setEngineError] = useState<unknown>();
  const starting = useRef<Promise<Kit> | undefined>(undefined);
  const declined = useRef<(w: Want, downloads: Download[]) => void>(() => {});
  const ensure = useCallback(() => {
    if (!starting.current)
      void Promise.all([cropChunk(), runChunk(), editorChunk(), exportChunk()]).catch(() => {});
    starting.current ??= deps
      .loadEngine()
      .then((k) => {
        const engine = k.createEngine(canvas);
        const session = new Session(engine, deps.store, looks, (w, ds) => declined.current(w, ds));
        const made = { engine, session, decode: k.decode };
        setKit(made);
        return made;
      })
      .catch((e: unknown) => {
        starting.current = undefined;
        setEngineError(e);
        throw e;
      });
    return starting.current;
  }, [deps, canvas, looks]);
  useEffect(
    () => () => {
      kit?.session.dispose();
      kit?.engine.dispose();
    },
    [kit],
  );
  const subscribe = useCallback((l: () => void) => kit?.session.subscribe(l) ?? (() => {}), [kit]);
  const status = useSyncExternalStore(subscribe, () => kit?.session.status ?? IDLE);

  const want: Want = useMemo(
    () => ({ subject: state.subject, looks: state.b ? [state.a.look, state.b.look] : [state.a.look] }),
    [state.subject, state.a.look, state.b],
  );
  const key = wantKey(want);
  const latest = useRef({ state, want });
  useEffect(() => {
    latest.current = { state, want };
  });

  // The editor asks the session for what it shows; the session does nothing if it is there or on its way.
  useEffect(() => {
    if (kit && state.hasPhoto && state.stage === 'editor') kit.session.update(want);
  }, [kit, want, state.hasPhoto, state.stage]);

  // ---- drawing ----
  /** The looks the canvas last drew (export needs pixels of the current looks). */
  const [drawnFor, setDrawnFor] = useState('');
  const [drawnAt, setDrawnAt] = useState(0);
  const [renderError, setRenderError] = useState<unknown>();
  const lastGood = useRef<Scene | undefined>(undefined);

  /** Renders the scene (and the field shown, over it); false if the engine is not ready for it. */
  const draw = useCallback(
    (withField = true): boolean => {
      const { state: s, want: w } = latest.current;
      if (!kit?.session.readyFor(w)) return false;
      try {
        if (s.b) kit.engine.render2(s.a, s.b, { mode: s.mode, where: s.where, mix: s.mix });
        else kit.engine.render(s.a.look, s.a.params);
        if (withField && isView(s.field)) kit.engine.renderField(s.field);
        lastGood.current = sceneOf(s);
        setDrawnFor(wantKey(w));
        if (s.b) setDrawnAt((n) => n + 1);
        setRenderError(undefined);
        return true;
      } catch (e) {
        // One path for a context loss: the groups are gone, so prepare again, then this effect draws again.
        if (e instanceof FieldsMissing) kit.session.invalidate();
        else setRenderError(e);
        return false;
      }
    },
    [kit],
  );
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // Rendering is a side effect of state: one frame per change (slider drags render every frame).
  useEffect(() => {
    if (state.stage !== 'editor') return;
    const id = requestAnimationFrame(() => draw());
    return () => cancelAnimationFrame(id);
  }, [state.stage, state.a, state.b, state.mode, state.where, state.mix, state.field, status, draw]);

  // The canvas backing follows its CSS size (x devicePixelRatio, at most 1024), then redraws; and after a context
  // restore it draws again (a look with groups then throws FieldsMissing: the one path above).
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (canvas.clientWidth === 0) return; // not on screen
      const target = Math.max(1, Math.min(MAX_CANVAS, Math.round(canvas.clientWidth * devicePixelRatio)));
      if (canvas.width !== target || canvas.height !== target) {
        canvas.width = canvas.height = target;
        drawRef.current();
      }
    });
    ro.observe(canvas);
    const restored = () => requestAnimationFrame(() => drawRef.current());
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      ro.disconnect();
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, [canvas]);

  // A field tab whose group this photo has not computed falls back to the look.
  const views = kit && state.hasPhoto ? kit.engine.fieldViews() : [];
  const fieldGone = isView(state.field) && status.kind === 'ready' && !views.includes(state.field);
  useEffect(() => {
    if (fieldGone) dispatch({ type: 'field', field: 'output' });
  }, [fieldGone]);

  // ---- the address bar follows the editor ----
  useEffect(() => {
    if (state.stage !== 'editor') return;
    const t = setTimeout(() => {
      const hash = `#${encodeHash(toRecipe(sceneOf(state)))}`;
      if (location.hash !== hash) history.replaceState(null, '', hash);
    }, HASH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [state]);

  // ---- downloads: what each look and object mode would fetch first (the ↓ marks) ----
  const [needs, setNeeds] = useState<ReadonlySet<string>>(new Set());
  const [objectDownload, setObjectDownload] = useState<Download>();
  const ready = status.kind === 'ready';
  useEffect(() => {
    if (!kit || !state.hasPhoto) return;
    let alive = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const rs = await Promise.all(looks.map((l) => kit.engine.readiness({ look: l.id })));
        const object = objectOffered ? (await kit.engine.readiness({ subject: 'object' })).downloads : [];
        if (!alive) return;
        setNeeds(new Set(looks.filter((_, i) => rs[i].downloads.length > 0).map((l) => l.id)));
        setObjectDownload(object.find((d) => d.optional));
      } catch {
        // only the marks: the look's own job reports the same error when it is picked
      }
    };
    void check();
    // the store reports every chunk of a download: check once things settle
    const off = deps.store.onChange(() => {
      clearTimeout(t);
      t = setTimeout(check, 300);
    });
    return () => {
      alive = false;
      off();
      clearTimeout(t);
    };
  }, [kit, state.hasPhoto, ready, looks, objectOffered, deps.store]);

  // ---- the download question ----
  const ask: Ask | undefined = useMemo(() => {
    if (status.kind !== 'confirm') return undefined;
    const entry = (id: string) => models.entries.find((e) => e.id === id);
    return {
      downloads: status.downloads.map((d) => ({ ...d, licence: entry(d.model)?.licence.spdx ?? '' })),
      object: status.downloads.some((d) => entry(d.model)?.task === 'mask-object'),
    };
  }, [status, models.entries]);
  // No to a download: object mode falls back to person (ui.md §3.3); a look goes back to what was drawn before.
  useEffect(() => {
    declined.current = (w, downloads) => {
      const s = latest.current.state;
      const objectModel = model('mask-object')?.id;
      if (w.subject === 'object' && downloads.some((d) => d.model === objectModel)) {
        dispatch({ type: 'scene', scene: { ...sceneOf(s), subject: 'person' } });
        setNote('Object mode not downloaded: showing person mode.');
        return;
      }
      // what was drawn last was ready; before any drawing (a link's look), the start look, which needs no download
      dispatch({
        type: 'scene',
        scene: lastGood.current ?? { ...sceneOf(initialState(deps.start)), subject: s.subject },
      });
      setNote(`Not downloaded: showing ${lastGood.current ? 'the previous' : 'the start'} look.`);
    };
  });

  // ---- the photo ----
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<unknown>();
  const [running, setRunning] = useState<{ bitmap: ImageBitmap; crop: CropBox }>();
  const [original, setOriginal] = useState<Uint8ClampedArray>();
  const fileInput = useRef<HTMLInputElement>(null);
  /** The bitmap the engine holds: never closed until a later photo is in (bitmap ownership, engine.md §5). */
  const held = useRef<ImageBitmap | undefined>(undefined);

  /** Close a bitmap nobody needs: neither the engine's photo nor the cropper's source. */
  const release = (bitmap: ImageBitmap | undefined) => {
    if (bitmap && bitmap !== held.current && bitmap !== latest.current.state.source?.bitmap) bitmap.close();
  };

  const follow = async (k: Kit, bitmap: ImageBitmap, job: Promise<PhotoResult>) => {
    let settled = false;
    const t = setTimeout(() => !settled && dispatch({ type: 'go', stage: 'run' }), RUN_AFTER_MS);
    const result = await job;
    settled = true;
    clearTimeout(t);
    setOpening(false);
    if (result === 'ready' || result === 'confirm') {
      const before = held.current;
      held.current = bitmap;
      if (before !== bitmap) release(before);
      setOriginal(k.engine.original());
      // From the first-run screen the editor opens when it has shown the look (onDone); a question opens it now.
      if (latest.current.state.stage !== 'run' || result === 'confirm') dispatch({ type: 'photoReady' });
    } else if (result === 'failed') dispatch({ type: 'go', stage: 'run' }); // the error, with Retry
  };

  const openPhoto = async (bitmap: ImageBitmap, crop: CropBox) => {
    setOpening(true);
    setNote(undefined);
    setRenderError(undefined);
    try {
      const k = await ensure();
      setRunning({ bitmap, crop });
      setDrawnFor('');
      await follow(k, bitmap, k.session.photo(bitmap, crop, latest.current.want));
    } catch {
      setOpening(false); // the engine could not start: Home shows why
    }
  };

  const fileSeq = useRef(0);
  /** The cropper's image as of the last file: two quick files both see the first one before React renders. */
  const lastSource = useRef<State['source']>(undefined);
  const onFile = async (file: File) => {
    const n = ++fileSeq.current;
    setOpenError(undefined);
    setOpening(true);
    try {
      const k = await ensure();
      const bitmap = await k.decode(file);
      let url: string;
      try {
        url = await bitmapUrl(bitmap);
      } catch (e) {
        bitmap.close();
        throw e;
      }
      if (n !== fileSeq.current) {
        // a newer file was dropped meanwhile: it wins
        bitmap.close();
        URL.revokeObjectURL(url);
        return;
      }
      const old = lastSource.current ?? latest.current.state.source;
      lastSource.current = { bitmap, url };
      dispatch({ type: 'loaded', source: lastSource.current, crop: topCentred(bitmap.width, bitmap.height) });
      if (old) {
        URL.revokeObjectURL(old.url);
        if (old.bitmap !== held.current) old.bitmap.close();
      }
    } catch (e) {
      if (n === fileSeq.current) setOpenError(e);
    } finally {
      if (n === fileSeq.current) setOpening(false);
    }
  };
  const onFileRef = useRef(onFile);
  useEffect(() => {
    onFileRef.current = onFile;
  });

  const open = () => {
    setOpenError(undefined);
    if (deps.fixture) {
      setOpening(true);
      void deps.fixture().then(({ bitmap, crop }) => openPhoto(bitmap, crop), setOpenError);
      return;
    }
    fileInput.current?.click();
    void ensure().catch(() => {}); // start loading the engine's code while the user picks
  };

  // Drop or paste a photo anywhere on home (it opens with the look on screen there) or in the editor.
  const onScreen = useRef<LookInfo>(undefined);
  const showLook = useCallback((l: LookInfo) => void (onScreen.current = l), []);
  useEffect(() => {
    const take = (files?: FileList | null) => {
      const stage = latest.current.state.stage;
      const f = files && [...files].find((x) => x.type.startsWith('image/'));
      if (!f || (stage !== 'home' && stage !== 'editor')) return;
      if (stage === 'home' && onScreen.current)
        dispatch({ type: 'pickLook', info: onScreen.current, layer: 'a' });
      void onFileRef.current(f);
    };
    const paste = (e: ClipboardEvent) => take(e.clipboardData?.files);
    const over = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      take(e.dataTransfer.files);
    };
    document.addEventListener('paste', paste);
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('paste', paste);
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
    };
  }, []);

  // ---- recipes ----
  const [saved, setSaved] = useState(loadSaved);
  const applyRecipe = (r: Recipe) => {
    const { scene, note: n } = sceneFrom(r);
    dispatch({ type: 'scene', scene });
    setNote(n);
  };
  const keep = (list: Saved[]) => {
    if (storeSaved(list)) setSaved({ available: true, list });
  };

  // ---- labels ----
  const a = byId(state.a.look);
  const b = state.b && byId(state.b.look);
  const edited = isEdited(a, state.a.preset, state.a.params);
  const presetLabel = edited ? 'custom' : a.presets.find((p) => p.id === state.a.preset)?.label;
  const title = b ? `${a.label} + ${b.label}` : `${a.label}, ${presetLabel}`;
  const depthModel = model('depth')?.label ?? 'depth';
  const caption = useMemo(() => {
    const mask =
      state.subject === 'scene'
        ? 'none (scene: m = 1)'
        : (model(state.subject === 'object' ? 'mask-object' : 'mask-person')?.label ?? '');
    const sources: Record<State['field'], string> = {
      output: b ? `${title}, ${state.mode}` : title,
      image: 'the crop',
      depth: depthModel,
      eq: `rank-equalised depth (${depthModel})`,
      mask,
      normals: `gradient of depth (${depthModel})`,
      edges: model('edges')?.label ?? '',
      dino: `${model('features')?.label ?? ''}, first three PCA components`,
      spectrum: 'FFT magnitude of the photo',
    };
    return `${state.field}: ${sources[state.field]}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.field, state.subject, state.mode, title, b, depthModel]);
  const subjects: Option<SubjectMode>[] = [
    { value: 'person', label: 'Person', title: `${model('mask-person')?.label}: a person mask` },
    { value: 'scene', label: 'Whole photo', title: 'No mask: the whole frame (m = 1)' },
    ...(objectOffered
      ? [
          {
            value: 'object' as const,
            label: objectDownload ? 'Main object ↓' : 'Main object',
            title: objectDownload
              ? `${objectDownload.label}, ${mb(objectDownload.bytes)} download (desktop only)`
              : `${model('mask-object')?.label}: the main object`,
          },
        ]
      : []),
  ];

  const [exporting, setExporting] = useState(false);
  const drawn = drawnFor === key && kit?.session.readyFor(want) === true;
  const exportName = b ? `depth-atlas-${a.id}-${b.id}.png` : fileName(a.id, state.a.preset, edited);

  const engineNotice =
    engineError === undefined ? undefined : (engineError as Error)?.name === 'WebGL2Unavailable' ? (
      <p role="alert" className="rounded-[4px] border border-destructive/60 p-3 text-[13px]">
        This browser cannot draw the looks: it has no WebGL2. A recent Chrome, Edge, Firefox or Safari can.
      </p>
    ) : (
      <ReloadNotice title="Depth Atlas could not start." detail={errorDetail(engineError)} />
    );
  const homeNotice =
    engineNotice ??
    (openError !== undefined && (
      <p role="alert" className="text-[13px] text-destructive">
        {errorMessage(openError)}
      </p>
    ));
  const goEditor = state.hasPhoto ? () => dispatch({ type: 'go', stage: 'editor' }) : undefined;

  return (
    <div className="min-h-dvh" data-backend={kit?.session.backend}>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        aria-label="Choose a photo"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onFile(f);
        }}
      />
      {state.stage === 'home' && (
        <Home
          looks={looks}
          families={families}
          start={a}
          onOpen={(info) => {
            // the look on screen or the tile's (a recipe link's own look keeps its params: picking it again is a
            // no-op); with a photo already open, straight back to it
            dispatch({ type: 'pickLook', info, layer: 'a' });
            if (goEditor) goEditor();
            else open();
          }}
          onShow={showLook}
          onModels={() => dispatch({ type: 'go', stage: 'library' })}
          onEditor={goEditor}
          assets={deps.assets}
          models={{
            depth: depthModel,
            edges: model('edges')?.label ?? 'edges',
            features: model('features')?.label ?? 'features',
          }}
          autoplay={autoplay && !state.hasPhoto}
          licencesUrl={deps.licencesUrl}
          notice={homeNotice || undefined}
          linkNote={boot && !state.hasPhoto ? `This link opens ${title} on your photo.` : undefined}
          busy={opening}
        />
      )}
      <Suspense fallback={null}>
        {state.stage === 'crop' && state.source && state.crop && (
          <Crop
            imageUrl={state.source.url}
            imageSize={{ width: state.source.bitmap.width, height: state.source.bitmap.height }}
            initial={state.crop}
            onChange={(crop) => dispatch({ type: 'cropChanged', crop })}
            onContinue={() => void openPhoto(state.source!.bitmap, state.crop!)}
            onBack={() => dispatch({ type: 'go', stage: state.hasPhoto ? 'editor' : 'home' })}
            busy={opening}
          />
        )}
        {state.stage === 'run' && kit && (
          <FirstRun
            canvas={canvas}
            engine={kit.engine}
            status={status}
            photo={running}
            wasm={kit.session.backend === 'wasm'}
            drawLook={() => void draw(false)}
            onDone={() => dispatch({ type: 'photoReady' })}
            onCancel={() => {
              kit.session.cancel();
              setOpening(false);
              dispatch({ type: 'go', stage: state.source ? 'crop' : 'home' });
            }}
            onRetry={() => {
              const job = kit.session.retry();
              if (job && running) void follow(kit, running.bitmap, job);
            }}
          />
        )}
        {state.stage === 'editor' && kit && (
          <Editor
            state={state}
            dispatch={dispatch}
            looks={looks}
            families={families}
            engine={kit.engine}
            canvas={canvas}
            status={status}
            ask={ask}
            onAnswer={(yes) => kit.session.confirm(yes)}
            onRetry={() => void kit.session.retry()}
            views={views}
            caption={caption}
            original={original}
            drawn={drawn}
            drawnAt={drawnAt}
            note={
              note ??
              (openError !== undefined ? errorMessage(openError) : undefined) ??
              (renderError === undefined ? undefined : errorMessage(renderError))
            }
            subjectFound={kit.session.subjectFound}
            subjects={subjects}
            needs={needs}
            saved={saved.list}
            onSaved={(s) => {
              const r = recipeFromText(s.code).recipe;
              if (r) applyRecipe(r);
            }}
            onRemoveSaved={(s) => keep(saved.list.filter((x) => x.name !== s.name))}
            onSave={
              saved.available
                ? (name) =>
                    keep([
                      ...saved.list.filter((x) => x.name !== name),
                      { name, code: encodeCode(toRecipe(sceneOf(state))) },
                    ])
                : undefined
            }
            recipe={toRecipe(sceneOf(state))}
            onApplyRecipe={applyRecipe}
            onExport={() => setExporting(true)}
            onHome={() => dispatch({ type: 'go', stage: 'home' })}
            onNewPhoto={open}
            onChangeCrop={state.source ? () => dispatch({ type: 'go', stage: 'crop' }) : undefined}
            assets={deps.assets}
          />
        )}
        {state.stage === 'library' && (
          <Library
            store={deps.store}
            models={models}
            assets={deps.assets}
            onBack={() => dispatch({ type: 'go', stage: state.back })}
          />
        )}
      </Suspense>
      {/* its own boundary: the dialog's chunk arriving never blanks the screen under it */}
      <Suspense fallback={null}>
        {kit && (
          <ExportDialog
            open={exporting}
            onOpenChange={setExporting}
            engine={kit.engine}
            suggestedName={exportName}
            lookLabel={title}
          />
        )}
      </Suspense>
    </div>
  );
}
