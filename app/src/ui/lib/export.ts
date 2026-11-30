// Export helpers (docs/spec/ui.md §3): sizes, a safe file name, and the object-URL download.

export const EXPORT_SIZES = [1024, 512, 460] as const;
/** Save a blob under a file name through a temporary object URL. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A safe .png file name from what the user typed (falls back to the suggested name). */
export function cleanFileName(input: string, fallback: string): string {
  const base = [...input]
    .filter((c) => c.charCodeAt(0) >= 32)
    .join('')
    .trim()
    .replace(/\.png$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .slice(0, 120);
  return base ? `${base}.png` : fallback;
}
