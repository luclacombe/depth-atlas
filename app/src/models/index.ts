// The page's ModelStore (docs/spec/engine.md §7.2): the browser store (Cache API), or in the local package's build
// (VITE_LOCAL=1, docs/spec/local.md §8) the store that talks to the local server, which keeps the files on disk.
// Wire it in only once transformers.js is gone (U3): its first use migrates and deletes `transformers-cache`, so a
// page still loading models through transformers.js would download them again on every visit.
import type { ModelStore } from '@/core/models';
import { TOKEN_META, createLocalStore } from './local-store';
import { createBrowserStore } from './store';

function localStorageOrUndefined(): Storage | undefined {
  try {
    return localStorage; // the getter throws where the browser blocks site data
  } catch {
    return undefined;
  }
}

const browserStore = () =>
  createBrowserStore({
    caches: globalThis.caches, // undefined outside a secure context: the store then rejects with a clear error
    fetch: (input, init) => fetch(input, init), // unbound, window.fetch throws "Illegal invocation"
    storage: localStorageOrUndefined(),
    persist: () => navigator.storage.persist(),
  });

const localStore = () =>
  createLocalStore({
    fetch: (input, init) => fetch(input, init),
    token: document.querySelector<HTMLMetaElement>(`meta[name="${TOKEN_META}"]`)?.content ?? '',
  });

let store: ModelStore | undefined;

/** One store per page, so the signals facade and the library screen share downloads and change events. */
export function defaultStore(): ModelStore {
  return (store ??= import.meta.env.VITE_LOCAL === '1' ? localStore() : browserStore());
}
