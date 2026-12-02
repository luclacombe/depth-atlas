// Saved recipes (docs/spec/ui.md §2.7): a name and the recipe's code, in localStorage. Storage can be missing or
// throw (private windows, blocked site data): then `available` is false and the UI hides Save, nothing else.
const KEY = 'depth-atlas-recipes';

export interface Saved {
  name: string;
  code: string;
}

function storage(): Storage | undefined {
  try {
    const s = localStorage;
    const probe = `${KEY}-probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return undefined;
  }
}

export function loadSaved(): { available: boolean; list: Saved[] } {
  const s = storage();
  if (!s) return { available: false, list: [] };
  try {
    const raw: unknown = JSON.parse(s.getItem(KEY) ?? '[]');
    const list = Array.isArray(raw)
      ? raw.filter((x): x is Saved => typeof x?.name === 'string' && typeof x?.code === 'string')
      : [];
    return { available: true, list };
  } catch {
    return { available: true, list: [] };
  }
}

/** The list with `entry` added (replacing one of the same name), stored; undefined if storing failed. */
export function storeSaved(list: Saved[]): Saved[] | undefined {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return list;
  } catch {
    return undefined;
  }
}
