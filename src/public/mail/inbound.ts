// POST /api/email/inbound (ADR-0171): the Cloudflare Worker `impex-email` hands every message for our domain to this
// route. Answers (header X-IMPEX-Result on every one):
//   201 stored | 200 duplicate            only after the message and its search index are committed
//   422 unknown-recipient | mailbox-full | bad-message   permanent: the Worker may reject the message (setReject)
//   413 too-large                         permanent
//   401 unauthorized | 405 | 415          the caller is wrong
//   429 rate-limited | 503 unavailable    temporary: the Worker must throw so the sending server retries
// Nothing from the message (address, subject, body, name) or from the secret is ever logged.
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Accounts } from "../accounts.ts";
import { HttpError, readBody } from "../http.ts";
import { parseAddress } from "./address.ts";
import { parseMime } from "./mime.ts";
import type { MailStore } from "./store.ts";

export type InboundResult = "stored" | "duplicate" | "unknown-recipient" | "mailbox-full" | "bad-message" | "too-large" | "unauthorized" | "rate-limited" | "unavailable" | "method-not-allowed" | "unsupported-type";

export interface InboundOptions {
  store: MailStore;
  accounts: Pick<Accounts, "take" | "used" | "blind">;
  /** The accepted bearer secrets (two while one is being replaced). Empty: the route answers 404 as if it did not exist. */
  secrets: () => readonly string[];
  /** Largest raw message accepted, bytes. Cloudflare's own inbound limit is 25 MiB; ours is lower so base64 attachments fit our quotas. */
  maxBytes?: number;
  now?: () => number;
  log?: (message: string) => void;
  /** Called after the message is committed (notifications); a failure here never changes the answer. */
  onStored?: (account: string, id: string, folder: string, info: { bulk: boolean }) => void;
}

const digest = (s: string) => createHash("sha256").update(s).digest();
const decode = (v: string | string[] | undefined): string | undefined => {
  if (typeof v !== "string" || v.length > 600) return undefined;
  try { return decodeURIComponent(v); } catch { return undefined; }
};

function answer(res: ServerResponse, status: number, result: InboundResult) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "x-impex-result": result, "cache-control": "no-store" });
  res.end(JSON.stringify({ result }));
}

export function inboundMail(o: InboundOptions) {
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const max = o.maxBytes ?? 15 * 1024 * 1024;
  const AUTH_WINDOW = 60_000;

  function authorized(req: IncomingMessage): boolean {
    const header = req.headers.authorization ?? "";
    const m = /^Bearer (\S{16,512})$/.exec(header);
    if (!m) return false;
    const given = digest(m[1]!);
    // Every secret is compared (no early exit on the first match) so timing says nothing about which one fit.
    let ok = false;
    for (const s of o.secrets()) if (timingSafeEqual(given, digest(s))) ok = true;
    return ok;
  }

  return async function handle(req: IncomingMessage, res: ServerResponse, source: string): Promise<void> {
    const at = now();
    try {
      if (!o.secrets().length) throw new HttpError(404, "Not found.");
      const failKey = `mail-auth:${o.accounts.blind(source)}`;
      if (o.accounts.used(failKey, AUTH_WINDOW, at, true) >= 20) { req.resume(); return answer(res, 429, "rate-limited"); }
      if (!authorized(req)) {
        o.accounts.take([{ key: failKey, max: 1_000_000, window: AUTH_WINDOW, sliding: true }], at);
        req.resume();
        return answer(res, 401, "unauthorized");
      }
      if (req.method !== "POST") { res.setHeader("allow", "POST"); return answer(res, 405, "method-not-allowed"); }
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "message/rfc822") { req.resume(); return answer(res, 415, "unsupported-type"); }
      const envelopeTo = decode(req.headers["x-email-to"]);
      const envelopeFrom = (decode(req.headers["x-email-from"]) ?? "").trim().toLowerCase();
      const to = envelopeTo ? parseAddress(envelopeTo) : undefined;
      const account = to ? o.store.accountFor(`${to.local}@${to.domain}`, at) : undefined;
      if (!account) { req.resume(); return answer(res, 422, "unknown-recipient"); }
      if (envelopeFrom && !/^[^\s<>,;"\\]{1,254}$/.test(envelopeFrom)) { req.resume(); return answer(res, 422, "bad-message"); }
      // Limits before the body is read: one mailbox, one sender and the whole service each have a ceiling.
      const sender = envelopeFrom || "bounce";
      const allowed = o.accounts.take([
        { key: `mail-in:account:${account}`, max: 200, window: 3_600_000, sliding: true },
        { key: `mail-in:sender:${o.accounts.blind(sender)}`, max: 40, window: 600_000, sliding: true },
        { key: "mail-in:global", max: 2_000, window: 3_600_000, sliding: true },
      ], at);
      if (!allowed) { req.resume(); return answer(res, 429, "rate-limited"); }
      let raw: Buffer;
      try { raw = await readBody(req, max); } catch (e) {
        if (e instanceof HttpError && e.status === 413) { req.resume(); return answer(res, 413, "too-large"); }
        throw e;
      }
      if (!raw.length) return answer(res, 422, "bad-message");
      const parsed = parseMime(raw);
      if (!parsed.from && !parsed.messageId && !parsed.subject && !parsed.text && !parsed.html && !parsed.attachments.length) return answer(res, 422, "bad-message");
      const out = o.store.deliver(account, { envelopeFrom, envelopeTo: `${to!.local}@${to!.domain}`, raw, parsed, now: at });
      if (out.result === "duplicate") return answer(res, 200, "duplicate");
      if (out.result === "mailbox-full") return answer(res, 422, "mailbox-full");
      const h = parsed.headers;
      const bulk = h.has("list-unsubscribe") || /bulk|list|junk/i.test(h.get("precedence")?.[0] ?? "") || /^auto-/i.test(h.get("auto-submitted")?.[0] ?? "") || /^(?:no-?reply|do-?not-?reply|mailer-daemon)/i.test(parsed.from?.address ?? "");
      try { o.onStored?.(out.account, out.id, out.folder, { bulk }); } catch { log("Inbound mail was stored but its follow-up failed."); }
      return answer(res, 201, "stored");
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) { res.writeHead(404, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify({ error: "Not found." })); return; }
      log("Inbound mail could not be handled.");
      if (!res.headersSent) answer(res, 503, "unavailable");
    }
  };
}
