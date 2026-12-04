// Everything the UI gets from outside, passed in by main.tsx (docs/spec/ui.md: the UI uses only the contracts and
// data; it never imports engine/, signals/ or render/).
import type { Family, LookInfo } from '@/core/effects';
import type { Engine } from '@/core/engine';
import type { ModelStore } from '@/core/models';
import type { CropBox } from '@/core/signals';
import type { ModelEntry } from '@/models/catalogue';

/** The engine's code, loaded after the first screen (a lazy chunk): the home page needs none of it. */
export interface EngineKit {
  /** Binds an engine to the preview canvas. Throws WebGL2Unavailable without WebGL2. */
  createEngine: (canvas: HTMLCanvasElement) => Engine;
  /** EXIF-oriented, long side <= 2048. Rejects with UnsupportedFormat. */
  decode: (file: File) => Promise<ImageBitmap>;
}

export interface AppDeps {
  /** The looks (data, effects/meta.ts) in display order, and their families. */
  looks: LookInfo[];
  families: Family[];
  /** The look the home page and a first photo start with. */
  start: LookInfo;
  loadEngine: () => Promise<EngineKit>;
  store: ModelStore;
  /** The model catalogue (data) and the variant this device would download of each entry. */
  models: { entries: readonly ModelEntry[]; variant: (entry: ModelEntry) => Promise<number> };
  /** Object mode is offered (`OBJECT_MODE` in main.tsx; its models come from the project's mirror, engine.md §7.1). */
  objectMode: boolean;
  /** Where public/ is served (Vite's BASE_URL): the static look and model images. */
  assets: string;
  /** The build's licence notices (packages and models). */
  licencesUrl?: string;
  /** Dev/test only: "Try it with your photo" opens this fixture, with no file picker and no crop. */
  fixture?: () => Promise<{ bitmap: ImageBitmap; crop: CropBox }>;
}
