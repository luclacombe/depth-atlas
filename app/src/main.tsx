// Composition root (docs/spec/README.md §3): the only place that wires the concrete signals, renderer, engine and
// store into the UI. Routes (query parameters, chosen once per page load):
//   (none)          the app
//   ?fixture=<name> dev/test only: "Try it with your photo" opens app/fixtures/<name>, no models
//                   &delay=<ms> each fixture step waits this long (the first-run screen)
//                   &models=none the web-optional models start absent (the download question)
//   ?object=1       object mode offered (see OBJECT_MODE)
//   ?parity=1       dev/test only: the page Playwright drives for the parity tests
//   ?dev=signals    depth + mask viewer with timings (also in production: it is the on-device check)
//                   &fixture=a|b|c (dev only) &backend=webgpu|wasm &fail=load|infer|object
//   ?dev=looks      every look on the engine (M5; also in production, to try looks on a phone)
//   ?cli=1          the page the local CLI drives in headless Chrome (M7)
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
// The formula font sets Latin and Greek symbols only. Its other subsets include files under Vite's 4 KB inline
// limit, which would become data: fonts that the CSP (default-src 'self') blocks.
import '@fontsource/stix-two-text/latin-400-italic.css';
import '@fontsource/stix-two-text/greek-400-italic.css';
import './index.css';
import '@/ui/theme.css';
import { StrictMode, Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ModelState, ModelStore } from '@/core/models';
import type { SignalsApi } from '@/core/signals-api';
import { FAMILIES, LOOKS } from '@/effects/meta';
import { CATALOGUE, pickVariant } from '@/models/catalogue';
import { defaultStore } from '@/models';
import { App } from '@/ui/App';
import { ErrorBoundary } from '@/ui/ErrorBoundary';
import type { AppDeps, EngineKit } from '@/ui/types';

/**
 * Object mode (BiRefNet) is offered on desktops: its files come from the project's own model mirror (engine.md,
 * Owner action 1). Setting this to false hides it again; `?object=1` then still offers it for one page load.
 */
const OBJECT_MODE = true;

const DEV = import.meta.env.DEV;
const FIXTURES = ['a', 'b', 'c'];
const pick = <T extends string>(v: string | null, ok: readonly T[]): T | undefined =>
  ok.includes(v as T) ? (v as T) : undefined;

// Dev and debug pages: each loads its own code, so the app's first screen carries none of it.
const Parity = DEV
  ? lazy(async () => {
      const [{ default: Page }, { createRenderer }] = await Promise.all([
        import('@/dev/Parity'),
        import('@/render/renderer'),
      ]);
      return { default: () => <Page createRenderer={createRenderer} effects={LOOKS} /> };
    })
  : () => null; // the conditional lets the production build drop the chunk entirely
const SignalsDev = lazy(async () => {
  const [{ default: Page }, { createRenderer }, { createSignalsApi }] = await Promise.all([
    import('@/dev/SignalsDev'),
    import('@/render/renderer'),
    import('@/signals'),
  ]);
  const q = new URLSearchParams(location.search);
  const signals = createSignalsApi({
    backend: pick(q.get('backend'), ['webgpu', 'wasm'] as const),
    failWebGPU: pick(q.get('fail'), ['load', 'infer', 'object'] as const),
  });
  return {
    default: () => (
      <Page
        signals={signals}
        createRenderer={createRenderer}
        effects={LOOKS.filter((l) => l.fields.length === 0)}
        fixtures={DEV ? FIXTURES : []}
        autoFixture={DEV ? (pick(q.get('fixture'), FIXTURES) ?? null) : null}
      />
    ),
  };
});
const LooksDev = lazy(() => import('@/dev/LooksDev'));
const CliPage = lazy(() => import('@/cli-page'));

/** The real engine: its code (signals facade, renderer, engine) in chunks loaded on the first photo. */
async function realKit(store: ModelStore): Promise<EngineKit> {
  const [{ createEngine }, { createRenderer }, { createSignalsApi, decode }] = await Promise.all([
    import('@/engine/engine'),
    import('@/render/renderer'),
    import('@/signals'),
  ]);
  const signals = createSignalsApi({ store });
  return { createEngine: (canvas) => createEngine(canvas, { signals, store, createRenderer }), decode };
}

/** Each fixture step waits `ms` first, so tests and screenshots see the first-run screen. */
const slowed = (s: SignalsApi, ms: number): SignalsApi => {
  const wait = () => new Promise((r) => setTimeout(r, ms));
  return {
    ...s,
    compute: async (...args) => (await wait(), s.compute(...args)),
    run: async (...args) => (await wait(), s.run(...args)),
  };
};

/**
 * A store whose web-optional models start absent and download (instantly, in four progress steps) on request: the
 * download question with fixtures (ui.md §6). Every other model reads as ready.
 */
function fakeStore(): ModelStore {
  const optional = new Set(CATALOGUE.filter((e) => e.tier === 'web-optional').map((e) => e.id));
  const listeners = new Set<(model: string) => void>();
  const emit = (m: string) => listeners.forEach((l) => l(m));
  return {
    state: async ({ model }): Promise<ModelState> =>
      optional.has(model) ? { kind: 'absent' } : { kind: 'ready' },
    async download({ model }, onProgress) {
      for (let i = 1; i <= 4; i++) {
        await new Promise((r) => setTimeout(r, 50));
        onProgress({ loaded: i, total: 4 });
      }
      optional.delete(model);
      emit(model);
    },
    cancel: () => {},
    read: () => Promise.reject(new Error('fixture store holds no model files')),
    async remove(model) {
      optional.add(model);
      emit(model);
    },
    dismiss: () => {},
    usedBytes: async () => 0,
    onChange: (l) => (listeners.add(l), () => void listeners.delete(l)),
  };
}

function appDeps(q: URLSearchParams): AppDeps {
  const fixture = DEV ? pick(q.get('fixture'), FIXTURES) : undefined;
  const fixtureKit = async (store: ModelStore): Promise<EngineKit> => {
    const [{ createEngine }, { createRenderer }, { createFixtureSignals }] = await Promise.all([
      import('@/engine/engine'),
      import('@/render/renderer'),
      import('@/engine/fixture-signals'),
    ]);
    const delay = Number(q.get('delay')) || 0;
    const signals = delay ? slowed(createFixtureSignals(fixture!), delay) : createFixtureSignals(fixture!);
    return {
      createEngine: (canvas) => createEngine(canvas, { signals, store, createRenderer }),
      decode: () => Promise.reject(new Error('fixture pages open the fixture, not files')),
    };
  };
  let store: ModelStore;
  if (fixture) store = q.get('models') === 'none' ? fakeStore() : allReady();
  else store = defaultStore();
  let kit: Promise<EngineKit> | undefined;
  return {
    looks: LOOKS,
    families: FAMILIES,
    start: LOOKS.find((l) => l.id === 'moire') ?? LOOKS[0],
    loadEngine: () => (kit ??= fixture ? fixtureKit(store) : realKit(store)),
    store,
    models: {
      entries: CATALOGUE,
      variant: async (entry) => {
        const { detectDevice } = await import('@/engine/models');
        const d = await detectDevice();
        return pickVariant(entry, d.backend, d.shaderF16) ?? 0;
      },
    },
    objectMode: OBJECT_MODE || q.get('object') === '1',
    assets: import.meta.env.BASE_URL,
    // written by vite.config.ts at build time, so it exists only in builds
    licencesUrl: import.meta.env.PROD ? `${import.meta.env.BASE_URL}licences.txt` : undefined,
    fixture: fixture
      ? async () => {
          // The fixture's own crop is the photo: the engine reads the fixture's files, whatever it is given.
          const { loadFixture } = await import('@/core/fixtures');
          const raw = await loadFixture(fixture);
          const bitmap = await createImageBitmap(
            new ImageData(new Uint8ClampedArray(raw.image), raw.size, raw.size),
          );
          return { bitmap, crop: { x: 0, y: 0, size: raw.size } };
        }
      : undefined,
  };
}

/** Fixtures download nothing: every model reads as ready (the fixture store, without importing the engine). */
function allReady(): ModelStore {
  const s = fakeStore();
  return { ...s, state: async () => ({ kind: 'ready' }) };
}

function route(q: URLSearchParams) {
  if (DEV && q.get('parity') === '1') return <Parity />;
  if (q.get('dev') === 'signals') return <SignalsDev />;
  if (q.get('dev') === 'looks') return <LooksDev />;
  if (q.get('cli') === '1') return <CliPage />;
  return <App deps={appDeps(q)} />;
}

/** The route, chosen once per page load inside the error boundary (so a throw while choosing it is caught too). */
function Route() {
  const [page] = useState(() => route(new URLSearchParams(location.search)));
  return page;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={null}>
        <Route />
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
