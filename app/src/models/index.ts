// The page's ModelStore (docs/spec/engine.md §7.2). The local package (M7) switches it to its server's store here.
import type { ModelStore } from '@/core/models';
import { createBrowserStore } from './store';

function localStorageOrUndefined(): Storage | undefined {
  try {
    return localStorage; // the getter throws where the browser blocks site data
  } catch {
    return undefined;
  }
}

let store: ModelStore | undefined;

/** One store per page, so the signals facade and the library screen share downloads and change events. */
export function defaultStore(): ModelStore {
  return (store ??= createBrowserStore({
    caches,
    fetch: (input, init) => fetch(input, init), // unbound, window.fetch throws "Illegal invocation"
    storage: localStorageOrUndefined(),
    persist: () => navigator.storage.persist(),
  }));
}
