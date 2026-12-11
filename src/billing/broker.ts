import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { metaWhatsApp } from "../public/providers.ts";
import { brevoVerificationEmail } from "../public/verification-email.ts";
import type { BillingFirewall } from "./firewall.ts";
import { MAX_MAIL_BODY, type mailBroker } from "./mail-broker.ts";
import { MAX_PHOTON_MAIL_BODY, type PhotonMailBroker } from "./photon-mail.ts";
import { MAX_BODY, MAX_MODEL_BODY, MAX_SPEECH_BODY, type ModelBroker } from "./model-broker.ts";

// `purpose` says whether the code starts an account or resets a password; a request that does not say counts as a
// sign-up, so an older caller can never spend the share kept for resets.
const emailRequest = z.object({ email: z.email().max(254), code: z.string().regex(/^\d{6}$/), purpose: z.enum(["signup", "reset"]).default("signup") }).strict();
const brevoAccount = z.object({
  user_id: z.number().int().positive(),
  enterprise: z.literal(false),
  relay: z.object({ enabled: z.literal(true) }),
  plan: z.tuple([z.object({ type: z.literal("free"), creditsType: z.literal("sendLimit"), credits: z.number().int().nonnegative() })]),
});
const metaPayments = z.object({ data: z.array(z.never()).length(0), paging: z.object({ next: z.never().optional() }).optional() });
const webhookEnvelope = z.object({ entry: z.array(z.object({ id: z.string() })) });
const WA_HELP = "To link an IMPEX account, verify your email on https://public.theimpex.duckdns.org and send the activation message shown there.";
const BREVO_BUFFER = 2;
/** Emails that may wait behind the one being sent (each takes a preflight and a send, a few hundred ms normally). */
const MAX_QUEUED = 10;
/**
 * Sign-ups may use the day's emails only while more than this many are left, so fresh addresses (anyone can make
 * them) cannot use up what password resets need: a third of what is usable after the safety buffer (E-12).
 */
export function resetReserve(allowance: { allowance: number; safetyBuffer: number }) {
  return Math.floor(Math.max(0, allowance.allowance - allowance.safetyBuffer) / 3);
}

export interface BrokerOptions {
  billing: BillingFirewall;
  subjectKey: string;
  adminToken?: string;
  brevo?: { key: string; sender: string; account: string; keySha256: string };
  meta?: { token: string; appSecret: string; numberId: string; wabaId: string; version: string; recipientPrefix: string; recipient: string };
  claimMetaMessage: (id: string, now: number) => boolean;
  /** Free model completions for the public service (ADR-0100); absent until the owner enables public AI. */
  models?: ModelBroker;
  /** Outbound mail for public accounts (ADR-0171); absent until the owner sets up a provider. */
  mail?: ReturnType<typeof mailBroker>;
  /** Outbound and inbound mail through Photon (ADR-0178); takes over the mail routes when both are configured. */
  photon?: PhotonMailBroker;
  fetch?: typeof fetch;
  now?: () => number;
}

async function read(req: IncomingMessage, max: number) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") return;
  if (Number(req.headers["content-length"]) > max) return;
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > max) return;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
}

export function billingBroker(o: BrokerOptions) {
  const { billing } = o;
  const fetcher = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const subject = (kind: string, identity: string) => createHmac("sha256", o.subjectKey).update(`${kind}:${identity}`).digest("hex");
  const expected = o.adminToken ? Buffer.from(`Bearer ${o.adminToken}`) : undefined;
  const email = o.brevo && brevoVerificationEmail({ ...o.brevo, billing, subject: (address) => subject("email", address), fetch: fetcher });
  const meta = o.meta && metaWhatsApp({
    ...o.meta,
    verifyToken: "broker-does-not-answer-challenges",
    fetch: fetcher,
    now,
    allowSend: (user) => billing.reserve({ service: "whatsapp", operation: `service-text.${o.meta!.recipientPrefix.slice(1)}`, account: o.meta!.numberId, user }).allowed,
    onBillable: () => billing.halt("whatsapp", "provider-reported-billable"),
  });

  // At most one provider preflight followed by a send at a time in each broker; the next ones wait their turn in
  // order (a bounded queue: dropping a code asked for during another send lost it, E-12). All sends also reserve in
  // SQLite, which enforces limits across connections.
  const queues = new Map<string, { tail: Promise<unknown>; size: number }>();
  async function exclusive(service: string, work: () => Promise<boolean>) {
    const queue = queues.get(service) ?? { tail: Promise.resolve(), size: 0 };
    if (queue.size > MAX_QUEUED) return false;
    queue.size++;
    queues.set(service, queue);
    const turn = queue.tail.then(work);
    queue.tail = turn.catch(() => false);
    try { return await turn; } finally { if (--queue.size === 0) queues.delete(service); }
  }

  function emailAllowance() {
    const config = o.brevo;
    if (!config || createHash("sha256").update(config.key).digest("hex") !== config.keySha256) return undefined;
    return billing.snapshot().allowances.find((entry) =>
      entry.service === "brevo" && entry.operation === "verify-email" && entry.account === config.account &&
      !entry.stopped && entry.remaining > 0 && entry.safetyBuffer >= BREVO_BUFFER);
  }

  /** Whether a sign-up code may be sent now: the allowance holds more than the share kept for resets. */
  function signupOpen(allowance = emailAllowance()) {
    return Boolean(allowance && allowance.remaining > resetReserve(allowance));
  }

  async function deliverEmail(body: z.infer<typeof emailRequest>) {
    const config = o.brevo;
    if (!config || !email) return false;
    const address = body.email.toLowerCase();
    const request = { service: "brevo", operation: "verify-email", account: config.account, user: subject("email", address) };
    if (!emailAllowance()) return billing.block(request, "unverified-email-allowance").allowed;
    return exclusive("brevo", async () => {
      // Checked again in turn: what was left when the request came in may have gone to the ones ahead of it.
      const allowance = emailAllowance();
      if (!allowance) return billing.block(request, "unverified-email-allowance").allowed;
      if (body.purpose === "signup" && !signupOpen(allowance)) return billing.block(request, "signup-share-used").allowed;
      const response = await fetcher("https://api.brevo.com/v3/account", {
        method: "GET", headers: { "api-key": config.key }, redirect: "error", signal: AbortSignal.timeout(5_000),
      });
      const account = response.ok ? brevoAccount.safeParse(await response.json()) : undefined;
      if (!account?.success || String(account.data.user_id) !== config.account ||
          account.data.plan[0].credits <= allowance.safetyBuffer) return billing.block(request, "unconfirmed-brevo-free-plan").allowed;
      return email.send(address, body.code);
    });
  }

  async function handleWhatsApp(bytes: Buffer, signature: string) {
    const config = o.meta;
    if (!meta || !config || !meta.verify(bytes, signature)) return 403;
    const payload: unknown = JSON.parse(bytes.toString("utf8"));
    const envelope = webhookEnvelope.safeParse(payload);
    if (!envelope.success || !envelope.data.entry.length || envelope.data.entry.some((entry) => entry.id !== config.wabaId)) return 403;
    meta.observeStatus?.(payload);
    const wanted = meta.messages(payload, now()).filter((msg) => msg.text.toLowerCase() === "help");
    for (const msg of wanted) {
      const request = { service: "whatsapp", operation: `service-text.${config.recipientPrefix.slice(1)}`,
        account: config.numberId, user: subject("whatsapp", msg.sender) };
      if (msg.sender !== config.recipient || !msg.sender.startsWith(config.recipientPrefix)) {
        billing.block(request, "unverified-meta-recipient");
        continue;
      }
      const allowance = billing.snapshot().allowances.find((entry) =>
        entry.service === request.service && entry.operation === request.operation && entry.account === request.account &&
        !entry.stopped && entry.remaining > 0);
      if (!allowance) { billing.block(request, "unverified-meta-allowance"); continue; }
      // Store the receipt before attempting transport. Uncertain delivery never retries.
      if (!o.claimMetaMessage(msg.id, now())) continue;
      await exclusive("whatsapp", async () => {
        const response = await fetcher(`https://graph.facebook.com/${config.version}/${config.wabaId}/payment_configurations`, {
          method: "GET", headers: { authorization: `Bearer ${config.token}` }, redirect: "error", signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok || !metaPayments.safeParse(await response.json()).success) {
          return billing.block(request, "unconfirmed-meta-funding-lock").allowed;
        }
        return await meta.send(msg.sender, WA_HELP, msg.receivedAt, request.user) === "sent";
      });
    }
    return 200;
  }

  return createServer({ requestTimeout: 18_000, headersTimeout: 5_000, maxHeaderSize: 4096 }, async (req, res) => {
    try {
      const authorization = Buffer.from(req.headers.authorization ?? "");
      const authorized = expected && expected.length === authorization.length && timingSafeEqual(expected, authorization);
      if (req.method === "GET" && req.url === "/v1/readiness") {
        const allowance = emailAllowance();
        return json(res, 200, { enrollment: Boolean(allowance), signup: signupOpen(allowance) });
      }
      if (req.method === "GET" && req.url === "/v1/usage" && authorized) return json(res, 200, { ...billing.snapshot(), ...(o.models ? { models: o.models.usage() } : {}) });
      if (req.method === "POST" && authorized && ["/v1/stop/whatsapp", "/v1/stop/all"].includes(req.url ?? "")) {
        billing.halt(req.url === "/v1/stop/whatsapp" ? "whatsapp" : "*", "owner-emergency-stop");
        if (req.url === "/v1/stop/all") o.models?.stopAll();
        return json(res, 200, { stopped: true });
      }
      if (req.method === "POST" && req.url === "/v1/registration/email") {
        const bytes = await read(req, 4096);
        const body = bytes && emailRequest.safeParse(JSON.parse(bytes.toString("utf8")));
        if (!body?.success) return json(res, 400, { accepted: false });
        return json(res, await deliverEmail(body.data) ? 200 : 503, {});
      }
      if (req.method === "GET" && req.url === "/v1/mail/readiness") return json(res, 200, { ready: Boolean(o.photon ? o.photon.ready() : o.mail?.ready()), ...(o.photon ? { provider: "photon" } : {}) });
      if (req.method === "POST" && req.url === "/v1/mail/send") {
        const sender = o.photon ?? o.mail;
        if (!sender) return json(res, 503, { status: "unavailable", reason: "Mail sending is not set up." });
        const bytes = await read(req, o.photon ? MAX_PHOTON_MAIL_BODY : MAX_MAIL_BODY);
        let body: unknown;
        try { body = bytes ? JSON.parse(bytes.toString("utf8")) : undefined; } catch { body = undefined; }
        const answer = await sender.send(body);
        return json(res, answer.status, answer.body);
      }
      if (o.photon && req.url?.startsWith("/v1/mail/photon/")) {
        const url = req.url;
        if (req.method === "GET" && url === "/v1/mail/photon/status") return json(res, 200, o.photon.status());
        if (req.method === "POST" && url === "/v1/mail/photon/inbound") {
          const bytes = await read(req, 256);
          const body = bytes && z.object({ units: z.number().int().min(1).max(100) }).strict().safeParse(JSON.parse(bytes.toString("utf8")));
          if (!body?.success) return json(res, 400, {});
          o.photon.noteInbound(body.data.units);
          return json(res, 200, {});
        }
        const message = req.method === "GET" ? /^\/v1\/mail\/photon\/message\/(pho_[\w-]{1,120})$/.exec(url) : null;
        if (message) { const answer = await o.photon.message(message[1]!); return json(res, answer.status, answer.body); }
        const attachment = req.method === "GET" ? /^\/v1\/mail\/photon\/attachment\/(pho_[\w-]{1,120})$/.exec(url) : null;
        if (attachment) {
          const got = await o.photon.attachment(attachment[1]!);
          if (!got.file) return json(res, got.status, {});
          res.writeHead(200, { "content-type": "application/octet-stream", "content-length": got.file.bytes.length, "cache-control": "no-store", "x-impex-name": encodeURIComponent(got.file.name), "x-impex-type": encodeURIComponent(got.file.type) });
          return void res.end(got.file.bytes);
        }
        return json(res, 404, {});
      }
      if (req.method === "POST" && req.url === "/v1/model/complete") {
        if (!o.models) return json(res, 503, { error: "not-connected" });
        const bytes = await read(req, MAX_MODEL_BODY);
        let body: unknown;
        try { body = bytes ? JSON.parse(bytes.toString("utf8")) : undefined; } catch { body = undefined; }
        const answer = await o.models.complete(body);
        return json(res, answer.status, answer.body);
      }
      if (req.method === "POST" && req.url === "/v1/speech/transcribe") {
        if (!o.models) return json(res, 503, { error: "not-connected" });
        const bytes = await read(req, MAX_SPEECH_BODY);
        let body: unknown;
        try { body = bytes ? JSON.parse(bytes.toString("utf8")) : undefined; } catch { body = undefined; }
        const answer = await o.models.transcribe(body);
        return json(res, answer.status, answer.body);
      }
      if (req.method === "POST" && req.url === "/v1/speech/synthesize") {
        if (!o.models) return json(res, 503, { error: "not-connected" });
        const bytes = await read(req, 16_384);
        let body: unknown;
        try { body = bytes ? JSON.parse(bytes.toString("utf8")) : undefined; } catch { body = undefined; }
        const answer = await o.models.synthesize(body);
        return json(res, answer.status, answer.body);
      }
      if (req.method === "POST" && req.url === "/v1/whatsapp/webhook") {
        const bytes = await read(req, 256 * 1024);
        return json(res, bytes ? await handleWhatsApp(bytes, String(req.headers["x-hub-signature-256"] ?? "")) : 400, {});
      }
      return json(res, 404, {});
    } catch {
      return json(res, 503, {});
    }
  });
}
