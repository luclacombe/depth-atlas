// Composition root (docs/spec/README.md §3): the only place that wires the concrete signals, renderer and effects
// into the UI. Routes (query parameters, chosen once per page load):
//   (none)          the app
//   ?fixture=<name> dev/test only: skip upload, crop and compute, load app/fixtures/<name>
//   ?parity=1       dev/test only: the page Playwright drives for the parity tests
//   ?dev=signals    depth + mask viewer with timings (also in production: it is the on-device check)
//                   &fixture=a|b|c (dev only) &backend=webgpu|wasm &fail=load|infer|object
//   ?dev=looks      every look on the engine (M5; also in production, to try looks on a phone)
//   ?cli=1          the page the local CLI drives in headless Chrome (M7)
//   ?looks=all      the app with every look that needs no field group, not only v0's four (M5 dev flag, until M8)
import { StrictMode, Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadFixture } from '@/core/fixtures';
import { EFFECTS, LOOKS } from '@/effects/meta';
import { createRenderer } from '@/render/renderer';
import { createSignalsApi, type Backend, type FailMode } from '@/signals';
import { ErrorBoundary } from '@/ui/ErrorBoundary';
import { PortraitApp } from '@/ui/PortraitApp';
import type { AppDeps } from '@/ui/types';
import './index.css';

// DEV-only route: the conditional lets the production build drop the chunk entirely.
const Parity = import.meta.env.DEV ? lazy(() => import('@/dev/Parity')) : () => null;
const SignalsDev = lazy(() => import('@/dev/SignalsDev'));
const LooksDev = lazy(() => import('@/dev/LooksDev'));
const CliPage = lazy(() => import('@/cli-page'));

const DEV = import.meta.env.DEV;
const FIXTURES = ['a', 'b', 'c'];
const pick = <T extends string>(v: string | null, ok: readonly T[]): T | undefined =>
  ok.includes(v as T) ? (v as T) : undefined;

const examples = [
  { file: 'b__moire-sunset.webp', alt: 'Example: a portrait as a sunset moiré' },
  { file: 'b__bands-muted.webp', alt: 'Example: the same portrait as muted depth bands' },
  { file: 'b__topo-mono.webp', alt: 'Example: the same portrait as topographic lines' },
].map((e) => ({ src: `${import.meta.env.BASE_URL}examples/${e.file}`, alt: e.alt }));

function route(q: URLSearchParams) {
  if (DEV && q.get('parity') === '1') return <Parity createRenderer={createRenderer} effects={LOOKS} />;
  if (q.get('dev') === 'signals') {
    const signals = createSignalsApi({
      backend: pick<Backend>(q.get('backend'), ['webgpu', 'wasm']),
      failWebGPU: pick<FailMode>(q.get('fail'), ['load', 'infer', 'object']),
    });
    return (
      <SignalsDev
        signals={signals}
        createRenderer={createRenderer}
        effects={EFFECTS}
        fixtures={DEV ? FIXTURES : []}
        autoFixture={DEV ? (pick(q.get('fixture'), FIXTURES) ?? null) : null}
      />
    );
  }
  if (q.get('dev') === 'looks') return <LooksDev />;
  if (q.get('cli') === '1') return <CliPage />;
  const fixture = DEV ? pick(q.get('fixture'), FIXTURES) : undefined;
  const deps: AppDeps = {
    signals: createSignalsApi(),
    createRenderer,
    // The v0 UI draws only base fields (T3 included); looks with field groups wait for the engine (M8).
    effects: q.get('looks') === 'all' ? LOOKS.filter((l) => l.fields.length === 0) : EFFECTS,
    examples,
    // written by vite.config.ts at build time, so it exists only in builds
    licencesUrl: import.meta.env.PROD ? `${import.meta.env.BASE_URL}licences.txt` : undefined,
    fixture: fixture ? { name: fixture, load: loadFixture } : undefined,
  };
  return <PortraitApp deps={deps} />;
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
