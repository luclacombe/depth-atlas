// Host allowlist for the signals workers. Why a worker needs its own: a <meta> CSP does not reach a dedicated worker
// loaded from a URL. The worker's policy would come from its script's response headers, which GitHub Pages cannot
// set, so without this a worker could fetch from anywhere.
// Since M5 the workers fetch nothing but ONNX Runtime's own files: model bytes come from the page's ModelStore
// (docs/spec/engine.md §3.3), so the list is the app's origin alone.

/** True if a signals worker may fetch `url`: the app's own origin only. */
export function allowedUrl(url: string, origin: string): boolean {
  try {
    return new URL(url, origin).origin === origin;
  } catch {
    return false;
  }
}

/** Replace the worker's fetch with one that rejects URLs outside the allowlist. Install before anything fetches.
 * Redirects are followed by the network stack and not re-checked here (the app's origin does not redirect). */
export function installFetchAllowlist(scope: { fetch: typeof fetch; location: { origin: string } }) {
  const native = scope.fetch.bind(scope);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!allowedUrl(url, scope.location.origin))
      return Promise.reject(new TypeError(`blocked by the app's host allowlist: ${url}`));
    return native(input, init);
  };
}
