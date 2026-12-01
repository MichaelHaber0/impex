import { z } from "zod";
import { fetchPublic, isBlockedHost, readCapped } from "../tools/builtin/fetch-url.ts";
import type { Tool } from "../tools/registry.ts";

export const apiMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export type ApiMethod = z.infer<typeof apiMethod>;

export function isPublicApiUrl(url: string): boolean {
  const parsed = URL.parse(url);
  if (!parsed) return false;
  const { protocol, hostname, username, password, search, hash } = parsed;
  return protocol === "https:" && !isBlockedHost(hostname) && !(username || password || search || hash);
}

const input = z.object({
  query: z.record(z.string().min(1).max(100), z.string().max(2000)).optional(),
  body: z.record(z.string(), z.json()).optional(),
}).strict();
const MAX_RESPONSE_BYTES = 24_000;

export function apiTool(o: {
  name: string; title: string; url: string; method: ApiMethod; onStatus?: (status: number) => void; credential?: () => { header: string; value: string }; fetch?: typeof globalThis.fetch;
}): Tool<z.infer<typeof input>> {
  return {
    name: `${o.name}__request`,
    group: o.name,
    description: `Call ${o.title} with ${o.method} at ${o.url}. Provide the query parameters and JSON fields documented for this endpoint.`,
    risk: o.method === "GET" ? "read_only" : "consequential",
    noReplay: o.method !== "GET",
    askWhenTainted: ({ query }) => Boolean(query && Object.keys(query).length),
    untrustedOutput: true,
    input: o.method === "GET" ? input.omit({ body: true }) : input,
    async run({ query, body }, ctx) {
      if (!isPublicApiUrl(o.url)) throw new Error("The connection endpoint must be a public HTTPS URL.");
      const url = new URL(o.url);
      for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
      if (url.href.length > 8192) throw new Error("The API request URL is too long.");
      const json = body ? JSON.stringify(body) : undefined;
      if (json && Buffer.byteLength(json) > 64_000) throw new Error("The API request body exceeds 64 KB.");
      const credential = o.credential?.();
      let res: Response;
      try {
        const init = {
          method: o.method,
          headers: { accept: "application/json, text/plain", ...(json ? { "content-type": "application/json" } : {}),
            ...(credential ? { [credential.header]: credential.value } : {}) },
          ...(json ? { body: json } : {}),
        };
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]);
        const request = o.fetch ?? ctx.fetch;
        res = request === globalThis.fetch ? await fetchPublic(url, signal, init) : await request(url, { ...init, signal, redirect: "error" });
      } catch {
        throw new Error(`${o.title} could not complete the request. Check the endpoint in Connectors.`);
      }
      if (!res.ok) {
        o.onStatus?.(res.status);
        await res.body?.cancel().catch(() => {});
        throw new Error(`${o.title} answered HTTP ${res.status}.`);
      }
      if (!res.body) {
        o.onStatus?.(res.status);
        return `HTTP ${res.status}`;
      }
      let response: Awaited<ReturnType<typeof readCapped>>;
      try {
        response = await readCapped(res, MAX_RESPONSE_BYTES);
      } catch {
        throw new Error(`${o.title} stopped sending its response.`);
      }
      o.onStatus?.(res.status);
      const value = credential?.value;
      const token = value?.replace(/^(?:Bearer|Basic)\s+/i, "");
      const redacted = value && token ? response.text.split(value).join("[REDACTED]").split(token).join("[REDACTED]") : response.text;
      return `HTTP ${res.status}\n${redacted}${response.cut ? "\n[Response truncated]" : ""}`;
    },
  };
}
