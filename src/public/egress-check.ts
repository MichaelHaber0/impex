// A public process that is meant to reach the web through the egress proxy (HTTPS_PROXY) only does so when Node is told
// to honour it: without NODE_USE_ENV_PROXY=1 every web search and page read fails with a network error while the rest
// of the service looks healthy (found live 2026-12-09). This names the mistake loudly at start.
export function egressWarnings(env: Record<string, string | undefined>): string[] {
  const proxy = (env.HTTPS_PROXY || env.https_proxy || "").trim();
  if (proxy && env.NODE_USE_ENV_PROXY !== "1") {
    return [`HTTPS_PROXY is set but NODE_USE_ENV_PROXY is not 1: Node ignores the proxy, so the public assistant's web search and page reads fail. Add Environment=NODE_USE_ENV_PROXY=1 to the service unit.`];
  }
  return [];
}
