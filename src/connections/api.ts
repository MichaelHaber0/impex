import { z } from "zod";
import { fetchPublic, isBlockedHost, readCapped } from "../tools/builtin/fetch-url.ts";
import { requestAtOwnRepo } from "../tools/builtin/own-repo.ts";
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

// Connection errors that mean the request never left this computer: no connection was made.
const NEVER_SENT = /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)$/;

/**
 * Why a request got no answer, in words the outcome classifier reads (ADR-0094, E-25): a request refused before a
 * connection was made names its code ("could not be reached (ECONNREFUSED)": certainly not done), anything else (a
 * reset, a time limit, a body that went out and no answer came back) is "did not answer": for a write, the service
 * may have acted. Before, every failure here read "could not be reached", so a payment that timed out after being
 * sent was reported as never sent.
 */
export function noAnswer(title: string, e: unknown): Error {
  const codes: string[] = [];
  const seen = new Set<unknown>();
  const walk = (x: unknown, depth: number) => {
    if (!x || typeof x !== "object" || seen.has(x) || depth > 4) return;
    seen.add(x);
    const { code, name, cause, errors } = x as { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
    if (typeof code === "string") codes.push(code);
    if (name === "TimeoutError") codes.push("timed out");
    walk(cause, depth + 1);
    if (Array.isArray(errors)) for (const inner of errors) walk(inner, depth + 1);
  };
  walk(e, 0);
  const refused = codes.find((c) => NEVER_SENT.test(c));
  if (refused) return new Error(`${title} could not be reached (${refused}). Check the connection under Connectors.`);
  // The public-fetch guard refuses some addresses before connecting: its own words say so.
  const message = e instanceof Error ? e.message : String(e);
  if (/^(?:Public HTTP requires|Only https pages|Public web lookup resolved)/.test(message)) return new Error(`${title}: ${message}`);
  const why = [...new Set(codes)].slice(0, 2).join(", ");
  return new Error(`${title} did not answer${why ? ` (${why})` : ""}: the request may have reached it before the connection was lost.`);
}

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
      const own = requestAtOwnRepo(o.method, url.href, json);
      if (own) throw new Error(own);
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
      } catch (e) {
        throw noAnswer(o.title, e);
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
        // The status already said the request was accepted: the action happened, only the rest of the answer is lost.
        o.onStatus?.(res.status);
        return `HTTP ${res.status}\n[The connection ended before the whole response arrived.]`;
      }
      o.onStatus?.(res.status);
      const value = credential?.value;
      const token = value?.replace(/^(?:Bearer|Basic)\s+/i, "");
      const redacted = value && token ? response.text.split(value).join("[REDACTED]").split(token).join("[REDACTED]") : response.text;
      return `HTTP ${res.status}\n${redacted}${response.cut ? "\n[Response truncated]" : ""}`;
    },
  };
}

// ---------- an API reached by its base address (ADR-0092): every documented endpoint under it, not one fixed call ----------

/** What an API connection keeps besides its base address and its key (nothing here is secret). */
export const apiBase = z.object({
  /** Fixed headers the API wants on every request (a version, an Accept type). */
  headers: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,79}$/), z.string().regex(/^[\x20-\x7e]{1,200}$/)).optional(),
  /** A read under the base that needs the key and changes nothing: proves the key works. */
  probe: z.string().regex(/^\/[\x21-\x7e]{0,300}$/).optional(),
  docs: z.string().url().max(300).optional(),
  /** The API can move or spend money: a request that is not a read always asks first. */
  money: z.boolean().optional(),
}).strict();
export type ApiBase = z.infer<typeof apiBase>;

/**
 * The address of one request: `path` under `base`, never anywhere else. A path that climbs out ("/../x"), names
 * another host ("//evil.example", "https://...") or carries its own query or fragment is refused; the query comes
 * as separate values.
 */
export function joinApiUrl(base: string, path: string, query?: Record<string, string>): URL {
  if (!isPublicApiUrl(base)) throw new Error("The connection endpoint must be a public HTTPS URL.");
  const root = new URL(base);
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || /[\\?#\s]/.test(path) || path.length > 2000) {
    throw new Error('Give the path under the API\'s base address, starting with "/", and the query as separate values.');
  }
  const rootPath = root.pathname.replace(/\/+$/, "");
  const url = new URL(root.origin + rootPath + path);
  if (url.origin !== root.origin || url.username || url.password || !(url.pathname === rootPath || url.pathname.startsWith(`${rootPath}/`))) {
    throw new Error("That path leaves this API's base address, so it was not requested.");
  }
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
  if (url.href.length > 8192) throw new Error("The API request URL is too long.");
  return url;
}

interface BaseOptions {
  name: string; title: string; base: string; api: ApiBase;
  credential?: () => { header: string; value: string };
  onStatus?: (status: number) => void;
  fetch?: typeof globalThis.fetch;
}

async function send(o: BaseOptions, method: ApiMethod, url: URL, json: string | undefined, signal: AbortSignal, ambient: typeof globalThis.fetch): Promise<Response> {
  const credential = o.credential?.();
  const init = {
    method,
    headers: { accept: "application/json, text/plain", ...(o.api.headers ?? {}), ...(json ? { "content-type": "application/json" } : {}),
      ...(credential ? { [credential.header]: credential.value } : {}) },
    ...(json ? { body: json } : {}),
  };
  const request = o.fetch ?? ambient;
  // A redirect is an error: the key is sent to the base address only.
  return request === globalThis.fetch ? await fetchPublic(url, signal, init) : await request(url, { ...init, signal, redirect: "error" });
}

function scrub(text: string, value: string | undefined): string {
  if (!value) return text;
  const token = value.replace(/^\S+\s+(?=\S)/, ""); // the key without "Bearer " or another scheme word
  return text.split(value).join("[REDACTED]").split(token).join("[REDACTED]");
}

export type ProbeResult = { ok: true; status: number } | { ok: false; status?: number; reason: "rejected" | "denied" | "missing" | "unreachable" | "failed" };

/** One harmless read with the key. `rejected`: the API says the key is wrong (401); `denied`: the key lacks the right (403). */
export async function probeApi(o: BaseOptions, signal: AbortSignal, ambient: typeof globalThis.fetch = globalThis.fetch): Promise<ProbeResult> {
  if (!o.api.probe) return { ok: false, reason: "missing" };
  let res: Response;
  try {
    const [path, search] = o.api.probe.split("?") as [string, string | undefined];
    res = await send(o, "GET", joinApiUrl(o.base, path, search ? Object.fromEntries(new URLSearchParams(search)) : undefined), undefined, signal, ambient);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  await res.body?.cancel().catch(() => {});
  if (res.ok) return { ok: true, status: res.status };
  return { ok: false, status: res.status, reason: res.status === 401 ? "rejected" : res.status === 403 ? "denied" : res.status === 404 ? "missing" : "failed" };
}

const readInput = z.object({
  path: z.string().min(1).max(2000).describe('The endpoint under the base address, starting with "/", e.g. "/v1/customers".'),
  query: z.record(z.string().min(1).max(100), z.string().max(2000)).optional().describe("Query parameters, as documented for the endpoint."),
}).strict();
const writeInput = readInput.extend({
  method: z.enum(["POST", "PUT", "PATCH", "DELETE"]),
  body: z.record(z.string(), z.json()).optional().describe("The JSON body, as documented for the endpoint."),
}).strict();

/**
 * The two tools of an API connection: `<name>__read` (GET, read-only) and `<name>__write` (everything that changes
 * something: consequential, never replayed). Both stay under the base address; the key never appears in a result.
 */
export function apiBaseTools(o: BaseOptions): [Tool<z.infer<typeof readInput>>, Tool<z.infer<typeof writeInput>>] {
  const docs = o.api.docs ? ` Endpoints are documented at ${o.api.docs}.` : "";
  async function run(method: ApiMethod, input: { path: string; query?: Record<string, string> | undefined; body?: Record<string, unknown> | undefined }, ctx: { signal: AbortSignal; fetch: typeof globalThis.fetch }): Promise<string> {
    const url = joinApiUrl(o.base, input.path, input.query);
    const json = input.body ? JSON.stringify(input.body) : undefined;
    if (json && Buffer.byteLength(json) > 64_000) throw new Error("The API request body exceeds 64 KB.");
    const own = requestAtOwnRepo(method, url.href, json);
    if (own) throw new Error(own);
    const value = o.credential?.().value;
    let res: Response;
    try {
      res = await send(o, method, url, json, AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]), ctx.fetch);
    } catch (e) {
      throw noAnswer(o.title, e);
    }
    o.onStatus?.(res.status);
    let response: Awaited<ReturnType<typeof readCapped>>;
    try {
      response = res.body ? await readCapped(res, MAX_RESPONSE_BYTES) : { text: "", cut: false };
    } catch {
      // The status is known; only the rest of the answer was lost. A 2xx write did happen; an error keeps its status.
      if (res.ok) return `HTTP ${res.status}\n[The connection ended before the whole response arrived.]`;
      throw new Error(`${o.title} answered HTTP ${res.status} (the rest of the response was lost).`);
    }
    const text = `HTTP ${res.status}${response.text ? `\n${scrub(response.text, value)}` : ""}${response.cut ? "\n[Response truncated]" : ""}`;
    // The API's own error text is what tells the model which field was wrong: it is kept, scrubbed.
    if (!res.ok) throw new Error(`${o.title} answered ${text.slice(0, 2000)}`);
    return text;
  }
  const read: Tool<z.infer<typeof readInput>> = {
    name: `${o.name}__read`,
    group: o.name,
    description: `Read from ${o.title}'s API: a GET request under ${o.base}.${docs}`,
    risk: "read_only",
    untrustedOutput: true,
    input: readInput,
    run: (input, ctx) => run("GET", input, ctx),
  };
  const write: Tool<z.infer<typeof writeInput>> = {
    name: `${o.name}__write`,
    group: o.name,
    description: `Change something through ${o.title}'s API: POST, PUT, PATCH or DELETE under ${o.base}.${docs}${o.api.money ? " This service can move or spend money: every call asks Michael first." : ""}`,
    risk: "consequential",
    noReplay: true,
    untrustedOutput: true,
    ...(o.api.money ? { mustAsk: (input: z.infer<typeof writeInput>) => `${o.title} can move or spend money, so ${input.method} ${input.path} needs Michael's yes.` } : {}),
    input: writeInput,
    run: (input, ctx) => run(input.method, input, ctx),
  };
  return [read, write];
}
