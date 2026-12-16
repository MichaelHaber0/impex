// Sending mail (ADR-0171). A provider-independent interface, a guard with hard caps that fail closed, and the one wired
// provider: the billing broker, which holds the Brevo key (the public process has no network and no keys, ADR-0100).
//
// Truth rules: a message is "sent" only when a provider answered 2xx with its own message id. A timeout or a lost answer is
// "unknown" and is never retried by IMPEX (the same draft could have gone out). Anything refused is reported as not sent.
import { randomBytes } from "node:crypto";
import type { Accounts } from "../accounts.ts";
import { DAY } from "../accounts.ts";
import { canSendFile, SEND_FILE_BYTES } from "./send-limits.ts";

export interface OutgoingFile { name: string; type: string; bytes: Buffer }
export interface OutgoingEmail {
  /** Always the account's own address on our domain. */
  from: string;
  to: string[];
  subject: string;
  text: string;
  /** Our own Message-ID (without angle brackets), so replies to this message find their thread; a provider may replace it. */
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  files: OutgoingFile[];
  /** A reply through Photon: the provider's own conversation and message id of the mail being answered (from our own database, never from a message). */
  thread?: { space: string; parent: string };
  /** Same key, same message: the provider answers a repeat with the first result instead of sending twice. */
  idempotencyKey: string;
  /** An opaque, stable id of the sending account (the provider side keeps a per-user cap); never an address. */
  user: string;
}

export type SendResult =
  | { status: "sent"; provider: string; id: string; space?: string }
  | { status: "rejected"; reason: string }
  | { status: "unavailable"; reason: string }
  | { status: "unknown"; reason: string };

export interface MailSender {
  readonly name: string;
  /** Whether sending is set up at all right now (key present, evidence valid). False: say "not set up", never queue. */
  available(): Promise<boolean>;
  send(mail: OutgoingEmail): Promise<SendResult>;
}

export interface SendCaps {
  /** Messages one account may send per UTC day / per rolling hour. */
  perAccountDay: number;
  perAccountHour: number;
  /** All accounts together per UTC day and per 30-day block: the provider's free tier minus a safety margin. */
  globalDay: number;
  globalMonth: number;
  /** Recipients per message, attachments per message and their total bytes. */
  recipients: number;
  files: number;
  fileBytes: number;
}
// Brevo Free (official help page): 300 emails a day for everything, sign-up codes included. User mail may use 180 of the 280 usable;
// 100 stay for codes (broker headroom, ADR-0177). The broker's shared pool is the real cap; these are the second, public-side one.
export const DEFAULT_CAPS: SendCaps = { perAccountDay: 10, perAccountHour: 5, globalDay: 180, globalMonth: 5_400, recipients: 5, files: 3, fileBytes: SEND_FILE_BYTES };

export type GuardResult = { ok: true; units: number } | { ok: false; reason: string };

/** Counts sends in the accounts database (atomic, survives restarts). Reserve first, then call the provider. */
export class SendGuard {
  readonly caps: SendCaps;
  private readonly accounts: Pick<Accounts, "take" | "refund">;
  private readonly now: () => number;

  constructor(accounts: Pick<Accounts, "take" | "refund">, caps: Partial<SendCaps> = {}, now: () => number = Date.now) {
    this.accounts = accounts; this.caps = { ...DEFAULT_CAPS, ...caps }; this.now = now;
  }

  private limits(account: string, units: number) {
    const c = this.caps;
    return [
      { key: `mail-out:day:${account}`, max: c.perAccountDay, window: DAY, units },
      { key: `mail-out:hour:${account}`, max: c.perAccountHour, window: 3_600_000, units, sliding: true },
      { key: "mail-out:day", max: c.globalDay, window: DAY, units },
      { key: "mail-out:month", max: c.globalMonth, window: 30 * DAY, units },
    ];
  }

  check(mail: Pick<OutgoingEmail, "to" | "files">): string | undefined {
    const c = this.caps;
    if (!mail.to.length) return "There is no recipient.";
    if (mail.to.length > c.recipients) return `At most ${c.recipients} recipients per message.`;
    if (mail.files.length > c.files) return `At most ${c.files} attachments per message.`;
    const odd = mail.files.find((f) => !canSendFile(f.name));
    if (odd) return "That attachment type cannot be sent (documents, pictures and text files only).";
    if (mail.files.reduce((n, f) => n + f.bytes.length, 0) > c.fileBytes) return "The attachments are too large to send.";
    return undefined;
  }

  /** Reserves one send per recipient against every cap, or none. Call `release` when the provider certainly did nothing. */
  reserve(account: string, recipients: number): GuardResult {
    const units = Math.max(1, recipients);
    const ok = this.accounts.take(this.limits(account, units), this.now());
    return ok ? { ok: true, units } : { ok: false, reason: "A sending limit is used up for now (per person per day, or for all of IMPEX); nothing was sent." };
  }

  release(account: string, units: number, at = this.now()) {
    this.accounts.refund(this.limits(account, units).map(({ key, window, units: u }) => ({ key, window, units: u })), at);
  }
}

/** The mail broker (src/billing/mail-broker.ts) over its loopback port; the one provider-independent sender wired in index.ts. */
export function brokerMailSender(o: { base?: string; fetch?: typeof fetch } = {}): MailSender {
  const base = o.base ?? "http://127.0.0.1:7711";
  const f = o.fetch ?? fetch;
  return {
    name: "broker",
    async available() {
      try {
        const r = await f(`${base}/v1/mail/readiness`, { redirect: "error", signal: AbortSignal.timeout(1500) });
        return r.ok && ((await r.json()) as { ready?: unknown }).ready === true;
      } catch { return false; }
    },
    async send(mail) {
      let response: Response;
      try {
        response = await f(`${base}/v1/mail/send`, {
          method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            from: mail.from, to: mail.to, subject: mail.subject, text: mail.text, ...(mail.messageId ? { messageId: mail.messageId } : {}), ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}),
            ...(mail.references?.length ? { references: mail.references } : {}), ...(mail.thread ? { thread: mail.thread } : {}), idempotencyKey: mail.idempotencyKey, user: mail.user,
            files: mail.files.map((x) => ({ name: x.name, type: x.type, data: x.bytes.toString("base64") })),
          }),
        });
      } catch { return { status: "unknown", reason: "The mail service did not answer in time; the message may or may not have been sent." }; }
      let body: { status?: unknown; id?: unknown; provider?: unknown; reason?: unknown; space?: unknown } = {};
      try { body = (await response.json()) as typeof body; } catch { /* not JSON */ }
      const reason = typeof body.reason === "string" ? body.reason.slice(0, 200) : "";
      // Only an explicit "sent" with the provider's id counts; everything else is a failure or an unknown.
      if (response.ok && body.status === "sent" && typeof body.id === "string" && body.id) return { status: "sent", provider: typeof body.provider === "string" ? body.provider.slice(0, 40) : "broker", id: body.id.slice(0, 200), ...(typeof body.space === "string" && /^pho_[\w-]{1,120}$/.test(body.space) ? { space: body.space } : {}) };
      if (body.status === "rejected") return { status: "rejected", reason: reason || "The mail provider refused the message." };
      if (body.status === "unavailable" || response.status === 503 || response.status === 429) return { status: "unavailable", reason: reason || "Sending is not available right now." };
      return { status: "unknown", reason: reason || "The mail service gave an unclear answer; the message may or may not have been sent." };
    },
  };
}

export const newIdempotencyKey = () => `impex-${randomBytes(16).toString("hex")}`;
