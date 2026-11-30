// Contract (docs/spec/README.md §3). Changing it after M1 needs a note in the PR and a spec update.
import type { EffectInfo, ParamValue } from './effects';
import type { RawSignals } from './signals';

export type EffectId = EffectInfo['id'];
export type Params = Record<string, ParamValue>;

// One WebGL2 context per renderer, bound to the preview canvas it was created with.
// Every render happens at REF_SIZE off-screen; everything else is a downscale of that one image.
export type CreateRenderer = (canvas: HTMLCanvasElement) => Renderer; // throws WebGL2Unavailable
export interface Renderer {
  setSignals(raw: RawSignals): Promise<void>; // derive (worker) + texture upload
  render(effect: EffectId, params: Params): void; // renders at REF_SIZE, draws a downscale into the canvas
  toBitmap(size: number): Promise<ImageBitmap>; // downscale of the last render (avatar rail)
  exportPNG(size: number): Promise<Blob>; // last render as PNG, size <= REF_SIZE
  dispose(): void;
}

/** Thrown by CreateRenderer when the browser has no WebGL2. The UI shows a plain message instead of the drop zone. */
export class WebGL2Unavailable extends Error {
  override name = 'WebGL2Unavailable';
  constructor(message = 'WebGL2 is not available in this browser.') {
    super(message);
  }
}
