// Host allowlist for the signals worker: the same hosts as the CSP's connect-src (vite.config.ts).
// Why the worker needs its own: a <meta> CSP does not reach a dedicated worker loaded from a URL. The worker's
// policy would come from its script's response headers, which GitHub Pages cannot set, so without this the
// worker (where every network request of the app happens) could fetch from anywhere.

/** True if the signals worker may fetch `url`: its own origin, Hugging Face (huggingface.co and *.hf.co, the CDN
 * it redirects to), or local blob:/data: URLs. */
export function allowedUrl(url: string, origin: string): boolean {
  let u: URL;
  try {
    u = new URL(url, origin);
  } catch {
    return false;
  }
  if (u.protocol === 'blob:' || u.protocol === 'data:') return true;
  if (u.origin === origin) return true;
  return u.protocol === 'https:' && (u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co'));
}

/** Replace the worker's fetch with one that rejects URLs outside the allowlist. Install before transformers.js
 * loads. Redirects are followed by the network stack and not re-checked here (Hugging Face redirects to its own
 * CDN). */
export function installFetchAllowlist(scope: { fetch: typeof fetch; location: { origin: string } }) {
  const native = scope.fetch.bind(scope);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!allowedUrl(url, scope.location.origin))
      return Promise.reject(new TypeError(`blocked by the app's host allowlist: ${url}`));
    return native(input, init);
  };
}
