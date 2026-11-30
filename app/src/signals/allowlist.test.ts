import { describe, expect, it, vi } from 'vitest';
import { allowedUrl, installFetchAllowlist } from './allowlist';

const ORIGIN = 'https://example.github.io';

describe('allowedUrl', () => {
  it("allows the app's origin (and its own blob: URLs)", () => {
    for (const u of [
      `${ORIGIN}/depth-atlas/assets/x.wasm`,
      '/depth-atlas/assets/x.wasm',
      'blob:https://example.github.io/1234',
    ])
      expect(allowedUrl(u, ORIGIN), u).toBe(true);
  });
  it('blocks everything else: Hugging Face (models come from the page since M5), CDNs, look-alikes', () => {
    for (const u of [
      'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/abc/onnx/model.onnx',
      'https://us.aws.cdn.hf.co/xet/abc',
      'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm',
      'data:application/octet-stream;base64,AA==',
      'http://example.github.io/x',
      'https://example.github.io.evil.example/x',
      'https://other.github.io/depth-atlas/x',
    ])
      expect(allowedUrl(u, ORIGIN), u).toBe(false);
  });
});

describe('installFetchAllowlist', () => {
  it('passes allowed requests to the real fetch and rejects the rest without a request', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const scope = { fetch: real as unknown as typeof fetch, location: { origin: ORIGIN } };
    installFetchAllowlist(scope);
    await expect(scope.fetch(`${ORIGIN}/assets/ort.wasm`)).resolves.toBeInstanceOf(Response);
    await expect(scope.fetch(new Request('https://huggingface.co/x'))).rejects.toThrow(/allowlist/);
    expect(real).toHaveBeenCalledTimes(1);
  });
});
