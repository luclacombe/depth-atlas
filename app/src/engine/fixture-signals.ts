// Fixture signals (docs/spec/engine.md §5): a SignalsApi that answers from a fixture's files, passed as
// deps.signals, so the dev page, the CLI page and tests/engine run the real engine without models. Dev and test
// only: the dev server serves app/fixtures/.
import { loadFixture, loadFixtureOutputs } from '@/core/fixtures';
import type { ModelStore } from '@/core/models';
import type { RawSignals } from '@/core/signals';
import {
  ModelLoadFailed,
  type Progress,
  type SignalsApi,
  type Task,
  type TaskOutputs,
} from '@/core/signals-api';

const STAGE = {
  depth: 'depth',
  'mask-person': 'mask',
  'mask-object': 'mask',
  edges: 'edges',
  features: 'features',
} as const;

const forget =
  (reset: () => void) =>
  (e: unknown): never => {
    reset();
    throw e;
  };

/**
 * The fixture's crop for any photo and crop box, and its stored outputs for `run`. A task the fixture has no file
 * for rejects with ModelLoadFailed, as a model that failed to load would.
 */
export function createFixtureSignals(name: string): SignalsApi {
  let raw: Promise<RawSignals> | undefined;
  let outputs: Promise<Partial<TaskOutputs>> | undefined;
  // Cached once loaded; a failed load is forgotten, so the engine's retry fetches again.
  const load = () => (raw ??= loadFixture(name).catch(forget(() => (raw = undefined))));
  const loadOutputs = () => (outputs ??= loadFixtureOutputs(name).catch(forget(() => (outputs = undefined))));

  return {
    decode: () => Promise.reject(new Error('fixture signals: no file decoding, the fixture is the photo')),
    compute: () => load(),
    crop: async () => (await load()).image,
    async run<T extends Task>(task: T, _image: Uint8ClampedArray, onProgress: (p: Progress) => void) {
      const stage = STAGE[task];
      onProgress({ stage, done: false });
      const out = (await loadOutputs())[task];
      if (!out) throw new ModelLoadFailed(`fixture ${name} has no ${task} output`);
      onProgress({ stage, done: true });
      return out;
    },
  };
}

/** Fixtures download nothing: every model reads as ready. */
export const fixtureStore: ModelStore = {
  state: async () => ({ kind: 'ready' }),
  download: async () => {},
  cancel: () => {},
  read: () => Promise.reject(new Error('fixture store holds no model files')),
  remove: async () => {},
  dismiss: () => {},
  usedBytes: async () => 0,
  onChange: () => () => {},
};
