// Photon Beta email for the public accounts (ADR-0178), public-service side: the signed webhook route POST /api/email/photon and the
// small client for the billing broker's Photon routes (the public process has no network and no keys, ADR-0100).
//
// Rules that code enforces:
// - Only a request signed with the project's webhook secret is read at all; the project id in the event must be ours; the event id is
//   claimed in the database before any work, so a retry of the same event is a no-op (2xx) and a failure after the claim gives the claim back.
// - The account comes from the address the mail was sent TO (a lookup in our own address table), never from anything in the message.
// - Photon bills a message when it arrives, so every arrival is counted with the broker, stored or dropped. Excess mail (a flood to one
//   mailbox, one sender, or all of IMPEX) is dropped with 200 and counted, never answered with 429: Photon delivers events in order per
//   type, so a retry loop for one flooded mailbox would hold up everybody's mail.
// - Photon sends no SPF/DKIM results. A From address on our own domain is therefore never trusted (spam folder), and Photon's own spam
//   verdict is honoured. Nothing the message says is logged or put into a notification except through `oneLine`.
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { verifyWebhook, WebhookVerificationError } from "@photon-ai/api";
import { z } from "zod";
import type { Accounts } from "../accounts.ts";
import { HttpError, readBody } from "../http.ts";
import { parseAddress } from "./address.ts";
import type { Addr, ParsedAttachment, ParsedMail } from "./mime.ts";
import type { MailStore } from "./store.ts";

export type PhotonInboundResult = "stored" | "duplicate" | "ignored" | "unknown-recipient" | "dropped" | "invalid" | "unauthorized" | "rate-limited" | "unavailable" | "method-not-allowed";

// ---- The broker's Photon routes ----

export interface PhotonBroker {
  /** An attachment of a received message: bytes, name and type, "too-large" over the limit, undefined when it cannot be had. */
  attachment(id: string): Promise<{ bytes: Buffer; name: string; type: string } | "too-large" | undefined>;
  /** Tells the broker that mail arrived (Photon bills it): a count only. */
  noteInbound(units: number): Promise<void>;
  /** What Photon says happened to a sent message, for the case that a delivery event was lost. */
  message(id: string): Promise<{ status: string; failureCode?: string; confirmedRecipients?: number } | undefined>;
  /** Credit, limits and readiness for the owner's status view (counts and cents only). */
  status(): Promise<PhotonMailStatus | undefined>;
}
export interface PhotonMailStatus {
  provider: "photon"; ready: boolean; reason?: string; sendEnabled: boolean; domain: string; killed: boolean; providerPaused: boolean;
  credit: { inUnits: number; outUnits: number; localCents: number; providerUsageCents: number | null; providerCreditCents: number | null; budgetCents: number; reserveCents: number; remainingCents: number; stopped: boolean; stopReason: string | null; day: { date: string; outUnits: number; limit: number; userLimit: number } };
}

export function brokerPhoton(o: { base?: string; fetch?: typeof fetch } = {}): PhotonBroker {
  const base = o.base ?? "http://127.0.0.1:7711";
  const f = o.fetch ?? fetch;
  return {
    async attachment(id) {
      try {
        const r = await f(`${base}/v1/mail/photon/attachment/${encodeURIComponent(id)}`, { redirect: "error", signal: AbortSignal.timeout(30_000) });
        if (r.status === 413) return "too-large";
        if (!r.ok) return undefined;
        const bytes = Buffer.from(await r.arrayBuffer());
        const dec = (v: string | null, fallback: string) => { try { return v ? decodeURIComponent(v) : fallback; } catch { return fallback; } };
        return { bytes, name: dec(r.headers.get("x-impex-name"), "attachment").slice(0, 200), type: dec(r.headers.get("x-impex-type"), "application/octet-stream").slice(0, 100) };
      } catch { return undefined; }
    },
    async noteInbound(units) {
      try { await f(`${base}/v1/mail/photon/inbound`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ units }), redirect: "error", signal: AbortSignal.timeout(2000) }); } catch { /* a count only */ }
    },
    async message(id) {
      try {
        const r = await f(`${base}/v1/mail/photon/message/${encodeURIComponent(id)}`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
        return r.ok ? ((await r.json()) as { status: string; failureCode?: string; confirmedRecipients?: number }) : undefined;
      } catch { return undefined; }
    },
    async status() {
      try {
        const r = await f(`${base}/v1/mail/photon/status`, { redirect: "error", signal: AbortSignal.timeout(2000) });
        return r.ok ? ((await r.json()) as PhotonMailStatus) : undefined;
      } catch { return undefined; }
    },
  };
}

// ---- The webhook payloads (the fields we use; everything else is ignored) ----

const text = (max: number) => z.string().max(max);
const mailbox = z.object({ address: text(320), name: text(500).optional() }).passthrough();
const addressing = z.object({ from: mailbox, to: z.array(mailbox).max(200).optional(), cc: z.array(mailbox).max(200).optional(), replyTo: z.array(mailbox).max(20).optional() }).passthrough();
const user = z.object({ id: z.string().min(1).max(200), handle: text(320), platform: z.literal("email"), metadata: z.object({ displayName: text(500).optional() }).passthrough().optional() }).passthrough();
const emailMeta = z.object({ originalHtml: z.string().max(2_000_000).optional(), subject: text(5000).optional(), contentDisposition: text(40).optional(), contentId: text(300).optional(), related: z.boolean().optional() }).passthrough();
const contentMeta = z.object({ email: emailMeta.optional() }).passthrough();
const part = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), format: text(40), text: z.string().max(2_000_000), metadata: contentMeta.optional() }).passthrough(),
  z.object({ type: z.literal("attachment"), attachmentId: z.string().regex(/^pho_[\w-]{1,120}$/), metadata: contentMeta.optional() }).passthrough(),
]);
const content = z.union([
  z.object({ type: z.literal("group"), parts: z.array(z.object({ type: z.string() }).passthrough()).max(80), metadata: contentMeta.optional() }).passthrough(),
  part,
]);
const spam = z.object({ status: text(60), confidence: z.number().optional() }).passthrough();
const receivedMessage = z.object({
  id: z.string().regex(/^pho_[\w-]{1,120}$/), projectId: z.string(), platform: z.literal("email"), status: z.literal("received"),
  parentMessageId: z.string().regex(/^pho_[\w-]{1,120}$/).optional(),
  sentBy: user, receivedBy: user,
  space: z.object({ id: z.string().regex(/^pho_[\w-]{1,120}$/), details: z.object({ latestAddressing: addressing.optional() }).passthrough().optional() }).passthrough(),
  content, metadata: z.object({ spam: spam.optional(), email: emailMeta.optional() }).passthrough().optional(),
  createdAt: z.string().optional(),
}).passthrough();
const outcome = z.object({
  id: z.string().regex(/^pho_[\w-]{1,120}$/), projectId: z.string(), platform: z.string(), status: z.string(),
  failure: z.object({ code: text(80).optional() }).passthrough().optional(),
  acceptance: z.object({ code: text(80).optional(), confirmedRecipientCount: z.number().int().optional() }).passthrough().optional(),
}).passthrough();
const envelope = z.object({ id: z.string().regex(/^pho_evt_[\w-]{1,120}$/), type: text(100), data: z.object({ projectId: z.string().optional(), object: z.unknown().optional() }).passthrough() }).passthrough();

const clean = (s: string | undefined, max: number) => (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const addr = (m: { address: string; name?: string | undefined }): Addr | undefined => {
  const p = parseAddress(m.address);
  return p ? { address: `${p.local}@${p.domain}`, name: clean(m.name, 100) } : undefined;
};
const NO_REPLY = /^(?:no-?reply|do-?not-?reply|mailer-daemon|notifications?|bounce)/i;

export interface PhotonInboundOptions {
  store: MailStore;
  accounts: Pick<Accounts, "take" | "used" | "blind">;
  broker: PhotonBroker;
  /** Photon project that holds the email domain (pho_prj_...). */
  projectId: string;
  /** The webhook destination's signing secrets (two while one is being replaced). Empty: the route answers 404 as if it did not exist. */
  secrets: () => readonly string[];
  /** The domain of account addresses, and the domain connected to Photon when it is a subdomain of it. */
  domain: string;
  photonDomain?: string;
  maxBytes?: number;
  now?: () => number;
  log?: (message: string) => void;
  /** After a message is committed (notifications); a failure here never changes the answer. */
  onStored?: (account: string, id: string, folder: string, info: { bulk: boolean }) => void;
  /** After a delivery result is recorded for a message of `account`. */
  onDelivery?: (account: string) => void;
}

export function photonInbound(o: PhotonInboundOptions) {
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const max = o.maxBytes ?? 15 * 1024 * 1024;
  const own = new Set([o.domain.toLowerCase(), (o.photonDomain ?? o.domain).toLowerCase()]);
  const AUTH_WINDOW = 60_000;

  const answer = (res: ServerResponse, status: number, result: PhotonInboundResult) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "x-impex-result": result, "cache-control": "no-store" });
    res.end(JSON.stringify({ result }));
  };

  function signed(bytes: Buffer, headers: IncomingHttpHeaders): boolean {
    let ok = false;
    for (const secret of o.secrets()) {
      try { verifyWebhook(bytes, headers, { secret }); ok = true; } catch (e) { if (!(e instanceof WebhookVerificationError)) return false; }
    }
    return ok;
  }

  /** The account an address belongs to, treating `name@photon-domain` as `name@domain`. */
  function accountOf(address: string): string | undefined {
    const p = parseAddress(address);
    if (!p || !own.has(p.domain)) return undefined;
    return o.store.accountFor(`${p.local}@${o.domain.toLowerCase()}`, now());
  }

  async function onReceived(raw: unknown): Promise<PhotonInboundResult> {
    const parsedMsg = receivedMessage.safeParse(raw);
    if (!parsedMsg.success) return "invalid";
    const m = parsedMsg.data;
    if (m.projectId !== o.projectId) return "ignored";
    const at = now();
    // Photon bills this message from the moment it arrived: count it whatever happens next.
    await o.broker.noteInbound(1);
    const account = accountOf(m.receivedBy.handle);
    if (!account) return "unknown-recipient";
    const addressingOf = m.space.details?.latestAddressing;
    const fromAddr = addr({ address: addressingOf?.from.address ?? m.sentBy.handle, name: addressingOf?.from.name ?? m.sentBy.metadata?.displayName });
    const sender = fromAddr?.address ?? clean(m.sentBy.handle, 254).toLowerCase();
    const allowed = o.accounts.take([
      { key: `mail-in:account:${account}`, max: 200, window: 3_600_000, sliding: true },
      { key: `mail-in:sender:${o.accounts.blind(sender)}`, max: 40, window: 600_000, sliding: true },
      { key: "mail-in:global", max: 2_000, window: 3_600_000, sliding: true },
    ], at);
    if (!allowed) { log("Photon mail dropped: a receiving limit is used up."); return "dropped"; }

    // Body and attachments.
    const parts: z.infer<typeof part>[] = [];
    let subject = "";
    const top = m.content as { type: string; parts?: unknown[]; metadata?: z.infer<typeof contentMeta> };
    subject = top.metadata?.email?.subject ?? m.metadata?.email?.subject ?? "";
    for (const p of top.type === "group" ? (top.parts ?? []) : [top]) {
      const ok = part.safeParse(p);
      if (ok.success) { parts.push(ok.data); subject ||= ok.data.metadata?.email?.subject ?? ""; }
    }
    let bodyText = "", bodyHtml = "";
    const attachments: ParsedAttachment[] = [];
    const problems: string[] = [];
    let used = 0;
    for (const p of parts) {
      if (p.type === "text") {
        if (p.format === "html") { bodyHtml ||= p.text; continue; }
        if (!bodyText) { bodyText = p.text; if (p.metadata?.email?.originalHtml) bodyHtml = p.metadata.email.originalHtml; }
        continue;
      }
      if (attachments.length >= 10) { problems.push("too many attachments"); continue; }
      const got = await o.broker.attachment(p.attachmentId);
      if (!got) { problems.push("an attachment could not be fetched"); continue; }
      if (got === "too-large" || used + got.bytes.length > max) { problems.push("an attachment was too large"); continue; }
      used += got.bytes.length;
      const meta = p.metadata?.email;
      attachments.push({ name: got.name, type: got.type, bytes: got.bytes, inline: meta?.contentDisposition === "inline", ...(meta?.contentId ? { cid: meta.contentId } : {}) });
    }
    if (!bodyText && !bodyHtml && !attachments.length) bodyText = subject;

    // Who vouches for the sender: nobody here, so own-domain claims and Photon's spam verdict decide.
    const senderDomain = sender.split("@")[1] ?? "";
    const verdictStatus = m.metadata?.spam?.status ?? "";
    const verdict: { folder: "inbox" | "spam"; flag?: string; suspect?: string } =
      own.has(senderDomain) ? { folder: "spam", flag: `claims to be from ${senderDomain} but cannot be verified` } :
      /spam|junk|phish|malicious/i.test(verdictStatus) && !/not[_ -]?spam|ham|clean|legit/i.test(verdictStatus) ? { folder: "spam", flag: "was marked as spam by the mail provider" } :
      !fromAddr ? { folder: "spam", flag: "has no usable From address" } : { folder: "inbox" };

    const parent = m.parentMessageId ? o.store.photonParent(account, m.parentMessageId) : undefined;
    const to = (addressingOf?.to ?? []).map(addr).filter((a): a is Addr => Boolean(a)).slice(0, 20);
    const parsed: ParsedMail = {
      headers: new Map(), from: fromAddr, to: to.length ? to : [{ address: clean(m.receivedBy.handle, 254).toLowerCase(), name: "" }],
      cc: (addressingOf?.cc ?? []).map(addr).filter((a): a is Addr => Boolean(a)).slice(0, 20),
      replyTo: addressingOf?.replyTo?.[0] ? addr(addressingOf.replyTo[0]) : undefined,
      subject: clean(subject, 500), messageId: `${m.id}@photon`,
      inReplyTo: m.parentMessageId ? (parent?.messageId ?? `${m.parentMessageId}@photon`) : undefined,
      references: [], date: Date.parse(m.createdAt ?? "") || at,
      text: bodyText, html: bodyHtml, attachments, truncated: false, problems,
    };
    const out = o.store.deliver(account, { envelopeFrom: sender, envelopeTo: clean(m.receivedBy.handle, 254).toLowerCase(), raw: Buffer.alloc(0), parsed, now: at, verdict, link: { photonId: m.id, space: m.space.id } });
    if (out.result === "duplicate") return "duplicate";
    if (out.result === "mailbox-full") { log("Photon mail dropped: a mailbox is full."); return "dropped"; }
    const bulk = NO_REPLY.test(fromAddr?.address.split("@")[0] ?? "");
    try { o.onStored?.(out.account, out.id, out.folder, { bulk }); } catch { log("Inbound mail was stored but its follow-up failed."); }
    return "stored";
  }

  function outcomeEvent(type: string, raw: unknown): PhotonInboundResult {
    const p = outcome.safeParse(raw);
    if (!p.success) return "invalid";
    const m = p.data;
    if (m.projectId !== o.projectId || m.platform !== "email") return "ignored";
    const state = type === "message.delivered" ? "delivered" : type === "message.accepted" ? "partial" : "failed";
    const detail = state === "failed" ? (m.failure?.code ?? "failed") : state === "partial" ? (m.acceptance?.code ?? "delivery_partially_confirmed") : "delivered";
    const r = o.store.recordDelivery(m.id, state, detail, m.acceptance?.confirmedRecipientCount, now());
    if (!r) return "ignored";
    if (r.changed) { try { o.onDelivery?.(r.account); } catch { log("A delivery follow-up failed."); } }
    return "stored";
  }

  return async function handle(req: IncomingMessage, res: ServerResponse, source: string): Promise<void> {
    const at = now();
    let claimed: string | undefined;
    try {
      if (!o.secrets().length) throw new HttpError(404, "Not found.");
      if (o.accounts.used(`mail-auth:photon:${o.accounts.blind(source)}`, AUTH_WINDOW, at, true) >= 20) { req.resume(); return answer(res, 429, "rate-limited"); }
      if (req.method !== "POST") { res.setHeader("allow", "POST"); return answer(res, 405, "method-not-allowed"); }
      let bytes: Buffer;
      try { bytes = await readBody(req, 1024 * 1024); } catch (e) { if (e instanceof HttpError && e.status === 413) return answer(res, 400, "invalid"); throw e; }
      const id = req.headers["webhook-id"];
      if (typeof id !== "string" || !/^pho_evt_[\w-]{1,120}$/.test(id) || !signed(bytes, req.headers)) {
        o.accounts.take([{ key: `mail-auth:photon:${o.accounts.blind(source)}`, max: 1_000_000, window: AUTH_WINDOW, sliding: true }], at);
        return answer(res, 401, "unauthorized");
      }
      let payload: unknown;
      try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return answer(res, 400, "invalid"); }
      const ev = envelope.safeParse(payload);
      if (!ev.success || ev.data.id !== id) return answer(res, 400, "invalid");
      const { type, data } = ev.data;
      const interesting = type === "message.received" || type === "message.delivered" || type === "message.accepted" || type === "message.failed" || type === "platform.sending.paused" || type === "platform.sending.resumed";
      if (!interesting) return answer(res, 200, "ignored");
      if (data.projectId && data.projectId !== o.projectId) return answer(res, 200, "ignored");
      if (!o.store.claimEvent(id, at)) return answer(res, 200, "duplicate");
      claimed = id;
      let result: PhotonInboundResult;
      if (type === "message.received") {
        // Another platform's message in the same project (iMessage) is not ours: it is left to the iMessage route.
        const obj = data.object as { platform?: unknown } | undefined;
        result = obj?.platform === "email" ? await onReceived(data.object) : "ignored";
      } else if (type.startsWith("platform.sending.")) {
        const obj = data.object as { platform?: unknown } | undefined;
        if (obj?.platform === "email") o.store.setMeta("photon-sending", type.endsWith("paused") ? "paused" : "resumed", at);
        result = "stored";
      } else result = outcomeEvent(type, data.object);
      if (result === "invalid") { o.store.releaseEvent(id); claimed = undefined; return answer(res, 400, "invalid"); }
      claimed = undefined;
      return answer(res, 200, result);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) { res.writeHead(404, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify({ error: "Not found." })); return; }
      if (claimed) o.store.releaseEvent(claimed);
      log("A Photon mail event could not be handled.");
      if (!res.headersSent) answer(res, 503, "unavailable");
    }
  };
}
