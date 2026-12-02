// Page globals the dev pages expose for Playwright (declared in src/dev/*.tsx for the app build; repeated here
// because the test project does not compile src/).
export {};

declare global {
  interface Window {
    __parity?: {
      render(
        fixture: string,
        effect: string,
        preset: string,
        overrides?: Record<string, unknown>,
      ): Promise<string>;
      coordinate(axis: 'x' | 'y'): Promise<string>;
      renderMs(): number | undefined;
    };
    __signalsDev?: {
      run(fixture: string | null): Promise<SignalsDevResult>;
      runFile(file: File): Promise<SignalsDevResult>;
      runTask(task: SignalsDevTask, fixture: string): Promise<SignalsDevTaskResult>;
      install(task: SignalsDevTask): Promise<void>;
      last(): SignalsDevResult | undefined;
    };
  }
  type SignalsDevTask = 'depth' | 'mask-person' | 'mask-object' | 'edges' | 'features';
  interface SignalsDevTiming {
    model: string;
    backend: string;
    downloadMs?: number;
    loadMs?: number;
    preMs: number;
    runMs: number;
    postMs: number;
  }
  interface SignalsDevTaskResult {
    task: SignalsDevTask;
    source: string;
    timing?: SignalsDevTiming;
    fallbacks: string[];
    mainBackend: string;
    wallMs: number;
    metric?: { name: string; value: number; min: number; gated: boolean };
    pass?: boolean;
    missing?: { model: string; bytes: number };
    error?: string;
  }
  interface SignalsDevResult {
    source: string;
    backend: string;
    fallbacks: string[];
    meta: { depthModel: string; maskModel: string; backend: string; ms: number };
    timings: Partial<Record<SignalsDevTask, SignalsDevTiming>>;
    wallMs: number;
    depthR?: number;
    depthRMask?: number;
    maskIoU?: number;
    pass?: boolean;
    error?: string;
  }
}
