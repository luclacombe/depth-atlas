// The compose tiles' split (docs/spec/ui.md §2.5): in chroma mode A gives its luma and B its chroma, so the A tile
// shows A in grey and the B tile shows B's colour at constant brightness. BT.601 full range, as the blend shader.

/** In place on RGBA pixels: keep the luma (grey), or the chroma at mid luma (Y = 128). */
export function splitYCbCr(px: Uint8ClampedArray, keep: 'luma' | 'chroma') {
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i];
    const g = px[i + 1];
    const b = px[i + 2];
    if (keep === 'luma') {
      px[i] = px[i + 1] = px[i + 2] = 0.299 * r + 0.587 * g + 0.114 * b;
      continue;
    }
    const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
    px[i] = 128 + 1.402 * cr;
    px[i + 1] = 128 - 0.344136 * cb - 0.714136 * cr;
    px[i + 2] = 128 + 1.772 * cb;
  }
}
