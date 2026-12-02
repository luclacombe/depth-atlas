// A media query as React state, for the few places where layout changes what is mounted (a dialog on phones, a
// column on desktops), not only how it looks.
import { useSyncExternalStore } from 'react';

export const DESKTOP = '(min-width: 1024px)';
/** A mouse or trackpad: object mode's proxy for "a desktop" (ui.md §3.3, BiRefNet needs 3 to 5 GB). */
export const FINE_POINTER = '(pointer: fine)';

export const matches = (query: string) => typeof matchMedia === 'function' && matchMedia(query).matches;

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof matchMedia !== 'function') return () => {};
      const m = matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    () => matches(query),
  );
}
