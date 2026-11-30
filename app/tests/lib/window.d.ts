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
      last(): SignalsDevResult | undefined;
    };
  }
  interface SignalsDevResult {
    source: string;
    backend: string;
    fallbacks: string[];
    meta: { depthModel: string; maskModel: string; backend: string; ms: number };
    timings?: Record<string, number | string | undefined>;
    wallMs: number;
    depthR?: number;
    depthRMask?: number;
    maskIoU?: number;
    pass?: boolean;
    error?: string;
  }
}
