// What the CLI and the ?cli=1 page say to each other (docs/spec/local.md §9). Types only, so the CLI (Node) and the
// page both import it without pulling in the other's code.
import type { EngineProgress } from '@/core/engine';
import type { Recipe } from '@/core/recipe';

/** The one function the page exposes: window.depthAtlasRender(request). It never rejects; failures are outcomes. */
export interface RenderRequest {
  /** The image file as base64. */
  image: string;
  /** x, y, side in pixels of the photo as the app decodes it (long side at most 2048); the app's default when absent. */
  crop?: [number, number, number];
  recipe: Recipe;
  /** Export size: 1024, 512 or 460. */
  size: number;
}

export interface MissingModel {
  /** Catalogue id, what `models pull` takes. */
  model: string;
  label: string;
  bytes: number;
}

export type RenderOutcome =
  | {
      ok: true;
      /** The PNG as base64. */
      png: string;
      /** The recipe as drawn: every param of each look resolved (defaults, then preset, then the recipe's own). */
      recipe: Recipe;
      subjectFound: boolean;
      size: number;
      crop: [number, number, number];
      /** The photo as decoded, so a caller can choose a crop. */
      image: [number, number];
      /** Catalogue ids of the models that ran. */
      models: string[];
      /** 'none' when a fixture stood in for the models (tests). */
      backend: 'webgpu' | 'wasm' | 'none';
      /** Wall time in the page, from decoding the image to the PNG. */
      ms: number;
    }
  | {
      ok: false;
      /** Each kind has its own exit code: args 2, missing 3, image 5, memory 7, other 1. */
      kind: 'args' | 'missing' | 'image' | 'memory' | 'other';
      message: string;
      missing?: MissingModel[];
    };

/** Engine progress without downloads (the page never downloads): what the page reports while it works. */
export type CliProgress = Exclude<EngineProgress, { stage: 'download' }>;
