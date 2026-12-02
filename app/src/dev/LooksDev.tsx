// ?dev=looks (docs/spec/engine.md §5.1): the test bench for every look, on the engine. Plain on purpose: it is how
// the owner tries looks on a phone before the redesigned UI exists, not a UI design. Besides composing its engine it
// uses only CreateEngine, LOOKS, FAMILIES, the params helpers, the store and the catalogue, which shows those are
// enough for a UI.
//   ?dev=looks&fixture=a|b|c a fixture's stored signals (dev server only), through engine/fixture-signals.ts
//   ?dev=looks               a photo of your own: signals v2 and the browser model store, with download and delete
//                            buttons for the catalogue's models
//   &backend=webgpu|wasm     force the signals backend (skips WebGPU detection)
// M8: the field views a photo has (§4.4) and a compose of two looks (§6.5).
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  SUBJECT_MODES,
  type Engine,
  type EngineDeps,
  type EngineProgress,
  type SubjectMode,
} from '@/core/engine';
import type { FieldGroup } from '@/core/renderer';
import type { LookId, LookInfo, Param, ParamValue } from '@/core/effects';
import type { ModelState, ModelStore, VariantRef } from '@/core/models';
import { isActive, resolveParams } from '@/core/params';
import {
  BLEND_MODES,
  BLEND_WHERE,
  FIELD_VIEWS,
  FieldsMissing,
  type Blend,
  type FieldView,
  type Layer,
  type Params,
} from '@/core/renderer';
import { Cancelled } from '@/core/signals-api';
import { createEngine } from '@/engine/engine';
import { createFixtureSignals, fixtureStore } from '@/engine/fixture-signals';
import { detectDevice, type Backend, type Device } from '@/engine/models';
import { FAMILIES, LOOKS } from '@/effects/meta';
import { defaultStore } from '@/models';
import { CATALOGUE, pickVariant } from '@/models/catalogue';
import { createRenderer } from '@/render/renderer';
import { createSignalsApi, decode, defaultCrop } from '@/signals';

const FIXTURES = ['a', 'b', 'c'];
const SUBJECT_LABELS: Record<SubjectMode, string> = {
  person: 'Person',
  scene: 'Whole scene',
  object: 'Object',
};

type Shown = FieldView | 'output';
interface Compose {
  b: Layer;
  preset: string; // B's preset
  blend: Blend;
}
interface Want {
  look: LookId;
  params: Params;
  subject: SubjectMode;
  view: Shown;
  compose?: Compose; // on when set
}

const START: Want = { look: LOOKS[0].id, params: resolveParams(LOOKS[0]), subject: 'person', view: 'output' };
const COMPOSE_START: Compose = {
  b: { look: LOOKS[1].id, params: resolveParams(LOOKS[1]) },
  preset: LOOKS[1].presets[0].id,
  blend: { mode: 'chroma', where: 'subject', mix: 1 },
};
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
const info = (id: LookId) => LOOKS.find((l) => l.id === id)!;

/** Wall time per engine step, from its start and done events. */
function stepTimer() {
  const started = new Map<string, number>();
  return {
    start: (step: string) => void started.set(step, performance.now()),
    ms: (step: string) => {
      const t = started.get(step);
      return t === undefined ? '?' : String(Math.round(performance.now() - t));
    },
  };
}

interface Status {
  state: 'idle' | 'busy' | 'ready' | 'error';
  text: string;
  look?: LookId; // the look on the canvas once ready (A of a compose)
  view?: Shown;
}

const query = () => new URLSearchParams(location.search);

function fixtureFromUrl(): string | undefined {
  const f = query().get('fixture');
  return import.meta.env.DEV && f && FIXTURES.includes(f) ? f : undefined;
}

function backendFromUrl(): Backend | undefined {
  const b = query().get('backend');
  return b === 'webgpu' || b === 'wasm' ? b : undefined;
}

/** Real photos: the browser model store and the device the engine and the model list assume. */
interface Real {
  store: ModelStore;
  device: Promise<Device>;
}

function openReal(backend: Backend | undefined): Real {
  // A forced backend on the signals facade is passed to the engine too, so readiness sizes the right variants (§5).
  const device = detectDevice().then((d) =>
    backend ? { backend, shaderF16: backend === 'webgpu' && d.shaderF16 } : d,
  );
  return { store: defaultStore(), device };
}

type BaseStep = (e: Engine, signal: AbortSignal) => Promise<{ subjectFound: boolean }>;

/** Test hook for tests/engine (dev builds only): the engine itself, and a way to make a look read field groups
 * before any look that reads one exists (the renderer reads the same LookInfo object, as ?parity=1 does). */
interface LooksDevApi {
  readonly engine: Engine | undefined;
  requireFields(look: LookId, groups: FieldGroup[]): void;
  /** toBitmap(1024, layer) as a base64 PNG. */
  png(layer?: 'a' | 'b'): Promise<string>;
}
declare global {
  interface Window {
    __looksDev?: LooksDevApi;
  }
}

async function bitmapPng(bmp: ImageBitmap): Promise<string> {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export default function LooksDev() {
  const [fixture] = useState(fixtureFromUrl);
  const [backend] = useState(backendFromUrl);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tiles = { a: useRef<HTMLCanvasElement>(null), b: useRef<HTMLCanvasElement>(null) };
  const engine = useRef<Engine>(undefined);
  const [real] = useState(() => (fixture ? undefined : openReal(backend)));
  // What the user last asked for, read by async steps when they finish (state would be stale in their closures).
  const want = useRef<Want>(START);
  const op = useRef<AbortController>(undefined); // the running action
  const hasPhoto = useRef(false);
  const readinessCall = useRef(0);
  const filePick = useRef(0);
  const [timer] = useState(stepTimer);

  const [look, setLook] = useState<LookInfo>(LOOKS[0]);
  const [params, setParams] = useState<Params>(START.params);
  const [subject, setSubject] = useState<SubjectMode>(START.subject);
  const [compose, setCompose] = useState<Compose | undefined>();
  const [status, setStatus] = useState<Status>({ state: 'idle', text: 'no photo' });
  const [readiness, setReadiness] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [backendUsed, setBackendUsed] = useState('');
  const [views, setViews] = useState<FieldView[]>([]);

  function progress(p: EngineProgress) {
    if (p.stage === 'backend') return setBackendUsed(p.backend);
    if (p.stage === 'download')
      return setStatus({ state: 'busy', text: `downloading ${p.model} ${mb(p.loaded)} / ${mb(p.total)} MB` });
    const step = p.stage === 'fields' ? `fields ${p.group}` : p.stage;
    if (!p.done) return timer.start(step);
    setSteps((s) => [...s, `${step}: ${timer.ms(step)} ms`]);
  }

  /**
   * One user action: a new photo or mode if given, then the wanted look (and B of a compose) prepared and drawn.
   * A newer action detaches this one; the engine still finishes what it started, so nothing is left half done.
   */
  async function act(text: string, base?: BaseStep, retried = false) {
    const e = engine.current;
    if (!e || (!base && !hasPhoto.current)) return;
    op.current?.abort();
    const ac = (op.current = new AbortController());
    setStatus({ state: 'busy', text });
    try {
      if (base) {
        setSteps([]);
        const { subjectFound } = await base(e, ac.signal);
        if (!subjectFound) setSteps((s) => [...s, 'no subject found: the whole frame is the subject']);
        setStatus({ state: 'busy', text: `preparing ${want.current.look}` });
      }
      await e.prepare(want.current.look, progress, ac.signal);
      const b = want.current.compose?.b.look;
      if (b) await e.prepare(b, progress, ac.signal);
      draw(e, retried);
    } catch (err) {
      if (!(err instanceof Cancelled) && !ac.signal.aborted)
        setStatus({ state: 'error', text: errorText(err) });
    }
    if (!ac.signal.aborted) void updateReadiness(); // also after a failure: it names what is missing
  }

  /** The wanted look or compose into the render target, then the wanted field view over it on the canvas. */
  function draw(e: Engine, retried = false) {
    const w = want.current;
    try {
      if (w.compose) e.render2({ look: w.look, params: w.params }, w.compose.b, w.compose.blend);
      else e.render(w.look, w.params);
      // a view whose group this photo has not computed draws nothing: the look stays (§4.4)
      const view = w.view !== 'output' && e.renderField(w.view) ? w.view : 'output';
      const text = w.compose ? `${w.look} + ${w.compose.b.look}` : w.look;
      setStatus({ state: 'ready', text: `ready: ${text}`, look: w.look, view });
      setViews(e.fieldViews());
      if (w.compose) void drawTiles(e);
    } catch (err) {
      // Context loss: prepare brings the groups back from cached outputs (once, so a broken renderer cannot loop).
      if (err instanceof FieldsMissing && !retried) void act(`restoring ${w.look}`, undefined, true);
      else setStatus({ state: 'error', text: errorText(err) });
    }
  }

  /** A and B of the compose, small, beside the canvas. */
  async function drawTiles(e: Engine) {
    try {
      // both asked at once: toBitmap reads the pixels when called, so A and B come from the same render2
      const bitmaps = await Promise.all([e.toBitmap(160, 'a'), e.toBitmap(160, 'b')]);
      (['a', 'b'] as const).forEach((k, i) => {
        const ctx = tiles[k].current?.getContext('bitmaprenderer');
        if (ctx) ctx.transferFromImageBitmap(bitmaps[i]);
        else bitmaps[i].close(); // compose was turned off meanwhile
      });
    } catch {
      // a newer render that is not a compose: the tiles are hidden anyway
    }
  }

  /** The readiness line for the wanted look and mode, unless a newer call has started meanwhile. */
  async function updateReadiness() {
    const e = engine.current;
    if (!e) return;
    const call = ++readinessCall.current;
    try {
      const w = want.current;
      const looks = w.compose ? [w.look, w.compose.b.look] : [w.look];
      const all = await Promise.all(looks.map((l) => e.readiness({ look: l, subject: w.subject })));
      if (call !== readinessCall.current) return;
      const needs = new Map(all.flatMap((r) => r.downloads).map((d) => [d.model, d]));
      const text = [...needs.values()].map(
        (d) => `${d.label}, ${mb(d.bytes)} MB${d.optional ? ' (optional)' : ''}`,
      );
      setReadiness(
        text.length
          ? `needs ${text.join('; ')}`
          : all.every((r) => r.ready)
            ? 'ready'
            : 'nothing to download',
      );
    } catch (err) {
      if (call === readinessCall.current) setReadiness(errorText(err));
    }
  }

  function openPhoto(what: string, bitmap: ImageBitmap, crop: { x: number; y: number; size: number }) {
    hasPhoto.current = true;
    // Not closed when this action ends: a detached setPhoto still crops from it.
    void act(`loading ${what}`, (e, signal) =>
      e.setPhoto(bitmap, crop, want.current.subject, progress, signal),
    );
  }

  async function openFile(file: File | undefined) {
    const e = engine.current;
    if (!file || !e) return;
    const pick = ++filePick.current;
    try {
      const bmp = await decode(file);
      if (pick !== filePick.current) return bmp.close(); // a newer file was picked while this one decoded
      openPhoto(file.name, bmp, defaultCrop(bmp.width, bmp.height));
    } catch (err) {
      setStatus({ state: 'error', text: errorText(err) });
    }
  }

  useEffect(() => {
    const signals = real ? createSignalsApi({ backend, store: real.store }) : undefined;
    const deps: EngineDeps = signals
      ? { signals, store: real!.store, createRenderer }
      : { signals: createFixtureSignals(fixture!), store: fixtureStore, createRenderer };
    // no WebGL2: throws to the error boundary
    const e = createEngine(canvas.current!, deps, real ? { device: () => real.device } : {});
    engine.current = e;
    if (import.meta.env.DEV)
      window.__looksDev = {
        get engine() {
          return engine.current;
        },
        requireFields: (id, groups) => void (info(id).fields = groups),
        png: async (layer) => bitmapPng(await e.toBitmap(1024, layer)),
      };
    // Fixture signals ignore the photo and the crop: the fixture is both. Guarded for StrictMode's second mount.
    if (fixture)
      void createImageBitmap(new ImageData(1, 1)).then((bmp) =>
        engine.current === e ? openPhoto(`fixture ${fixture}`, bmp, { x: 0, y: 0, size: 1 }) : bmp.close(),
      );
    else void updateReadiness();
    return () => {
      op.current?.abort();
      e.dispose();
      signals?.dispose();
      engine.current = undefined;
      delete window.__looksDev;
    };
    // once per page load: the source comes from the URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickLook(next: LookInfo, preset?: string) {
    const p = resolveParams(next, preset);
    want.current = { ...want.current, look: next.id, params: p };
    setLook(next);
    setParams(p);
    void act(`preparing ${next.id}`);
  }

  function pickSubject(s: SubjectMode) {
    want.current = { ...want.current, subject: s };
    setSubject(s);
    void act(`switching to ${SUBJECT_LABELS[s]}`, (e, signal) => e.setSubject(s, progress, signal));
  }

  function setParam(id: string, value: ParamValue) {
    const p = { ...want.current.params, [id]: value };
    want.current = { ...want.current, params: p };
    setParams(p);
    if (engine.current && status.state === 'ready' && status.look === look.id) draw(engine.current);
  }

  function pickView(view: Shown) {
    want.current = { ...want.current, view };
    if (engine.current && status.state === 'ready') draw(engine.current);
  }

  /** Compose on or off, or a change of B or the blend. A new B is prepared; a blend change only redraws. */
  function changeCompose(next: Compose | undefined) {
    const newLook = next && next.b.look !== want.current.compose?.b.look;
    want.current = { ...want.current, compose: next };
    setCompose(next);
    if (newLook || !next) void act(next ? `preparing ${next.b.look}` : `preparing ${want.current.look}`);
    else if (engine.current && status.state === 'ready') draw(engine.current);
  }

  const shown = status.state === 'ready' ? (status.view ?? 'output') : undefined;
  return (
    <main data-testid="looks-dev" className="mx-auto flex max-w-5xl flex-col gap-3 p-4 text-sm">
      <h1 className="text-lg font-semibold">Looks</h1>
      <p>
        Source:{' '}
        {import.meta.env.DEV &&
          FIXTURES.map((f) => (
            <a key={f} className="mr-2 underline" href={`?dev=looks&fixture=${f}`}>
              fixture {f}
            </a>
          ))}
        <input
          type="file"
          accept="image/*"
          aria-label="Your photo"
          disabled={!!fixture}
          onChange={(ev) => void openFile(ev.target.files?.[0])}
        />
        {fixture && <a href="?dev=looks"> (your own photo: open the page without a fixture)</a>}
      </p>
      <fieldset className="flex gap-3">
        <legend>Subject</legend>
        {SUBJECT_MODES.map((s) => (
          <label key={s}>
            <input type="radio" name="subject" checked={subject === s} onChange={() => pickSubject(s)} />{' '}
            {SUBJECT_LABELS[s]}
          </label>
        ))}
      </fieldset>
      <p
        data-testid="status"
        data-state={status.state}
        data-look={status.look ?? ''}
        data-view={status.view ?? ''}
      >
        {status.text}
        {backendUsed && ` (backend ${backendUsed})`}
      </p>
      <p data-testid="readiness">Readiness: {readiness || '…'}</p>
      {real && <ModelList store={real.store} device={real.device} onChange={() => void updateReadiness()} />}

      <nav data-testid="views" className="flex flex-wrap gap-1">
        <b>Field:</b>
        {(['output', ...FIELD_VIEWS] as const).map((v) => (
          <button
            key={v}
            data-view={v}
            className="rounded border px-2 disabled:opacity-40 aria-pressed:bg-muted"
            aria-pressed={shown === v}
            disabled={v !== 'output' && !views.includes(v)}
            onClick={() => pickView(v)}
          >
            {v}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap gap-4">
        <canvas
          ref={canvas}
          width={512}
          height={512}
          className="aspect-square w-full max-w-[512px] shrink-0 self-start border"
        />
        <div className="flex min-w-64 flex-1 flex-col gap-2">
          <nav data-testid="looks" className="flex flex-col gap-1">
            {FAMILIES.map((f) => {
              const looks = LOOKS.filter((l) => l.family === f.id);
              return (
                looks.length > 0 && (
                  <div key={f.id}>
                    <b>{f.label}:</b>{' '}
                    {looks.map((l) => (
                      <button
                        key={l.id}
                        data-look={l.id}
                        className="mr-1 rounded border px-2 aria-pressed:bg-muted"
                        aria-pressed={l.id === look.id}
                        onClick={() => pickLook(l)}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                )
              );
            })}
          </nav>
          <div>
            <b>Presets:</b>{' '}
            {look.presets.map((p) => (
              <button key={p.id} className="mr-1 rounded border px-2" onClick={() => pickLook(look, p.id)}>
                {p.label}
              </button>
            ))}
          </div>
          {look.params
            .filter((p) => isActive(look, p, params, subject))
            .map((p) => (
              <ParamInput key={p.id} param={p} value={params[p.id]} onChange={(v) => setParam(p.id, v)} />
            ))}
          <ComposeControls value={compose} onChange={changeCompose} tiles={tiles} />
        </div>
      </div>
      <pre data-testid="steps" className="text-xs text-muted-foreground">
        {steps.join('\n')}
      </pre>
    </main>
  );
}

/** Look B, its preset and the blend (C = lerp(A, X, α·m), §6.5), with A and B shown small once drawn. */
function ComposeControls({
  value,
  onChange,
  tiles,
}: {
  value: Compose | undefined;
  onChange: (c: Compose | undefined) => void;
  tiles: Record<'a' | 'b', RefObject<HTMLCanvasElement | null>>;
}) {
  const c = value ?? COMPOSE_START;
  const withB = (look: LookId, preset: string): Compose => ({
    ...c,
    b: { look, params: resolveParams(info(look), preset) },
    preset,
  });
  return (
    <fieldset data-testid="compose" className="flex flex-col gap-1 border p-2">
      <legend>
        <label>
          <input
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked ? c : undefined)}
          />{' '}
          Compose with look B
        </label>
      </legend>
      {value && (
        <>
          <label>
            B{' '}
            <select
              aria-label="Look B"
              value={c.b.look}
              onChange={(e) => onChange(withB(e.target.value, info(e.target.value).presets[0].id))}
            >
              {LOOKS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>{' '}
            <select
              aria-label="Preset B"
              value={c.preset}
              onChange={(e) => onChange(withB(c.b.look, e.target.value))}
            >
              {info(c.b.look).presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            B gives{' '}
            <select
              aria-label="Blend mode"
              value={c.blend.mode}
              onChange={(e) =>
                onChange({ ...c, blend: { ...c.blend, mode: e.target.value as Blend['mode'] } })
              }
            >
              {BLEND_MODES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>{' '}
            where{' '}
            <select
              aria-label="Blend where"
              value={c.blend.where}
              onChange={(e) =>
                onChange({ ...c, blend: { ...c.blend, where: e.target.value as Blend['where'] } })
              }
            >
              {BLEND_WHERE.map((w) => (
                <option key={w}>{w}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            α
            <input
              type="range"
              aria-label="Mix"
              min={0}
              max={1}
              step={0.05}
              value={c.blend.mix}
              onChange={(e) => onChange({ ...c, blend: { ...c.blend, mix: Number(e.target.value) } })}
            />
            {c.blend.mix}
          </label>
          <div className="flex gap-2">
            {(['a', 'b'] as const).map((k) => (
              <canvas
                key={k}
                ref={tiles[k]}
                width={160}
                height={160}
                aria-label={`Layer ${k.toUpperCase()}`}
                className="border"
              />
            ))}
          </div>
        </>
      )}
    </fieldset>
  );
}

interface ModelRow {
  id: string;
  label: string;
  optional: boolean;
  ref: VariantRef;
  bytes: number;
  state: ModelState;
}

const stateText = (s: ModelState) =>
  s.kind === 'downloading'
    ? `downloading ${mb(s.loaded)} / ${mb(s.total)} MB`
    : s.kind === 'failed'
      ? `failed (${s.reason})`
      : s.kind;

/** Every catalogue model with its state on this device, and download and delete buttons (§7.2, plain on purpose). */
function ModelList({
  store,
  device,
  onChange,
}: {
  store: ModelStore;
  device: Promise<Device>;
  onChange: () => void;
}) {
  const [rows, setRows] = useState<ModelRow[]>([]);
  const [used, setUsed] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    async function refresh() {
      const d = await device;
      const next = await Promise.all(
        CATALOGUE.map(async (m) => {
          // no WebGPU variant (birefnet-lite without shader-f16): the object worker runs the WASM one
          const variant = pickVariant(m, d.backend, d.shaderF16) ?? pickVariant(m, 'wasm', false) ?? 0;
          const ref = { model: m.id, variant };
          const state = await store.state(ref);
          return {
            id: m.id,
            label: m.label,
            optional: m.tier === 'web-optional',
            ref,
            bytes: m.variants[variant].file.bytes,
            state,
          };
        }),
      );
      const bytes = await store.usedBytes();
      if (!live) return;
      setRows(next);
      setUsed(bytes);
    }
    // The store emits on every downloaded chunk: refreshes run one at a time (so an older snapshot can never land
    // after a newer one) and changes that arrive meanwhile fold into one more pass.
    let running = false;
    let again = false;
    function schedule() {
      if (running) return void (again = true);
      running = true;
      void (async () => {
        do {
          again = false;
          await refresh();
        } while (again && live);
        if (live) onChange();
      })()
        .catch((e: unknown) => live && setError(errorText(e)))
        .finally(() => (running = false));
    }
    schedule();
    const off = store.onChange(schedule);
    return () => {
      live = false;
      off();
    };
    // onChange is the page's readiness refresh: re-subscribing for each new closure would gain nothing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, device]);

  const run = (p: Promise<unknown>) =>
    void p.then(
      () => setError(''),
      (e: unknown) => setError(errorText(e)),
    );
  return (
    <section data-testid="models">
      <b>Models</b> (in this browser: {mb(used)} MB){error && <span role="alert"> {error}</span>}
      <ul>
        {rows.map((r) => (
          <li key={r.id} data-model={r.id}>
            {r.label}, {mb(r.bytes)} MB{r.optional ? ' (optional)' : ''}:{' '}
            <span data-testid={`state-${r.id}`}>{stateText(r.state)}</span>{' '}
            <button
              className="rounded border px-2"
              disabled={r.state.kind === 'ready' || r.state.kind === 'downloading'}
              onClick={() => run(store.download(r.ref, () => {}))}
            >
              Download
            </button>{' '}
            <button
              className="rounded border px-2"
              disabled={r.state.kind !== 'ready'}
              onClick={() => run(store.remove(r.id))}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ParamInput({
  param: p,
  value,
  onChange,
}: {
  param: Param;
  value: ParamValue | undefined;
  onChange: (v: ParamValue) => void;
}) {
  const v = value ?? p.default;
  let input;
  if (p.kind === 'number')
    input = (
      <>
        <input
          type="range"
          min={p.min}
          max={p.max}
          step={p.step}
          value={Number(v)}
          onChange={(e) => onChange(Number(e.target.value))}
        />{' '}
        {String(v)}
        {p.unit?.short}
      </>
    );
  else if (p.kind === 'color')
    input = <input type="color" value={String(v)} onChange={(e) => onChange(e.target.value)} />;
  else if (p.kind === 'select')
    input = (
      <select value={String(v)} onChange={(e) => onChange(e.target.value)}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  else input = <input type="checkbox" checked={Boolean(v)} onChange={(e) => onChange(e.target.checked)} />;
  return (
    <label className="flex items-center gap-2">
      <span className="w-32">{p.label}</span>
      {input}
    </label>
  );
}
