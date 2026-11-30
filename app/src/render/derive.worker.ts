/// <reference lib="webworker" />
// Derive worker: base fields per photo (RawSignals, a structured-clone copy) and field groups on demand
// (derive-host.ts holds the logic and the current photo's GroupFields).
import { createDeriveHost, type DeriveRequest } from './derive-host';

declare const self: DedicatedWorkerGlobalScope;

const handle = createDeriveHost();

self.onmessage = (e: MessageEvent<DeriveRequest>) => {
  const { res, transfer } = handle(e.data);
  self.postMessage(res, transfer);
};
