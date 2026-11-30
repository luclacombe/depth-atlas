// Everything the UI gets from outside, passed in as props by main.tsx (it never imports signals/, render/ or
// effects/ internals; docs/spec/ui.md).
import type { EffectInfo } from '@/core/effects';
import type { CreateRenderer } from '@/core/renderer';
import type { RawSignals } from '@/core/signals';
import type { SignalsApi } from '@/core/signals-api';

export interface Example {
  src: string;
  alt: string;
}

export interface AppDeps {
  signals: SignalsApi;
  createRenderer: CreateRenderer;
  effects: EffectInfo[];
  examples: Example[];
  /** The build's licence notices (third-party packages and models), linked from the start screen. */
  licencesUrl?: string;
  /** Dev/test only: skip upload, crop and compute and load this fixture. */
  fixture?: { name: string; load: (name: string) => Promise<RawSignals> };
}
