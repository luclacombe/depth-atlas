import { describe, expect, it, vi } from 'vitest';
import { allowedUrl, installFetchAllowlist } from './allowlist';

const ORIGIN = 'https://example.github.io';

describe('allowedUrl', () => {
  it('allows the app origin, Hugging Face and its CDN, blob: and data:', () => {
    for (const u of [
      `${ORIGIN}/portrait-lab/assets/x.wasm`,
      '/portrait-lab/assets/x.wasm',
      'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/abc/config.json',
      'https://us.aws.cdn.hf.co/xet/abc',
      'https://cas-bridge.xethub.hf.co/x',
      'blob:https://example.github.io/1234',
      'data:application/octet-stream;base64,AA==',
    ])
      expect(allowedUrl(u, ORIGIN), u).toBe(true);
  });
  it('blocks everything else, including look-alikes and plain http', () => {
    for (const u of [
      'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm',
      'https://huggingface.co.evil.example/x',
      'https://evilhf.co/x',
      'http://huggingface.co/x',
      'https://example.github.io.evil.example/x',
      'https://other.github.io/portrait-lab/x',
    ])
      expect(allowedUrl(u, ORIGIN), u).toBe(false);
  });
});

describe('installFetchAllowlist', () => {
  it('passes allowed requests to the real fetch and rejects the rest without a request', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const scope = { fetch: real as unknown as typeof fetch, location: { origin: ORIGIN } };
    installFetchAllowlist(scope);
    await expect(scope.fetch('https://huggingface.co/x')).resolves.toBeInstanceOf(Response);
    await expect(scope.fetch(new Request('https://cdn.jsdelivr.net/x'))).rejects.toThrow(/allowlist/);
    expect(real).toHaveBeenCalledTimes(1);
  });
});
