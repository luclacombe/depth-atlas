// ?dev=looks (docs/spec/engine.md §5.1): the test bench for every look, on the engine. Plain on purpose: it is how
// the owner tries looks on a phone before the redesigned UI exists, not a UI design. Besides composing its engine it
// uses only CreateEngine, LOOKS, FAMILIES and the params helpers, which shows those are enough for a UI.
//   ?dev=looks&fixture=a|b|c a fixture's stored signals (dev server only), through engine/fixture-signals.ts
//   ?dev=looks               a photo of your own (needs signals v2, U3)
import { useEffect, useRef, useState } from 'react';
import {
  SUBJECT_MODES,
  type Engine,
  type EngineDeps,
  type EngineProgress,
  type SubjectMode,
} from '@/core/engine';
import type { LookId, LookInfo, Param, ParamValue } from '@/core/effects';
import { isActive, resolveParams } from '@/core/params';
import { FieldsMissing, type Params } from '@/core/renderer';
import { Cancelled } from '@/core/signals-api';
import { createEngine } from '@/engine/engine';
import { createFixtureSignals, fixtureStore } from '@/engine/fixture-signals';
import { FAMILIES, LOOKS } from '@/effects/meta';
import { createRenderer } from '@/render/renderer';

const FIXTURES = ['a', 'b', 'c'];
const SUBJECT_LABELS: Record<SubjectMode, string> = {
  person: 'Person',
  scene: 'Whole scene',
  object: 'Object',
};

/** Real photos: signals v2 (U3) with the browser model store. Until U3 merges, only fixtures run here. */
const REAL_PHOTOS: EngineDeps | undefined = undefined;

const START = { look: LOOKS[0].id, params: resolveParams(LOOKS[0]), subject: 'person' as SubjectMode };
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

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
  look?: LookId; // the look on the canvas once ready
}

function fixtureFromUrl(): string | undefined {
  const f = new URLSearchParams(location.search).get('fixture');
  return import.meta.env.DEV && f && FIXTURES.includes(f) ? f : undefined;
}

type BaseStep = (e: Engine, signal: AbortSignal) => Promise<{ subjectFound: boolean }>;

export default function LooksDev() {
  const [fixture] = useState(fixtureFromUrl);
  const usable = !!(fixture || REAL_PHOTOS);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine>(undefined);
  // What the user last asked for, read by async steps when they finish (state would be stale in their closures).
  const want = useRef(START);
  const op = useRef<AbortController>(undefined); // the running action
  const hasPhoto = useRef(false);
  const [timer] = useState(stepTimer);

  const [look, setLook] = useState<LookInfo>(LOOKS[0]);
  const [params, setParams] = useState<Params>(START.params);
  const [subject, setSubject] = useState<SubjectMode>(START.subject);
  const [status, setStatus] = useState<Status>({ state: 'idle', text: 'no photo' });
  const [readiness, setReadiness] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [backend, setBackend] = useState('');

  function progress(p: EngineProgress) {
    if (p.stage === 'backend') return setBackend(p.backend);
    if (p.stage === 'download')
      return setStatus({ state: 'busy', text: `downloading ${p.model} ${mb(p.loaded)} / ${mb(p.total)} MB` });
    const step = p.stage === 'fields' ? `fields ${p.group}` : p.stage;
    if (!p.done) return timer.start(step);
    setSteps((s) => [...s, `${step}: ${timer.ms(step)} ms`]);
  }

  /**
   * One user action: a new photo or mode if given, then the wanted look prepared and drawn. A newer action
   * detaches this one; the engine still finishes what it started, so nothing is left half done.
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
      draw(e, retried);
    } catch (err) {
      if (!(err instanceof Cancelled) && !ac.signal.aborted)
        setStatus({ state: 'error', text: errorText(err) });
    }
    if (!ac.signal.aborted) void updateReadiness(ac); // also after a failure: it names what is missing
  }

  function draw(e: Engine, retried = false) {
    const { look: id, params: p } = want.current;
    try {
      e.render(id, p);
      setStatus({ state: 'ready', text: `ready: ${id}`, look: id });
    } catch (err) {
      // Context loss: prepare brings the groups back from cached outputs (once, so a broken renderer cannot loop).
      if (err instanceof FieldsMissing && !retried) void act(`restoring ${id}`, undefined, true);
      else setStatus({ state: 'error', text: errorText(err) });
    }
  }

  /** The readiness line for the wanted look, unless a newer action has started meanwhile. */
  async function updateReadiness(ac: AbortController) {
    const e = engine.current;
    if (!e) return;
    try {
      const r = await e.readiness({ look: want.current.look });
      if (op.current !== ac) return;
      const needs = r.downloads.map((d) => `${d.label}, ${mb(d.bytes)} MB${d.optional ? ' (optional)' : ''}`);
      setReadiness(needs.length ? `needs ${needs.join('; ')}` : r.ready ? 'ready' : 'nothing to download');
    } catch (err) {
      if (op.current === ac) setReadiness(errorText(err));
    }
  }

  function openFixture(name: string, bitmap: ImageBitmap) {
    hasPhoto.current = true;
    // Not closed when this action ends: a detached setPhoto still crops from it (a 1 x 1 bitmap here).
    void act(`loading fixture ${name}`, (e, signal) =>
      e.setPhoto(bitmap, { x: 0, y: 0, size: 1 }, want.current.subject, progress, signal),
    );
  }

  useEffect(() => {
    const deps: EngineDeps | undefined = fixture
      ? { signals: createFixtureSignals(fixture), store: fixtureStore, createRenderer }
      : REAL_PHOTOS;
    if (!deps) return;
    const e = createEngine(canvas.current!, deps); // no WebGL2: throws to the error boundary
    engine.current = e;
    // Fixture signals ignore the photo and the crop: the fixture is both. Guarded for StrictMode's second mount.
    if (fixture)
      void createImageBitmap(new ImageData(1, 1)).then((bmp) =>
        engine.current === e ? openFixture(fixture, bmp) : bmp.close(),
      );
    return () => {
      op.current?.abort();
      e.dispose();
      engine.current = undefined;
    };
    // once per page load: the source comes from the URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickLook(info: LookInfo, preset?: string) {
    const p = resolveParams(info, preset);
    want.current = { ...want.current, look: info.id, params: p };
    setLook(info);
    setParams(p);
    void act(`preparing ${info.id}`);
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
        <input type="file" accept="image/*" aria-label="Your photo" disabled={!REAL_PHOTOS} />
        {!REAL_PHOTOS && <span> (your own photos need signals v2: unit U3)</span>}
      </p>
      <fieldset className="flex gap-3">
        <legend>Subject</legend>
        {SUBJECT_MODES.map((s) => (
          <label key={s}>
            <input
              type="radio"
              name="subject"
              checked={subject === s}
              disabled={!usable}
              onChange={() => pickSubject(s)}
            />{' '}
            {SUBJECT_LABELS[s]}
          </label>
        ))}
      </fieldset>
      <p data-testid="status" data-state={status.state} data-look={status.look ?? ''}>
        {status.text}
        {backend && ` (backend ${backend})`}
      </p>
      <p data-testid="readiness">Readiness: {readiness || '…'}</p>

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
        </div>
      </div>
      <pre data-testid="steps" className="text-xs text-muted-foreground">
        {steps.join('\n')}
      </pre>
    </main>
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
