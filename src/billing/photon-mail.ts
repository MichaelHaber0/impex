// Email through Photon Beta for the public accounts (ADR-0178), in the billing broker. The public process has no network and no keys
// (ADR-0100): it asks this module, which holds the Photon API key, checks every request again (the public side is not trusted),
// counts the cost in the credit ledger BEFORE calling Photon, and answers "sent" only when Photon accepted the message and gave its id.
//
// Money rules (docs/native-email.md, "Billing protection"): nothing is sent unless the owner switched sending on AND set a budget in
// cents; each recipient counts $0.001 (the Free plan's rate; a cheaper plan only makes the estimate high); the larger of our count and
// Photon's own usage figure is what is compared with the budget; a reserve stays untouched; a stop persists. Inbound mail is billed by
// Photon on arrival and cannot be refused here; it is counted, and an optional kill switch can disconnect the domain at the hard stop.
//
// Truth rules: a timeout or lost answer is "unknown" and is never retried by IMPEX (the draft could have gone out) except inside one
// request with the SAME Idempotency-Key, which Photon documents as safe (it returns the first result). Delivery is a separate fact,
// read later from webhook events or `message()`.
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { PhotonCreditLedger, type CreditDecision } from "./photon-credit.ts";

export const MAX_PHOTON_MAIL_BODY = 8 * 1024 * 1024;
const MAX_RECIPIENTS = 5;
const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_INBOUND_ATTACHMENT = 10 * 1024 * 1024;
const STALE_AFTER = 15 * 60_000;

const email = z.string().max(254).regex(/^[a-z0-9._%+'-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const oneLine = (max: number) => z.string().min(1).max(max).refine((s) => !/[\r\n\u0000-\u001f]/.test(s), "line breaks");
const photonId = z.string().regex(/^pho_[\w-]{1,120}$/);

const requestSchema = (domain: string) => z.object({
  from: z.string().max(254).regex(new RegExp(`^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]@${domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)),
  to: z.array(email).min(1).max(MAX_RECIPIENTS),
  subject: oneLine(300),
  text: z.string().min(1).max(100_000),
  /** A reply: the Photon space and message of the mail being answered (both came from a verified webhook event). */
  thread: z.object({ space: photonId, parent: photonId }).strict().optional(),
  // The public service's own threading headers. Photon's send request takes no custom headers (it threads by `thread`), so they are
  // accepted and not forwarded; refusing them refused every draft, since each one carries its own Message-ID.
  messageId: z.string().max(300).optional(),
  inReplyTo: z.string().max(300).optional(),
  references: z.array(z.string().max(300)).max(50).optional(),
  idempotencyKey: z.string().regex(/^impex-[a-f0-9]{32}$/),
  user: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/),
  files: z.array(z.object({ name: oneLine(120), type: z.string().regex(/^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/i).max(100), data: z.string().max(Math.ceil(MAX_FILE_BYTES * 1.4)).regex(/^[A-Za-z0-9+/=]*$/) }).strict()).max(MAX_FILES).default([]),
}).strict();

export class PhotonApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, code?: string) { super(`Photon answered ${status}${code ? ` ${code}` : ""}`); this.status = status; this.code = code; }
}

/** The few Photon calls the mail module makes (src/billing/photon-mail-api.ts implements them over the SDK; tests fake them). */
export interface PhotonMailApi {
  user(handle: string): Promise<{ id: string }>;
  space(participantIds: string[], actorId: string): Promise<{ id: string }>;
  upload(bytes: Buffer, name: string, type: string, key: string): Promise<{ id: string }>;
  send(body: { spaceId: string; senderId: string; content: unknown; email: { to: { address: string }[]; subject: string; replyTo?: { address: string }[] }; parentMessageId?: string }, key: string): Promise<{ id: string; status: string; failureCode?: string }>;
  message(id: string): Promise<{ id: string; status: string; failureCode?: string; confirmedRecipients?: number }>;
  attachment(id: string, maxBytes: number): Promise<{ bytes: Buffer; name: string; type: string } | "too-large">;
  policy(): Promise<{ paused: boolean; organizationPaused: boolean; recipientsPer24Hours: number; recipientsPerMinute: number }>;
  usage(): Promise<{ cents: number }>;
  credit(): Promise<{ cents: number } | undefined>;
  domain(domain: string): Promise<{ resourceId: string; healthy: boolean } | undefined>;
  releaseDomain(resourceId: string): Promise<void>;
}

export interface PhotonMailOptions {
  api: PhotonMailApi;
  ledger: PhotonCreditLedger;
  /** The domain of account addresses (the From address of every message is on it). */
  domain: string;
  /** The domain connected to Photon. Equal to `domain`, or a subdomain (then the real address becomes the Reply-To). */
  photonDomain?: string;
  /** The owner's switch for sending. Off: inbound counting and status still work, nothing is sent. */
  sendEnabled: boolean;
  /** At the hard stop, disconnect the Photon domain so inbound mail stops being billed. Off by default. */
  killInbound?: boolean;
  subjectKey: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
export interface MailAnswer { status: number; body: Record<string, unknown> }

export function photonMailBroker(o: PhotonMailOptions) {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const photonDomain = (o.photonDomain ?? o.domain).toLowerCase();
  const schema = requestSchema(o.domain.toLowerCase());
  const subject = (user: string) => createHmac("sha256", o.subjectKey).update(`mail:${user}`).digest("hex").slice(0, 40);
  const state = { refreshedAt: 0, healthy: undefined as boolean | undefined, paused: false, resourceId: undefined as string | undefined, refreshError: undefined as string | undefined, killed: false };
  const users = new Map<string, string>();
  let tail: Promise<unknown> = Promise.resolve();
  let queued = 0;

  const userId = async (handle: string) => {
    const hit = users.get(handle);
    if (hit) return hit;
    const made = await o.api.user(handle);
    if (users.size > 5000) users.clear();
    users.set(handle, made.id);
    return made.id;
  };

  /** Reads Photon's own figures (domain health, pauses, usage, credit). Called on a timer; a failure only makes sending wait. */
  async function refresh(): Promise<void> {
    const at = now();
    try {
      const [policy, usage, credit, domain] = await Promise.all([o.api.policy(), o.api.usage(), o.api.credit().catch(() => undefined), o.api.domain(photonDomain)]);
      state.paused = policy.paused || policy.organizationPaused;
      state.healthy = domain?.healthy;
      state.resourceId = domain?.resourceId;
      o.ledger.observe({ usageCents: usage.cents, creditCents: credit?.cents }, at);
      state.refreshedAt = at;
      state.refreshError = undefined;
    } catch (e) {
      state.refreshError = e instanceof PhotonApiError ? `provider_${e.status}` : "provider_unreachable";
    }
    if (o.killInbound && !state.killed && o.ledger.hardStop() && state.resourceId) {
      try { await o.api.releaseDomain(state.resourceId); state.killed = true; } catch { /* tried again at the next refresh */ }
    }
  }

  function readiness(): { ready: boolean; reason?: string } {
    if (!o.sendEnabled) return { ready: false, reason: "sending_off" };
    const credit = o.ledger.check(1);
    if (!credit.allowed) return { ready: false, reason: credit.reason };
    if (state.killed) return { ready: false, reason: "domain_disconnected" };
    if (!state.refreshedAt || now() - state.refreshedAt > STALE_AFTER) return { ready: false, reason: state.refreshError ?? "status_unknown" };
    if (state.paused) return { ready: false, reason: "provider_paused" };
    if (state.healthy !== true) return { ready: false, reason: "domain_not_healthy" };
    return { ready: true };
  }

  const refuse = (decision: Extract<CreditDecision, { allowed: false }>): MailAnswer => ({ status: 429, body: { status: "unavailable", reason: decision.reason === "day_limit" ? "The day's sending limit for all of IMPEX is used; nothing was sent." : "Sending is stopped to protect the Photon credit; nothing was sent." } });

  async function dispatch(body: z.infer<ReturnType<typeof requestSchema>>): Promise<MailAnswer> {
    const ready = readiness();
    if (!ready.ready) return { status: 503, body: { status: "unavailable", reason: ready.reason === "sending_off" ? "Mail sending is not set up." : `Sending is not available right now (${ready.reason}); nothing was sent.` } };
    const reserved = o.ledger.reserveOut(body.to.length, subject(body.user));
    if (!reserved.allowed) return refuse(reserved);
    // The From address is the account's own, on the Photon domain. When Photon holds a subdomain, the real address is the Reply-To.
    const local = body.from.split("@")[0]!;
    const fromAddress = `${local}@${photonDomain}`;
    let accepted: { id: string; status: string; failureCode?: string };
    let spaceId = "";
    try {
      const sender = await userId(fromAddress);
      const files: string[] = [];
      for (const f of body.files) {
        const bytes = Buffer.from(f.data, "base64");
        files.push((await o.api.upload(bytes, f.name, f.type, `up-${createHash("sha256").update(bytes).update(f.name).digest("hex")}`)).id);
      }
      // Photon's email takes a bare text object, or a group only for text plus attachments (or plain plus html); a group holding one
      // text part was refused live with 422 UNSUPPORTED_CONTENT (2026-12-10).
      const text = { type: "text", format: "plain", text: body.text };
      const content = files.length ? { type: "group", parts: [text, ...files.map((attachmentId) => ({ type: "attachment", attachmentId }))] } : text;
      if (body.thread) spaceId = body.thread.space;
      else {
        const recipients = await Promise.all(body.to.map(userId));
        spaceId = (await o.api.space([sender, ...recipients], sender)).id;
      }
      const request = {
        spaceId, senderId: sender, content,
        email: { to: body.to.map((address) => ({ address })), subject: body.subject, ...(fromAddress !== body.from ? { replyTo: [{ address: body.from }] } : {}) },
        ...(body.thread ? { parentMessageId: body.thread.parent } : {}),
      };
      try { accepted = await o.api.send(request, body.idempotencyKey); }
      catch (e) {
        // Photon documents a retry with the SAME key and body as safe after a temporary failure: it returns the first result.
        if (e instanceof PhotonApiError && e.status !== 503 && e.status !== 429 && e.status < 500) throw e;
        await sleep(e instanceof PhotonApiError && e.status === 429 ? 3000 : 1000);
        accepted = await o.api.send(request, body.idempotencyKey);
      }
    } catch (e) {
      if (e instanceof PhotonApiError) {
        const giveBack = () => o.ledger.releaseOut(body.to.length, subject(body.user), now());
        if (e.status === 401 || e.status === 402 || e.status === 403) {
          giveBack();
          return { status: 503, body: { status: "unavailable", reason: "Photon refused the account; sending is stopped until the operator checks it." } };
        }
        if (e.status === 429 || e.code === "SENDER_NOT_SENDABLE") {
          giveBack();
          return { status: 503, body: { status: "unavailable", reason: e.status === 429 ? "Photon's sending limit is reached; try later." : "Photon cannot send from this domain right now." } };
        }
        if ([400, 404, 409, 413, 422].includes(e.status)) {
          giveBack();
          return { status: 200, body: { status: "rejected", reason: `Photon refused the message (${e.code ?? e.status}).` } };
        }
      }
      // A timeout, a lost answer or a Photon failure after the request left: the reservation stays counted (it may have been billed).
      return { status: 200, body: { status: "unknown", reason: "Photon did not answer clearly; the message may or may not have been sent." } };
    }
    if (accepted.status === "failed") return { status: 200, body: { status: "rejected", reason: `Photon could not send the message (${accepted.failureCode ?? "failed"}).` } };
    return { status: 200, body: { status: "sent", provider: "photon", id: accepted.id, space: spaceId } };
  }

  return {
    refresh,
    /** True when sending is on, the credit allows it and Photon's domain looks healthy (read within 15 minutes). */
    ready(): boolean { return readiness().ready; },
    readiness,
    status() {
      const snap = o.ledger.snapshot();
      return { provider: "photon", ...readiness(), sendEnabled: o.sendEnabled, domain: photonDomain, credit: snap, killed: state.killed, refreshedAt: state.refreshedAt || null, providerPaused: state.paused };
    },
    /** Inbound mail was received (Photon billed it): the public service reports each stored or dropped message. */
    noteInbound(units: number) { if (Number.isInteger(units) && units >= 1 && units <= 100) o.ledger.noteInbound(units, now()); },
    async send(raw: unknown): Promise<MailAnswer> {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return { status: 400, body: { status: "rejected", reason: "The message is not valid." } };
      const bytes = parsed.data.files.reduce((n, x) => n + Buffer.byteLength(x.data, "base64"), 0);
      if (bytes > MAX_FILE_BYTES) return { status: 400, body: { status: "rejected", reason: "The attachments are too large." } };
      if (queued >= 10) return { status: 503, body: { status: "unavailable", reason: "Too many messages are waiting to be sent; try again shortly." } };
      queued++;
      const turn = tail.then(() => dispatch(parsed.data));
      tail = turn.catch(() => undefined);
      try { return await turn; } finally { queued--; }
    },
    /** What Photon says happened to a sent message (for delivery follow-up when a webhook event was missed). */
    async message(id: string): Promise<MailAnswer> {
      if (!photonId.safeParse(id).success) return { status: 400, body: {} };
      try {
        const m = await o.api.message(id);
        return { status: 200, body: { status: m.status, ...(m.failureCode ? { failureCode: m.failureCode } : {}), ...(m.confirmedRecipients !== undefined ? { confirmedRecipients: m.confirmedRecipients } : {}) } };
      } catch (e) { return { status: e instanceof PhotonApiError && e.status === 404 ? 404 : 503, body: {} }; }
    },
    async attachment(id: string): Promise<{ status: number; file?: { bytes: Buffer; name: string; type: string } }> {
      if (!photonId.safeParse(id).success) return { status: 400 };
      try {
        const got = await o.api.attachment(id, MAX_INBOUND_ATTACHMENT);
        return got === "too-large" ? { status: 413 } : { status: 200, file: got };
      } catch (e) { return { status: e instanceof PhotonApiError && e.status === 404 ? 404 : 503 }; }
    },
  };
}
export type PhotonMailBroker = ReturnType<typeof photonMailBroker>;
