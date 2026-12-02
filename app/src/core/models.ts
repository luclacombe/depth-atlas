// Contract (docs/spec/engine.md §7.2): where model files live. Two implementations, the browser store (Cache API,
// models/store.ts) and the local package's store (its server's API), so the signals facade and the library screen
// never know which one they talk to. The store knows files, not devices: the caller picks the variant.

export type ModelState =
  | { kind: 'absent' }
  | { kind: 'downloading'; loaded: number; total: number }
  | { kind: 'ready' }
  // network: a retry may work; quota: free space first; integrity: size or sha256 mismatch, report it
  | { kind: 'failed'; reason: 'network' | 'quota' | 'integrity' }
  // was ready last session and the browser removed it (until downloaded again or dismissed)
  | { kind: 'evicted' };

/** A model and one of its variants (index into ModelEntry.variants), chosen by the caller with pickVariant. */
export interface VariantRef {
  model: string;
  variant: number;
}

export interface ModelStore {
  state(ref: VariantRef): Promise<ModelState>;
  /** Calls for the same ref share one download. `signal` only detaches this caller; the download goes on. */
  download(
    ref: VariantRef,
    onProgress: (p: { loaded: number; total: number }) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Stops the shared download (the library's cancel button only). */
  cancel(ref: VariantRef): void;
  /** Rejects with ModelNotInstalled (core/signals-api.ts) if absent; never downloads. The buffer is fresh on every
   * call, so the caller may transfer it (to a worker) without copying. */
  read(ref: VariantRef): Promise<Uint8Array>;
  /** Deletes every variant's file. */
  remove(model: string): Promise<void>;
  /** evicted -> absent */
  dismiss(model: string): void;

  /** Sum of the catalogue sizes of the files present. */
  usedBytes(): Promise<number>;
  /** The library screen follows downloads the engine starts. Returns the unsubscribe function. */
  onChange(listener: (model: string) => void): () => void;
}

/** The browser has no Cache API here (some private windows, plain HTTP), so models cannot be stored. */
export class StorageUnavailable extends Error {
  override name = 'StorageUnavailable';
  constructor() {
    super(
      'Model storage is unavailable here: the Cache API needs HTTPS or localhost and a non-private window',
    );
  }
}
