// The one door every observer read goes through (ADR-0186). An observer sees and reports; it never changes anything on
// the other side. That is enforced here, in code, not asked of the model:
//  - there is no method argument: the only request this module can make is GET;
//  - https only, a public address only (the same destination guard as fetch_url), no credentials in the URL;
//  - a redirect is an error (a token must go to the address it was given for, never to wherever a server points);
//  - the secret is cut out of everything that comes back, and out of every error text.
// Tests (observer-guard.test.ts) also scan this folder's source for any other HTTP verb.
import { fetchPublic, readCapped } from "../tools/builtin/fetch-url.ts";

export class ObserverRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObserverRefusal";
  }
}

export interface ObserverReply { status: number; text: string; cut: boolean; headers: Headers }

export function isObservableUrl(url: URL | string): boolean {
  const parsed = typeof url === "string" ? URL.parse(url) : url;
  return Boolean(parsed && parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.hash);
}

/** Replace a secret (and the bare token inside "Bearer xyz") wherever it appears in a text. */
export function scrubSecret(text: string, secret: string | undefined): string {
  if (!secret) return text;
  let out = text.split(secret).join("[REDACTED]");
  const bare = secret.replace(/^\S+\s+(?=\S)/, "");
  if (bare !== secret && bare.length >= 6) out = out.split(bare).join("[REDACTED]");
  try {
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join("[REDACTED]");
  } catch { /* an unpaired surrogate cannot be encoded: nothing more to scrub */ }
  return out;
}

export async function observerGet(o: {
  url: URL;
  headers?: Record<string, string>;
  /** Cut out of the answer and of any error. */
  secret?: string;
  signal: AbortSignal;
  fetch?: typeof globalThis.fetch;
  maxBytes?: number;
  title?: string;
}): Promise<ObserverReply> {
  const title = o.title ?? "The service";
  if (!isObservableUrl(o.url)) throw new ObserverRefusal(`${title}: an observer reads over https at a public address, without a password in the address.`);
  const signal = AbortSignal.any([o.signal, AbortSignal.timeout(30_000)]);
  const init = { method: "GET" as const, headers: { accept: "application/json, text/calendar, application/xml, text/xml, text/plain, text/html;q=0.8", ...o.headers } };
  let res: Response;
  try {
    res = o.fetch && o.fetch !== globalThis.fetch
      ? await o.fetch(o.url, { ...init, signal, redirect: "error" })
      : await fetchPublic(o.url, signal, init);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(scrubSecret(`${title} did not answer: ${message}`, o.secret));
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    throw new ObserverRefusal(`${title} redirected the request (HTTP ${res.status}). An observer never follows a redirect: use the address the service documents.`);
  }
  let body: { text: string; cut: boolean };
  try {
    body = await readCapped(res, o.maxBytes ?? 200_000);
  } catch {
    throw new Error(`${title} answered HTTP ${res.status} but the connection ended before the whole answer arrived.`);
  }
  const text = scrubSecret(body.text, o.secret);
  if (!res.ok) throw new Error(`${title} answered HTTP ${res.status}${text ? `: ${text.replace(/\s+/g, " ").slice(0, 300)}` : "."}`);
  return { status: res.status, text, cut: body.cut, headers: res.headers };
}
