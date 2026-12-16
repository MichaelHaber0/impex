// Outbound mail for public accounts through the billing broker (ADR-0171, provider changed to Brevo by ADR-0177). The public
// process has no network and no keys: it asks this module, which holds the Brevo key, validates the message again (the public
// side is not trusted), reserves the send in the billing firewall and calls Brevo's transactional API (POST /v3/smtp/email).
// It answers "sent" only with Brevo's own message id.
//
// $0 rules, all fail closed:
// - The key must match its SHA-256 pin, and Brevo's own account call must say: this account, free plan, not enterprise, and
//   more daily sends left than the safety buffer. A paid plan is never used.
// - Sending needs operator evidence of the free allowance (src/billing/firewall.ts). The evidence must put sign-up codes and user
//   mail in ONE pool, so one counter covers both; usable sends (allowance - buffer) may not exceed 280 of Brevo's 300 a day.
//   A headroom of that pool is kept for sign-up and reset codes (user mail stops first).
// - The operator must have confirmed that Brevo's terms allow this public, multi-user use (`termsAck`, a reference to the written
//   confirmation). Brevo's terms (section 5.1, 5.4) make the licence non-sublicensable and personal, and the published text does not
//   say that a service may send its users' mail through one account, so the default is "not enabled".
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { RESERVED_NAMES } from "../public/mail/address.ts";
import { canSendFile, SEND_FILE_BYTES } from "../public/mail/send-limits.ts";
import type { BillingFirewall } from "./firewall.ts";

export const MAIL_SERVICE = "brevo";
export const MAIL_OPERATION = "send-email";
export const CODES_OPERATION = "verify-email";
export const MAX_MAIL_BODY = 8 * 1024 * 1024;
/** Brevo Free sends 300 a day (official pricing and help pages); 20 are kept back. */
export const BREVO_FREE_DAILY = 300;
export const MAX_BREVO_USABLE_PER_DAY = 280;
export const MAX_ATTACHMENT_BYTES = SEND_FILE_BYTES;
const MAX_RECIPIENTS = 5;
const MAX_FILES = 3;
const PENDING_WAIT = 10 * 60_000;
const ACCOUNT_CACHE = 20_000;
const DOMAIN_CACHE = 10 * 60_000;
const email = z.string().max(254).regex(/^[a-z0-9._%+'-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const oneLine = (max: number) => z.string().min(1).max(max).refine((s) => !/[\r\n\u0000-\u001f]/.test(s), "line breaks");
const messageId = z.string().max(300).regex(/^[^<>\s]+$/);
const fileName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,98}\.[A-Za-z0-9]{2,5}$/);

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
  files: z.array(z.object({ name: fileName, type: z.string().regex(/^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/i).max(100), data: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES * 1.4)).regex(/^[A-Za-z0-9+/=]*$/) }).strict()).max(MAX_FILES).default([]),
}).strict();

const brevoAccount = z.object({
  user_id: z.number().int().positive(),
  enterprise: z.literal(false),
  plan: z.tuple([z.object({ type: z.literal("free"), creditsType: z.literal("sendLimit"), credits: z.number().int().nonnegative() })]).rest(z.unknown()),
});
const domainStatus = z.object({ authenticated: z.literal(true) });

export interface MailAnswer { status: number; body: Record<string, unknown> }

/** What the broker must remember across requests. SQLite in the broker process (mail-store.ts); memory in tests. */
export interface MailBrokerStore {
  /** Binds an account to its one address on first use; false when the account or the address already belongs to another. */
  bind(user: string, from: string): boolean;
  /** Marks a send as taken; "seen" with an answer is a finished send, without one it is lost or still running. */
  claim(key: string): { state: "new" } | { state: "seen"; answer?: MailAnswer };
  /** Records the final answer, or forgets the claim when nothing can have been sent. */
  finish(key: string, answer: MailAnswer): void;
  release(key: string): void;
  sender(from: string): { state: "registered" | "pending"; at: number } | undefined;
  setSender(from: string, state: "registered" | "pending", at: number): void;
}

export class MemoryMailStore implements MailBrokerStore {
  private readonly owners = new Map<string, string>();
  private readonly addresses = new Map<string, string>();
  private readonly claims = new Map<string, MailAnswer | undefined>();
  private readonly senders = new Map<string, { state: "registered" | "pending"; at: number }>();
  bind(user: string, from: string) {
    const mine = this.owners.get(user), owner = this.addresses.get(from);
    if (mine === undefined && owner === undefined) { this.owners.set(user, from); this.addresses.set(from, user); return true; }
    return mine === from && owner === user;
  }
  claim(key: string) { if (this.claims.has(key)) { const answer = this.claims.get(key); return answer ? { state: "seen" as const, answer } : { state: "seen" as const }; } this.claims.set(key, undefined); return { state: "new" as const }; }
  finish(key: string, answer: MailAnswer) { this.claims.set(key, answer); }
  release(key: string) { this.claims.delete(key); }
  sender(from: string) { return this.senders.get(from); }
  setSender(from: string, state: "registered" | "pending", at: number) { this.senders.set(from, { state, at }); }
}

export interface MailBrokerOptions {
  billing: BillingFirewall;
  subjectKey: string;
  /**
   * `account` is the numeric Brevo account id that the sign-up code sender already uses; `keySha256` makes a swapped key fail
   * closed. `headroom` is how much of the shared pool stays for sign-up codes. `termsAck` names the operator's written
   * confirmation that Brevo allows this use; without it nothing is sent.
   */
  brevo: { key: string; account: string; domain: string; keySha256: string; headroom: number; termsAck?: string };
  store?: MailBrokerStore;
  fetch?: typeof fetch;
  now?: () => number;
}

const unavailable = (reason: string, status = 503): MailAnswer => ({ status, body: { status: "unavailable", reason } });
const unknown = (reason: string): MailAnswer => ({ status: 200, body: { status: "unknown", reason } });

export function mailBroker(o: MailBrokerOptions) {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const store = o.store ?? new MemoryMailStore();
  const cfg = o.brevo;
  const schema = requestSchema(cfg.domain);
  const keyOk = createHash("sha256").update(cfg.key).digest("hex") === cfg.keySha256.toLowerCase();
  const termsOk = /^[a-z0-9._:-]{8,128}$/i.test(cfg.termsAck ?? "");
  const subject = (user: string) => createHmac("sha256", o.subjectKey).update(`mail:${user}`).digest("hex").slice(0, 40);
  const api = (path: string, init: RequestInit = {}) => f(`https://api.brevo.com${path}`, {
    ...init, headers: { "api-key": cfg.key, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) }, redirect: "error", signal: AbortSignal.timeout(init.method === "POST" ? 15_000 : 6_000),
  });

  /** The evidence entry for user mail, only when it is within every cap and shares one pool with the sign-up codes. */
  type Entry = ReturnType<BillingFirewall["snapshot"]>["allowances"][number];
  function allowance(): { entry: Entry; problem?: undefined } | { entry?: undefined; problem: string } {
    const all = o.billing.snapshot().allowances.filter((a) => a.service === MAIL_SERVICE && a.account === cfg.account);
    const mine = all.find((a) => a.operation === MAIL_OPERATION);
    if (!mine) return { problem: "no-evidence" };
    if (mine.stopped) return { problem: "stopped" };
    if (mine.allowance > BREVO_FREE_DAILY || mine.allowance - mine.safetyBuffer > MAX_BREVO_USABLE_PER_DAY) return { problem: "allowance-above-cap" };
    const codes = all.find((a) => a.operation === CODES_OPERATION);
    if (codes && codes.pool !== mine.pool) return { problem: "pool-not-shared" };
    return { entry: mine };
  }

  let accountCheck = 0, domainCheck = 0;
  /** Brevo's own word, not our assumption: free plan, this account, sends left, and the domain is authenticated. */
  async function preflight(buffer: number): Promise<string | undefined> {
    const t = now();
    if (t - accountCheck > ACCOUNT_CACHE) {
      const r = await api("/v3/account");
      const a = r.ok ? brevoAccount.safeParse(await r.json().catch(() => undefined)) : undefined;
      if (!a?.success || String(a.data.user_id) !== cfg.account) return "unconfirmed-brevo-free-plan";
      if (a.data.plan[0].credits <= buffer) return "brevo-daily-credits-low";
      accountCheck = t;
    }
    if (t - domainCheck > DOMAIN_CACHE) {
      const r = await api(`/v3/senders/domains/${encodeURIComponent(cfg.domain)}`);
      if (!r.ok || !domainStatus.safeParse(await r.json().catch(() => undefined)).success) return "domain-not-authenticated";
      domainCheck = t;
    }
    return undefined;
  }

  // One send at a time keeps Brevo's request rate away and makes the reservation order plain.
  let tail: Promise<unknown> = Promise.resolve();
  let queued = 0;

  async function dispatch(body: z.infer<ReturnType<typeof requestSchema>>): Promise<MailAnswer> {
    const user = subject(body.user);
    const request = { service: MAIL_SERVICE, operation: MAIL_OPERATION, account: cfg.account, user, units: body.to.length };
    const stop = (reason: string, answer: MailAnswer) => { o.billing.block(request, reason); return answer; };
    if (!keyOk) return stop("unverified-mail-key", unavailable("Mail sending is not set up."));
    if (!termsOk) return stop("provider-terms-not-confirmed", unavailable("Sending is not enabled: the mail provider's terms for this use are not confirmed."));
    const a = allowance();
    if (a.problem !== undefined) return stop(a.problem, unavailable(a.problem === "no-evidence" || a.problem === "stopped" ? "Sending is paused (no verified free allowance); nothing was sent." : "Mail sending is not set up.", a.problem === "no-evidence" || a.problem === "stopped" ? 429 : 503));
    const entry: Entry = a.entry;
    const registrationUnit = store.sender(body.from) ? 0 : 1;
    if (entry.remaining - body.to.length - registrationUnit < cfg.headroom) return stop("headroom-kept-for-codes", unavailable("Sending is paused for today (the rest of the daily allowance is kept for sign-in codes); nothing was sent.", 429));
    let problem: string | undefined;
    try { problem = await preflight(entry.safetyBuffer); } catch { problem = "brevo-unreachable"; }
    if (problem) return stop(problem, unavailable("The mail provider could not be confirmed as free and ready; nothing was sent."));

    const claimed = store.claim(body.idempotencyKey);
    if (claimed.state === "seen") return claimed.answer ?? unknown("An earlier attempt with this message has an unclear result, so it is not sent again.");
    const finishNothing = (answer: MailAnswer) => { store.release(body.idempotencyKey); return answer; };

    // The address is registered with Brevo once (POST /v3/senders); Brevo's activation mail goes to the user's own mailbox.
    const known = store.sender(body.from);
    const local = body.from.slice(0, body.from.indexOf("@"));
    if (known?.state === "pending" && now() - known.at < PENDING_WAIT) return finishNothing(unavailable("Your sending address is still being activated with the mail provider; try again in a few minutes."));
    if (!known) {
      // Counted in the shared pool (Brevo may send an activation mail) but not against the user's own daily cap.
      const reg = o.billing.reserve({ ...request, user: subject(`register:${body.user}`), units: 1 });
      if (!reg.allowed) return finishNothing(unavailable(`Sending is paused (${reg.reason}); nothing was sent.`, 429));
      let r: Response;
      try { r = await api("/v3/senders", { method: "POST", body: JSON.stringify({ email: body.from, name: local }) }); } catch { return finishNothing(unavailable("The mail provider did not answer; nothing was sent.")); }
      const text = await r.text().catch(() => "");
      if (r.status === 401 || r.status === 402 || r.status === 403) { o.billing.halt(MAIL_SERVICE, `provider-rejected-${r.status}`); return finishNothing(unavailable("The mail provider refused the account; sending is stopped until the operator checks it.")); }
      if (r.status === 201 || r.status === 200 || (r.status === 400 && /already|exist/i.test(text))) store.setSender(body.from, "registered", now());
      else return finishNothing(unavailable("Your sending address could not be registered with the mail provider yet; nothing was sent."));
    }

    const decision = o.billing.reserve(request);
    if (!decision.allowed) return finishNothing(unavailable(`Sending is paused (${decision.reason}); nothing was sent.`, 429));
    const references = [...(body.references ?? []), ...(body.inReplyTo && !(body.references ?? []).includes(body.inReplyTo) ? [body.inReplyTo] : [])];
    const headers: Record<string, string> = {
      ...(body.inReplyTo ? { "In-Reply-To": `<${body.inReplyTo}>` } : {}),
      ...(references.length ? { References: references.map((x) => `<${x}>`).join(" ") } : {}),
    };
    let response: Response;
    try {
      response = await api("/v3/smtp/email", {
        method: "POST",
        body: JSON.stringify({
          sender: { email: body.from, name: local }, replyTo: { email: body.from }, to: body.to.map((x) => ({ email: x })), subject: body.subject, textContent: body.text,
          ...(Object.keys(headers).length ? { headers } : {}), tags: ["impex-mail"],
          ...(body.files.length ? { attachment: body.files.map((x) => ({ name: x.name, content: x.data })) } : {}),
        }),
      });
    } catch {
      // The reservation stays consumed and the key stays claimed: the message may have gone out.
      const answer = unknown("The mail provider did not answer; the message may or may not have been sent.");
      store.finish(body.idempotencyKey, answer);
      return answer;
    }
    let data: { messageId?: unknown; message?: unknown; code?: unknown } = {};
    try { data = (await response.json()) as typeof data; } catch { /* no JSON */ }
    if (response.ok && typeof data.messageId === "string" && data.messageId) {
      const answer: MailAnswer = { status: 200, body: { status: "sent", provider: "brevo", id: data.messageId.replace(/^<|>$/g, "").slice(0, 200) } };
      store.finish(body.idempotencyKey, answer);
      return answer;
    }
    const why = typeof data.message === "string" ? data.message.replace(/[\r\n]+/g, " ").slice(0, 160) : `HTTP ${response.status}`;
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      o.billing.halt(MAIL_SERVICE, `provider-rejected-${response.status}`);
      return finishNothing(unavailable("The mail provider refused the account; sending is stopped until the operator checks it."));
    }
    if (response.status === 429) return finishNothing(unavailable("The mail provider's rate or daily limit is reached; try later."));
    if (response.ok || response.status >= 500) { const answer = unknown("The mail provider gave an unclear answer; the message may or may not have been sent."); store.finish(body.idempotencyKey, answer); return answer; }
    if (response.status === 400 && /sender/i.test(why)) {
      store.setSender(body.from, "pending", now());
      return finishNothing(unavailable("Your sending address is still being activated with the mail provider; try again in a few minutes."));
    }
    const answer: MailAnswer = { status: 200, body: { status: "rejected", reason: `The mail provider refused the message: ${why}` } };
    store.finish(body.idempotencyKey, answer);
    return answer;
  }

  return {
    /** True when the key, the terms confirmation and the operator's evidence all allow sending right now. */
    ready(): boolean { return keyOk && termsOk && !allowance().problem; },
    async send(raw: unknown): Promise<MailAnswer> {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return { status: 400, body: { status: "rejected", reason: "The message is not valid." } };
      const d = parsed.data;
      const bad = (reason: string): MailAnswer => ({ status: 400, body: { status: "rejected", reason } });
      const local = d.from.slice(0, d.from.indexOf("@"));
      if (RESERVED_NAMES.has(local)) return bad("That sending address is reserved.");
      let bytes = 0;
      for (const x of d.files) {
        if (!canSendFile(x.name)) return bad("That attachment type cannot be sent.");
        bytes += Buffer.byteLength(x.data, "base64");
      }
      if (bytes > MAX_ATTACHMENT_BYTES) return bad("The attachments are too large.");
      // One address per account, and an address belongs to one account: nobody sends as another account.
      if (!store.bind(subject(d.user), d.from)) { o.billing.block({ service: MAIL_SERVICE, operation: MAIL_OPERATION, account: cfg.account, user: subject(d.user) }, "sender-impersonation"); return bad("That address does not belong to this account."); }
      if (queued >= 10) return unavailable("Too many messages are waiting to be sent; try again shortly.");
      queued++;
      const turn = tail.then(() => dispatch(d));
      tail = turn.catch(() => undefined);
      try { return await turn; } finally { queued--; }
    },
  };
}
