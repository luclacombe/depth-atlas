// Plain-language text for the typed errors of the contracts (core/signals-api.ts), kept from v0; others keep theirs.
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function errorMessage(e: unknown): string {
  switch ((e as Error)?.name) {
    case 'ModelLoadFailed':
      return `The models could not be downloaded. Check your connection and try again. (${text(e)})`;
    case 'OutOfMemory':
      return 'This device ran out of memory reading the photo. Close other tabs and try again.';
    case 'UnsupportedFormat':
      return 'This file cannot be opened here. JPEG, PNG and WebP work in every browser.';
    default:
      return text(e);
  }
}

/** For bug reports: the error's name and text. */
export const errorDetail = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
