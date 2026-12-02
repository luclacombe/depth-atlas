// ?cli=1 (docs/spec/local.md §9): the page the CLI drives in headless Chrome. It exposes one function, which draws a
// recipe on a photo with the real engine and returns the PNG, so the CLI's image is the web app's export by
// construction. It never downloads a model: it reads the engine's readiness first and reports what is missing.
//   ?cli=1&fixture=a|b|c   a fixture's stored signals instead of models (the CLI smoke test: no models, no GPU);
//                          the files exist only where something serves /fixtures/ (the dev server, that test)
import { useEffect, useRef } from 'react';
import type { CliProgress, MissingModel, RenderOutcome, RenderRequest } from '@/cli-protocol';
import type { Engine, EngineProgress, SubjectMode } from '@/core/engine';
import { RecipeInvalid, resolveRecipe, type Recipe, type RecipeLayer } from '@/core/recipe';
import type { Layer } from '@/core/renderer';
import { ModelLoadFailed, ModelNotInstalled, OutOfMemory, UnsupportedFormat } from '@/core/signals-api';
import { LOOKS } from '@/effects/meta';
import { createEngine } from '@/engine/engine';
import { createFixtureSignals, fixtureStore } from '@/engine/fixture-signals';
import { defaultStore } from '@/models';
import { modelFor } from '@/models/catalogue';
import { createRenderer } from '@/render/renderer';
import { createSignalsApi, decode, defaultCrop, type SignalsController } from '@/signals';

declare global {
  interface Window {
    depthAtlasRender?: (request: RenderRequest) => Promise<RenderOutcome>;
    /** The CLI's progress listener (Playwright exposeFunction), when it wants one. */
    depthAtlasProgress?: (p: CliProgress) => void;
  }
}

const FIXTURES = ['a', 'b', 'c'];

/** The model run each progress stage reports ('mask' is the person or the object model, by mode). */
const STAGE_TASK = {
  depth: 'depth',
  edges: 'edges',
  features: 'features',
} as const;

interface Session {
  engine: Engine;
  /** Absent with a fixture. */
  signals?: SignalsController;
  dispose(): void;
}

function openSession(canvas: HTMLCanvasElement, fixture: string | undefined): Session {
  if (fixture) {
    const signals = createFixtureSignals(fixture);
    const engine = createEngine(canvas, { signals, store: fixtureStore, createRenderer });
    return { engine, dispose: () => engine.dispose() };
  }
  const store = defaultStore();
  const signals = createSignalsApi({ store });
  const engine = createEngine(canvas, { signals, store, createRenderer });
  return {
    engine,
    signals,
    dispose: () => {
      engine.dispose();
      signals.dispose();
    },
  };
}

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const fail = (kind: 'args' | 'image' | 'memory' | 'other', message: string): RenderOutcome => ({
  ok: false,
  kind,
  message,
});

/** The recipe as drawn: each layer's params resolved, its preset named (presets[0] too). */
function drawnRecipe(recipe: Recipe, drawn: ReturnType<typeof resolveRecipe>): Recipe {
  const layer = (l: RecipeLayer, resolved: Layer): RecipeLayer => ({
    look: l.look,
    preset: l.preset ?? LOOKS.find((i) => i.id === l.look)!.presets[0].id,
    params: resolved.params,
  });
  const out: Recipe = { v: 1, subject: drawn.subject, a: layer(recipe.a, drawn.a) };
  if (recipe.b && drawn.b && drawn.blend) Object.assign(out, { b: layer(recipe.b, drawn.b), ...drawn.blend });
  return out;
}

/** Models the recipe's looks still need in its subject mode, from the engine's readiness (which never downloads). */
async function missingModels(engine: Engine, looks: string[], subject: SubjectMode): Promise<MissingModel[]> {
  const missing = new Map<string, MissingModel>();
  for (const look of looks)
    for (const d of (await engine.readiness({ look, subject })).downloads)
      missing.set(d.model, { model: d.model, label: d.label, bytes: d.bytes });
  return [...missing.values()];
}

async function render(session: Session, req: RenderRequest): Promise<RenderOutcome> {
  const t0 = performance.now();
  const { engine, signals } = session;
  const drawn = resolveRecipe(req.recipe);
  const { a, b, blend, subject } = drawn;

  let bitmap: ImageBitmap;
  try {
    bitmap = await decode(new File([bytesOf(req.image)], 'image'));
  } catch (e) {
    if (e instanceof UnsupportedFormat) return fail('image', e.message);
    throw e;
  }
  try {
    const dflt = defaultCrop(bitmap.width, bitmap.height);
    const [x, y, size] = req.crop ?? [dflt.x, dflt.y, dflt.size];
    const decoded = `${bitmap.width} x ${bitmap.height}`;
    if (size < 1 || x + size > bitmap.width || y + size > bitmap.height)
      return fail('args', `crop ${x},${y},${size} does not fit the image as decoded (${decoded})`);

    const looks = b ? [a.look, b.look] : [a.look];
    const missing = await missingModels(engine, looks, subject);
    if (missing.length)
      return {
        ok: false,
        kind: 'missing',
        message: `not installed: ${missing.map((m) => m.model).join(', ')}`,
        missing,
      };

    // the progress events say which models ran
    const ran = new Set<string>();
    const progress = (p: EngineProgress) => {
      if (p.stage === 'download') return; // readiness said nothing is missing
      if ('done' in p && p.done) ran.add(p.stage);
      window.depthAtlasProgress?.(p);
    };
    const { subjectFound } = await engine.setPhoto(bitmap, { x, y, size }, subject, progress);
    for (const look of looks) await engine.prepare(look, progress);
    if (b && blend) engine.render2(a, b, blend);
    else engine.render(a.look, a.params);
    const png = await base64Of(await engine.exportPNG(req.size));

    const models = [
      ...Object.entries(STAGE_TASK)
        .filter(([stage]) => ran.has(stage))
        .map(([, task]) => task),
      ...(ran.has('mask')
        ? [subject === 'object' ? ('mask-object' as const) : ('mask-person' as const)]
        : []),
    ].map((task) => modelFor(task).id);
    return {
      ok: true,
      png,
      recipe: drawnRecipe(req.recipe, drawn),
      subjectFound,
      size: req.size,
      crop: [x, y, size],
      image: [bitmap.width, bitmap.height],
      models,
      backend: signals ? await signals.backend() : 'none',
      ms: Math.round(performance.now() - t0),
    };
  } finally {
    bitmap.close();
  }
}

/** Every failure is a value, so the CLI maps it to an exit code without parsing exceptions across the wire. */
function failure(e: unknown): RenderOutcome {
  if (e instanceof RecipeInvalid) return fail('args', e.message);
  if (e instanceof UnsupportedFormat) return fail('image', e.message);
  if (e instanceof OutOfMemory) return fail('memory', e.message);
  if (e instanceof ModelNotInstalled)
    return {
      ok: false,
      kind: 'missing',
      message: e.message,
      missing: [{ model: e.model, label: e.model, bytes: e.bytes }],
    };
  if (e instanceof ModelLoadFailed) return fail('other', `a model could not be loaded: ${e.message}`);
  return fail('other', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
}

export default function CliPage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const q = new URLSearchParams(location.search).get('fixture');
    const fixture = q && FIXTURES.includes(q) ? q : undefined;
    // Opened on the first call, so a browser without WebGL2 reports it as a result instead of hanging the CLI.
    let session: Session | undefined;
    window.depthAtlasRender = async (req) => {
      try {
        session ??= openSession(canvas.current!, fixture);
        return await render(session, req);
      } catch (e) {
        return failure(e);
      }
    };
    // what the CLI waits for: a DOM signal, because the app's CSP forbids the string predicates Playwright's
    // waitForFunction would evaluate
    const page = main.current;
    page?.setAttribute('data-ready', 'true');
    return () => {
      page?.removeAttribute('data-ready');
      delete window.depthAtlasRender;
      session?.dispose();
    };
  }, []);

  return (
    <main ref={main} data-testid="cli-page">
      <canvas ref={canvas} width={1024} height={1024} style={{ width: 256, height: 256 }} />
    </main>
  );
}
