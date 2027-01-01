
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { z } from "zod";
import { AccountConflict, Accounts, CHALLENGE_TTL, SESSION_TTL } from "./accounts.ts";
import { ChatConflict, PublicAssistant } from "./assistant.ts";
import { cookie, equal, HttpError, input, json, readBody, send, sessionToken } from "./http.ts";
import { StartError, type IMessagePilot } from "./imessage.ts";
import { e164, verificationCode, type WhatsApp } from "./providers.ts";


const SIGNUP_COOKIE = "__Host-impex-signup";

const parsedSignup = z.object({ email: z.string().trim().max(254).email().toLowerCase(), phone: e164, consent: z.literal(true) }).strict();
const parsedCode = z.object({ code: verificationCode }).strict();
const emptyInput = z.object({}).strict();
const parsedChat = z.object({ text: z.string().trim().min(1).max(2000), requestId: z.uuid().optional() }).strict();
const parsedMode = z.object({ mode: z.enum(["full", "ask"]) }).strict();
const parsedStart = z.object({ phone: z.string().trim().max(32) }).strict();
const webFiles = [
  ["/messages-landing", ["messages-landing.html", "text/html; charset=utf-8"]],
  ["/messages-landing.css", ["messages-landing.css", "text/css; charset=utf-8"]],
  ["/messages-landing.js", ["messages-landing.js", "text/javascript; charset=utf-8"]],
  ["/", ["index.html", "text/html; charset=utf-8"]], ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]], ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json"]],
  ["/privacy", ["privacy.html", "text/html; charset=utf-8"]],
  ["/app", ["platform.html", "text/html; charset=utf-8"]], ["/platform.js", ["platform.js", "text/javascript; charset=utf-8"]],
  ["/platform.css", ["platform.css", "text/css; charset=utf-8"]],
  ["/call.js", ["call.js", "text/javascript; charset=utf-8"]], ["/call-vad.js", ["call-vad.js", "text/javascript; charset=utf-8"]],
  ["/call-worklet.js", ["call-worklet.js", "text/javascript; charset=utf-8"]],
  ["/icon.png", ["icon.png", "image/png"]],
  ["/apple-touch-icon.png", ["apple-touch-icon.png", "image/png"]],
  ["/contact-icon.png", ["contact-icon.png", "image/png"]],
  ["/contact-banner.jpg", ["contact-banner.jpg", "image/jpeg"]],
  ["/contact-poster.jpg", ["contact-poster.jpg", "image/jpeg"]],
  ["/app-window.jpg", ["app-window.jpg", "image/jpeg"]], // the picture of the app on the download page (E-2950)
  ["/favicon.ico", ["favicon.ico", "image/vnd.microsoft.icon"]],
] as const;
const staticFiles = new Map<string, { type: string; content: Buffer }>(webFiles.map(([route, [file, type]]) => [route, { type, content: readFileSync(new URL(`./web/${file}`, import.meta.url)) }]));

interface Options {
  accounts: Accounts;
  assistant: PublicAssistant;
  origin: string;
  whatsapp?: WhatsApp;
  whatsappNumber?: string;
  verificationEmail?: { available?(): Promise<boolean>; send(email: string, code: string): Promise<boolean> };
  relayWebhook?: (bytes: Buffer, signature: string) => Promise<boolean>;
  billingAdmin?: (req: IncomingMessage, res: ServerResponse, path: string, origin: string) => boolean;
  trustProxy?: boolean;
  /** Inbound email from the Cloudflare Worker (ADR-0171): POST /api/email/inbound, guarded by a bearer secret, not by a browser origin. */
  mail?: { inbound?: (req: IncomingMessage, res: ServerResponse, source: string) => Promise<void>; /** Photon's signed webhook (ADR-0178): POST /api/email/photon. */ photon?: (req: IncomingMessage, res: ServerResponse, source: string) => Promise<void> };
  installer?: string;
  /** The public iMessage line (ADR-0112 pilot, in git since ADR-0283): absent unless the operator configured it; its own webhook path and Photon project. */
  imessage?: IMessagePilot;
  /** The call page of the iMessage line and its endpoints under /call (ADR-0345); false when the path is not one of them. */
  calls?: (req: IncomingMessage, res: ServerResponse, url: URL, source: string) => Promise<boolean>;
  /** The conversation layer for active lines (imessage-os.ts): read marks, typing, aggregation, stop, tracked sends. */
  imessageOs?: { ingest(bytes: Buffer, headers: IncomingMessage["headers"]): number; kick(): Promise<unknown>; close(): void };
  /**
   * Where the iMessage landing page is served when that is not `origin` (the page on the apex, the service on a
   * subdomain). An HTTPS origin; accepted only for POST /api/imessage/start, never for any other route.
   */
  landingOrigin?: string;
  /** The multi-user platform API (ADR-0096): accounts with passwords, conversations, memory, tasks, operator console. */
  platform?: { handle(req: IncomingMessage, res: ServerResponse, path: string, source: string): Promise<boolean>; close(): void };
  log?: (message: string) => void;
  /** The one clock of this server. It must be the clock the limits were counted with (`createPlatform`'s `now`): clean-up compares expiry times with it. */
  now?: () => number;
}

/** An exact HTTPS origin (scheme, host, optional port; no path, query, credentials or wildcard), or throws. */
export function httpsOrigin(value: string, what: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${what} must be an HTTPS origin.`); }
  if (url.protocol !== "https:" || url.href !== `${url.origin}/` || value.replace(/\/$/, "") !== url.origin
    || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(url.hostname)) throw new Error(`${what} must be an HTTPS origin.`);
  return url.origin;
}

/** Startup warnings about the proxy setting: the service listens on loopback only, so every client comes through a proxy (E-451). */
export function proxyWarnings(env: Record<string, string | undefined>): string[] {
  return env.IMPEX_PUBLIC_TRUST_PROXY === "1" ? [] : ["IMPEX_PUBLIC_TRUST_PROXY is not 1: requests forwarded by the HTTPS proxy are refused until it is set, so per-client limits never fall back to one shared address."];
}

export function publicServer(o: Options) {
  const { accounts, assistant } = o;
  const clock = o.now ?? Date.now;
  // Every limit in this file guards against guessing or abuse: count the last window, not a calendar window.
  const rate = (limits: readonly { key: string; max: number; window: number }[], now: number) => accounts.take(limits.map((l) => ({ ...l, sliding: true })), now);
  const log = o.log ?? (() => {});
  let warnedProxy = false;
  const origin = new URL(o.origin).origin;
  const installer = o.installer ? readFileSync(o.installer) : undefined;
  const landingOrigin = o.landingOrigin === undefined ? undefined : httpsOrigin(o.landingOrigin, "The landing origin");
  const signupReady = Boolean(o.whatsapp && o.whatsappNumber && o.verificationEmail);
  const enrollmentAvailable = async () => signupReady && (await o.verificationEmail?.available?.() ?? true);
  const unavailable = "Signup is waiting for verified email delivery and a configured WhatsApp sender.";

  async function whatsappReply(sender: string, text: string, jobId: string, accountId?: string) {
    const command = text.toLowerCase();
    if (command === "/logout" || command === "stop") {
      accounts.whatsappLogout(sender);
      return accountId ? "You disconnected IMPEX on WhatsApp." : undefined;
    }
    if (/^(?:\/?help|\/signup|\/start)$/.test(command)) {
      return accountId
        ? "Your WhatsApp account is linked. Send /mode to check access settings or /logout to disconnect. Public WhatsApp AI is awaiting Meta authorization."
        : `Open ${origin} and verify your email address and WhatsApp number to link your account.`;
    }
    if (!accountId) return undefined;
    if (/^\/mode(?: (?:full|ask))?$/.test(command)) return assistant.message(accountId, command, `whatsapp:${jobId}`);
    return "Public WhatsApp AI is awaiting Meta authorization. Send HELP for account support.";
  }

  let working: Promise<void> | undefined;
  async function processWhatsApp() {
    const channel = o.whatsapp;
    if (!channel) return;
    for (let i = 0; i < 5; i++) {
      const job = accounts.next(clock());
      if (!job) return;
      if (job.receivedAt === undefined) { accounts.finish(job); continue; }
      const activation = /^\/start ([\w-]{43})$/.exec(job.text)?.[1];
      if (activation) {
        accounts.linkWhatsApp(job.sender, activation, clock());
        accounts.finish(job);
        continue;
      }
      const account = accounts.whatsappAccount(job.sender, clock());
      let reply: string | undefined;
      try {
        reply = await whatsappReply(job.sender, job.text, job.id, account?.id);
      } catch (error) {
        if (!(error instanceof ChatConflict || error instanceof AccountConflict)) throw error;
        if (job.attempts < 3) {
          accounts.retry(job, clock() + 3000 * (2 ** job.attempts));
          continue;
        }
        reply = "IMPEX could not process that message while another request was active. Send it again.";
      }
      // Record completion before dispatch. A crashed worker or ambiguous provider result must never resend.
      if (!accounts.finish(job) || !reply || o.relayWebhook) continue;
      const result = await channel.send(job.sender, reply, job.receivedAt, accounts.blind(`whatsapp-usage:${job.sender}`));
      if (result !== "sent") log("Public WhatsApp could not deliver a reply.");
    }
  }

  const kick = () => { working ??= processWhatsApp().catch(() => log("Public WhatsApp worker will retry an interrupted job.")).finally(() => { working = undefined; }); };
  const polling = setInterval(kick, 2000).unref();
  const kickIMessage = () => { void o.imessage?.kick().catch(() => log("Public iMessage worker will retry.")); };
  const imessageTimer = o.imessage ? setInterval(kickIMessage, 2000).unref() : undefined;
  const cleanup = setInterval(() => accounts.prune(clock()), 60_000).unref();
  accounts.prune(clock());

  const server = createServer({ requestTimeout: 25_000, headersTimeout: 10_000, maxHeaderSize: 12_288 }, async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    // Only the signed-in app page may ask for the microphone (the call page, ADR-0176); the browser still asks the person.
    res.setHeader("permissions-policy", `microphone=(${req.url === "/app" ? "self" : ""}), camera=(), geolocation=()`);
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(req.url ?? "/", origin);
      const path = url.pathname;
      if (o.billingAdmin?.(req, res, path, origin)) return;
      const forwarded = req.headers["x-impex-client-ip"];
      const peer = req.socket.remoteAddress ?? "unknown";
      const loopback = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
      // E-451: a request a proxy forwarded while the proxy setting is off would count every client as 127.0.0.1, one
      // shared bucket for every per-source limit (sign-up, sign-in, reset). Refuse it instead of guessing.
      if (loopback && !o.trustProxy && (forwarded !== undefined || req.headers["x-forwarded-for"] !== undefined) && req.method !== "GET" && req.method !== "HEAD") {
        if (!warnedProxy) { warnedProxy = true; log("Refusing proxied requests: set IMPEX_PUBLIC_TRUST_PROXY=1 behind the HTTPS proxy so limits see each client's address."); }
        throw new HttpError(503, "IMPEX is not set up to accept this request yet. Try again later.");
      }
      const source = o.trustProxy && loopback && typeof forwarded === "string" && isIP(forwarded) ? forwarded : peer;
      if (o.mail?.inbound && path === "/api/email/inbound") return await o.mail.inbound(req, res, source);
      if (o.mail?.photon && path === "/api/email/photon") return await o.mail.photon(req, res, source);
      if (o.calls && (path === "/call" || path.startsWith("/call/"))) {
        // Guessing a link's 256-bit key is hopeless; this keeps one address from using up the page's opens for everyone.
        if (path === "/call/open" && !rate([{ key: `call-open:${accounts.blind(source)}`, max: 20, window: 60_000 }], clock())) throw new HttpError(429, "Too many tries. Wait a minute.");
        if (await o.calls(req, res, url, source)) return;
      }
      if (o.platform && path.startsWith("/admin/")) { if (!await o.platform.handle(req, res, path, source)) throw new HttpError(404, "Not found."); return; }
      if (req.method === "GET") {
        const asset = staticFiles.get(path);
        if (asset) { res.writeHead(200, { "content-type": asset.type }); return res.end(asset.content); }
        if (path === "/health") return send(res, 200, { running: true });
        // The landing page's only read: whether Start IMPEX is open. No session, account or counts.
        if (path === "/api/imessage/status") return send(res, 200, { mode: o.imessage?.mode ?? "off" });
        if (path === "/download/windows" && installer) {
          res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="IMPEX-Setup.exe"', "content-length": installer.length });
          return res.end(installer);
        }
        if (path === "/whatsapp/webhook" && o.whatsapp && url.searchParams.get("hub.mode") === "subscribe" && equal(url.searchParams.get("hub.verify_token") ?? "", o.whatsapp.verifyToken)) {
          const challenge = url.searchParams.get("hub.challenge") ?? "";
          if (!/^\d{1,32}$/.test(challenge)) throw new HttpError(400, "Invalid challenge.");
          res.writeHead(200, { "content-type": "text/plain" });
          return res.end(challenge);
        }
        if (path === "/api/bootstrap") {
          const token = sessionToken(req);
          const account = token ? accounts.signedIn(token, clock()) : undefined;
          const pending = account?.pending && account.pending.expires > clock() ? account.pending.id : null;
          return send(res, 200, {
            signup: await enrollmentAvailable(), platform: Boolean(o.platform), download: Boolean(installer), account: account ? { mode: account.mode, messages: account.messages, pending } : null,
            needsEnrollment: Boolean(account && !accounts.hasVerifiedEmail(account.id)),
          });
        }
      }

      if (req.method === "POST" && path === "/whatsapp/webhook" && o.whatsapp) {
        const bytes = await readBody(req, 256 * 1024);
        const signature = String(req.headers["x-hub-signature-256"] ?? "");
        if (!o.whatsapp.verify(bytes, signature)) throw new HttpError(403, "Invalid signature.");
        const now = clock();
        const payload = json(bytes);
        o.whatsapp.observeStatus?.(payload);
        for (const { id, sender, text, receivedAt } of o.whatsapp.messages(payload, now)) {
          const allowed = rate([
            { key: `inbound:${accounts.blind(sender)}`, max: 30, window: 60_000 },
            { key: "inbound:global", max: 120, window: 60_000 },
          ], now);
          if (allowed) accounts.queue(id, sender, text, now, receivedAt);
        }
        res.writeHead(200).end();
        // The broker validates the same signed bytes before any managed provider operation.
        void o.relayWebhook?.(bytes, signature).catch(() => {});
        kick();
        return;
      }

      // The line's own signed webhook: never the owner's /photon/webhook, never the owner process.
      if (req.method === "POST" && path === "/photon/public-webhook" && o.imessage) {
        const bytes = await readBody(req, 256 * 1024);
        let status: number;
        let layer = false;
        try {
          layer = o.imessageOs !== undefined && !o.imessage.owns(bytes, req.headers);
          status = layer ? o.imessageOs!.ingest(bytes, req.headers) : o.imessage.ingest(bytes, req.headers);
        } catch { log("Public iMessage could not store a webhook."); status = 503; }
        res.writeHead(status).end();
        if (status === 204 && !layer) kickIMessage(); // the conversation layer starts on its own message by itself
        return;
      }

      if (req.method !== "POST" || !path.startsWith("/api/")) throw new HttpError(404, "Not found.");
      // The landing origin is accepted for Start IMPEX only; every other route still requires the service's own origin.
      const pilotStart = path === "/api/imessage/start" && o.imessage !== undefined;
      if (req.headers.origin !== origin && !(pilotStart && landingOrigin !== undefined && req.headers.origin === landingOrigin)) {
        throw new HttpError(403, "Invalid request origin.");
      }
      if (pilotStart && o.imessage) {
        const { phone } = await input(req, parsedStart);
        try { return send(res, 200, await o.imessage.start(phone, source)); }
        catch (error) {
          if (error instanceof StartError) return send(res, error.status, { error: error.message });
          throw error;
        }
      }
      if (o.platform && await o.platform.handle(req, res, path, source)) return;
      if (path === "/api/signup") {
        if (!signupReady) throw new HttpError(503, unavailable);
        const { email, phone } = await input(req, parsedSignup);
        const now = clock();
        if (!rate([
          { key: `signup:source:${accounts.blind(source)}`, max: 20, window: 600_000 },
          { key: `signup:phone:${accounts.blind(phone)}`, max: 5, window: CHALLENGE_TTL },
          { key: `signup:email:${accounts.blind(email)}`, max: 5, window: CHALLENGE_TTL },
          { key: "signup:global", max: 300, window: CHALLENGE_TTL },
        ], now)) throw new HttpError(429, "Too many signup attempts. Try again in 10 minutes.");
        if (!await enrollmentAvailable()) throw new HttpError(503, unavailable);
        const { browser, code } = accounts.beginSignup(email, phone, now, sessionToken(req));
        let delivered = false;
        try { delivered = await o.verificationEmail!.send(email, code); }
        finally { if (!delivered) accounts.cancelSignup(browser); }
        if (!delivered) throw new HttpError(503, "Verification email is unavailable. Try again later.");
        const previous = sessionToken(req, SIGNUP_COOKIE);
        if (previous) accounts.cancelSignup(previous);
        res.setHeader("set-cookie", cookie(browser, CHALLENGE_TTL / 1000, SIGNUP_COOKIE));
        return send(res, 200, { ok: true });
      }
      if (path === "/api/verify") {
        if (!signupReady) throw new HttpError(503, unavailable);
        const { code } = await input(req, parsedCode);
        const now = clock();
        if (!rate([{ key: `verify:source:${accounts.blind(source)}`, max: 60, window: CHALLENGE_TTL }], now)) {
          throw new HttpError(429, "Too many verification attempts. Try again in 10 minutes.");
        }
        const browser = sessionToken(req, SIGNUP_COOKIE);
        const link = browser && accounts.verifyEmail(browser, code, now);
        if (!link || !browser) throw new HttpError(400, "That email code is incorrect, expired, or already used. Request a new code if needed.");
        res.setHeader("set-cookie", cookie(browser, CHALLENGE_TTL / 1000, SIGNUP_COOKIE));
        const whatsappUrl = `https://wa.me/${o.whatsappNumber!.slice(1)}?text=${encodeURIComponent(`/start ${link}`)}`;
        return send(res, 200, { whatsappUrl });
      }
      if (path === "/api/activate") {
        await input(req, emptyInput);
        const now = clock();
        if (!rate([{ key: `activate:source:${accounts.blind(source)}`, max: 60, window: 60_000 }], now)) {
          throw new HttpError(429, "Too many activation checks. Try again in a minute.");
        }
        const browser = sessionToken(req, SIGNUP_COOKIE);
        const result = browser && accounts.finishSignup(browser, now);
        if (!result) return send(res, 202, { active: false });
        const previous = sessionToken(req);
        if (previous) accounts.logout(previous);
        res.setHeader("set-cookie", [cookie(result.token, SESSION_TTL / 1000), cookie("", 0, SIGNUP_COOKIE)]);
        return send(res, 200, { active: true });
      }
      const token = sessionToken(req);
      if (path === "/api/logout") {
        if (token) accounts.logout(token);
        res.setHeader("set-cookie", cookie("", 0));
        return send(res, 200, { ok: true });
      }
      const account = token ? accounts.signedIn(token, clock()) : undefined;
      if (!account) throw new HttpError(401, "Sign in to your IMPEX account.");
      // Platform accounts (ADR-0096) use /api/say and the checks there (password for deletion, suspension); the legacy
      // chat would let a session delete the account without its password.
      if (accounts.hasPassword(account.id)) throw new HttpError(403, "Use IMPEX at /app.");
      if (path === "/api/disconnect-whatsapp") {
        await input(req, emptyInput);
        if (accounts.signedIn(token!, clock())?.id !== account.id) throw new HttpError(401, "Sign in to your IMPEX account.");
        accounts.disconnectWhatsApp(account.id);
        return send(res, 200, { ok: true });
      }
      if (path === "/api/chat" || path === "/api/mode") {
        if (!rate([{ key: `request:${account.id}`, max: 40, window: 60_000 }], clock())) throw new HttpError(429, "Too many requests. Try again in a minute.");
        const { text, requestId } = path === "/api/chat" ? await input(req, parsedChat) : { text: `/mode ${(await input(req, parsedMode)).mode}`, requestId: undefined };
        if (accounts.signedIn(token!, clock())?.id !== account.id) throw new HttpError(401, "Sign in to your IMPEX account.");
        const reply = await assistant.message(account.id, text, requestId);
        const saved = accounts.account(account.id);
        if (!saved) res.setHeader("set-cookie", cookie("", 0));
        return send(res, 200, { reply, mode: saved?.mode ?? null, pending: saved?.pending?.id ?? null });
      }
      throw new HttpError(404, "Not found.");
    } catch (error) {
      // The answer is on its way already: a second one cannot be written, and trying ended in an unhandled error (E-2327). Cut off, the caller sees that it is not whole.
      if (res.headersSent) { log(res.writableEnded ? "Public IMPEX met a fault after an answer." : "Public IMPEX broke off an answer."); if (!res.writableEnded) res.destroy(); return; }
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      if (error instanceof ChatConflict || error instanceof AccountConflict) return send(res, 409, { error: error.message });
      log("Public IMPEX could not handle a request.");
      return send(res, 500, { error: "IMPEX is temporarily unavailable." });
    }
  });
  server.on("close", () => { clearInterval(polling); clearInterval(cleanup); clearInterval(imessageTimer); o.imessageOs?.close(); o.imessage?.close(); o.platform?.close(); });
  return { server, async drained() { await working; } };
}
