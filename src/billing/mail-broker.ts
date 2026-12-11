// Outbound mail for public accounts through the billing broker (ADR-0171). The public process has no network and no keys:
// it asks this module, which holds the Resend key, validates the message again (the public side is not trusted), reserves
// the send in the billing firewall (service "resend", operation "send-email": without operator evidence of a free
// allowance nothing is sent) and calls Resend. It answers "sent" only with Resend's own message id.
//
// Resend Free (official pricing page, read 2026-12-09 through a stored copy): 100 emails a day, 3,000 a month, 3 domains,
// no overage billing on Free. The sending domain must be verified in Resend (SPF/DKIM records) before the first send.
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import type { BillingFirewall } from "./firewall.ts";

export const MAIL_SERVICE = "resend";
export const MAIL_OPERATION = "send-email";
export const MAX_MAIL_BODY = 8 * 1024 * 1024;
const MAX_RECIPIENTS = 5;
const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const email = z.string().max(254).regex(/^[a-z0-9._%+'-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const oneLine = (max: number) => z.string().min(1).max(max).refine((s) => !/[\r\n\u0000-\u001f]/.test(s), "line breaks");
const messageId = z.string().max(300).regex(/^[^<>\s]+$/);

const requestSchema = (domain: string) => z.object({
  from: z.string().max(254).regex(new RegExp(`^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]@${domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)),
  to: z.array(email).min(1).max(MAX_RECIPIENTS),
  subject: oneLine(300),
  text: z.string().min(1).max(100_000),
  messageId: messageId.optional(),
  inReplyTo: messageId.optional(),
  references: z.array(messageId).max(20).optional(),
  idempotencyKey: z.string().regex(/^impex-[a-f0-9]{32}$/),
  user: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/),
  files: z.array(z.object({ name: oneLine(120), type: z.string().regex(/^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/i).max(100), data: z.string().max(Math.ceil(MAX_FILE_BYTES * 1.4)).regex(/^[A-Za-z0-9+/=]*$/) }).strict()).max(MAX_FILES).default([]),
}).strict();

export interface MailBrokerOptions {
  billing: BillingFirewall;
  subjectKey: string;
  /** `account` names the Resend account in the operator's evidence file; `keySha256` makes a swapped key fail closed. */
  resend: { key: string; account: string; domain: string; keySha256: string };
  fetch?: typeof fetch;
}
export interface MailAnswer { status: number; body: Record<string, unknown> }

export function mailBroker(o: MailBrokerOptions) {
  const f = o.fetch ?? fetch;
  const schema = requestSchema(o.resend.domain);
  const keyOk = createHash("sha256").update(o.resend.key).digest("hex") === o.resend.keySha256.toLowerCase();
  const subject = (user: string) => createHmac("sha256", o.subjectKey).update(`mail:${user}`).digest("hex").slice(0, 40);
  const allowance = () => o.billing.snapshot().allowances.find((a) => a.service === MAIL_SERVICE && a.operation === MAIL_OPERATION && a.account === o.resend.account && !a.stopped && a.remaining > 0);
  // One send at a time keeps Resend's 2 requests/second default away and makes the reservation order plain.
  let tail: Promise<unknown> = Promise.resolve();
  let queued = 0;

  async function dispatch(body: z.infer<ReturnType<typeof requestSchema>>): Promise<MailAnswer> {
    const request = { service: MAIL_SERVICE, operation: MAIL_OPERATION, account: o.resend.account, user: subject(body.user), units: body.to.length };
    if (!keyOk) { o.billing.block(request, "unverified-mail-key"); return { status: 503, body: { status: "unavailable", reason: "Mail sending is not set up." } }; }
    const decision = o.billing.reserve(request);
    if (!decision.allowed) return { status: 429, body: { status: "unavailable", reason: `Sending is paused (${decision.reason}); nothing was sent.` } };
    const references = [...(body.references ?? []), ...(body.inReplyTo && !(body.references ?? []).includes(body.inReplyTo) ? [body.inReplyTo] : [])];
    let response: Response;
    try {
      response = await f("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${o.resend.key}`, "content-type": "application/json", "idempotency-key": body.idempotencyKey },
        body: JSON.stringify({
          from: body.from, to: body.to, subject: body.subject, text: body.text,
          ...(body.inReplyTo || body.messageId ? { headers: {
            ...(body.messageId ? { "Message-ID": `<${body.messageId}>` } : {}), ...(body.inReplyTo ? { "In-Reply-To": `<${body.inReplyTo}>` } : {}),
            ...(references.length ? { References: references.map((r) => `<${r}>`).join(" ") } : {}),
          } } : {}),
          ...(body.files.length ? { attachments: body.files.map((x) => ({ filename: x.name, content: x.data })) } : {}),
        }),
        redirect: "error", signal: AbortSignal.timeout(15_000),
      });
    } catch {
      // The reservation stays consumed: the message may have gone out.
      return { status: 200, body: { status: "unknown", reason: "The mail provider did not answer; the message may or may not have been sent." } };
    }
    let data: { id?: unknown; message?: unknown; name?: unknown } = {};
    try { data = (await response.json()) as typeof data; } catch { /* no JSON */ }
    if (response.ok && typeof data.id === "string" && data.id) return { status: 200, body: { status: "sent", provider: "resend", id: data.id } };
    const why = typeof data.message === "string" ? data.message.slice(0, 160) : `HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403 || response.status === 402) {
      o.billing.halt(MAIL_SERVICE, `provider-rejected-${response.status}`);
      return { status: 503, body: { status: "unavailable", reason: "The mail provider refused the account; sending is stopped until the operator checks it." } };
    }
    if (response.status === 429) return { status: 503, body: { status: "unavailable", reason: "The mail provider's rate or daily limit is reached; try later." } };
    if (response.status >= 500) return { status: 200, body: { status: "unknown", reason: "The mail provider failed; the message may or may not have been sent." } };
    return { status: 200, body: { status: "rejected", reason: `The mail provider refused the message: ${why}` } };
  }

  return {
    /** True when a key is configured and the operator's evidence shows free allowance left. */
    ready(): boolean { return keyOk && Boolean(allowance()); },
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
  };
}
