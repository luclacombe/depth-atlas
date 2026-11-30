// What readiness() needs to know about models on this device (docs/spec/engine.md §5, §7.1): which model runs a
// task, and which of its variants this device would download. Nothing else in the engine reads the catalogue:
// downloads and model runs happen inside SignalsApi.run.
import type { Task } from '@/core/signals-api';

export type Backend = 'webgpu' | 'wasm';

export interface Device {
  backend: Backend;
  shaderF16: boolean; // the WebGPU adapter has 'shader-f16' (fp16 variants)
}

/** The fields of a catalogue entry (models/catalogue.ts ModelEntry) that readiness() reads. */
export interface CatalogueEntry {
  id: string;
  label: string;
  tier: 'web-default' | 'web-optional';
  variants: { file: { bytes: number } }[];
}

export interface Catalogue {
  modelFor(task: Task): CatalogueEntry;
  pickVariant(entry: CatalogueEntry, backend: Backend, shaderF16: boolean): number | undefined;
}

/**
 * The model catalogue is unit U2's (app/src/models/catalogue.ts). Until it merges, readiness() cannot name a model,
 * so it throws for any task it would have to look up; everything else in the engine works without it.
 */
export const CATALOGUE: Catalogue = {
  modelFor(task) {
    throw new Error(`readiness: the model catalogue is not built yet (M5 U2), needed for ${task}`);
  },
  pickVariant: () => undefined,
};

/** The backend and adapter features the signals facade would start on (the same check as signals/index.ts). */
export async function detectDevice(): Promise<Device> {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (adapter) return { backend: 'webgpu', shaderF16: adapter.features.has('shader-f16') };
  } catch {
    // no WebGPU: WASM
  }
  return { backend: 'wasm', shaderF16: false };
}
