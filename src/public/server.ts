import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { z } from "zod";
import { AccountConflict, Accounts, CHALLENGE_TTL, SESSION_TTL } from "./accounts.ts";
import { ChatConflict, PublicAssistant } from "./assistant.ts";
import { e164, verificationCode, type WhatsApp } from "./providers.ts";

const COOKIE = "__Host-impex";
const SIGNUP_COOKIE = "__Host-impex-signup";
const tokenPattern = /^[\w-]{43}$/;
const parsedSignup = z.object({ email: z.string().trim().max(254).email().toLowerCase(), phone: e164, consent: z.literal(true) }).strict();
const parsedCode = z.object({ code: verificationCode }).strict();
const emptyInput = z.object({}).strict();
const parsedChat = z.object({ text: z.string().trim().min(1).max(2000), requestId: z.uuid().optional() }).strict();
const parsedMode = z.object({ mode: z.enum(["full", "ask"]) }).strict();
const webFiles = [
  ["/", ["index.html", "text/html; charset=utf-8"]], ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]], ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json"]],
  ["/privacy", ["privacy.html", "text/html; charset=utf-8"]],
  ["/icon.png", ["icon.png", "image/png"]],
  ["/apple-touch-icon.png", ["apple-touch-icon.png", "image/png"]],
  ["/favicon.ico", ["favicon.ico", "image/vnd.microsoft.icon"]],
] as const;
const staticFiles = new Map<string, { type: string; content: Buffer }>(webFiles.map(([route, [file, type]]) => [route, { type, content: readFileSync(new URL(`./web/${file}`, import.meta.url)) }]));

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers["content-length"]) > max) { req.resume(); throw new HttpError(413, "Request is too large."); }
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= max) chunks.push(chunk);
      else reject(new HttpError(413, "Request is too large."));
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function json(buffer: Buffer): unknown {
  try { return JSON.parse(buffer.toString("utf8")); } catch { throw new HttpError(400, "Invalid request."); }
}

async function input<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new HttpError(415, "Expected JSON.");
  const result = schema.safeParse(json(await readBody(req, 16_384)));
  if (!result.success) throw new HttpError(400, "Check the information you entered.");
  return result.data;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function cookie(token: string, maxAge: number, name = COOKIE) {
  return `${name}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

function sessionToken(req: IncomingMessage, name = COOKIE) {
  const token = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  return token && tokenPattern.test(token) ? token : undefined;
}

function equal(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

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
  installer?: string;
  log?: (message: string) => void;
}

export function publicServer(o: Options) {
  const { accounts, assistant } = o;
  const log = o.log ?? (() => {});
  const origin = new URL(o.origin).origin;
  const installer = o.installer ? readFileSync(o.installer) : undefined;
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
      const job = accounts.next(Date.now());
      if (!job) return;
      if (job.receivedAt === undefined) { accounts.finish(job); continue; }
      const activation = /^\/start ([\w-]{43})$/.exec(job.text)?.[1];
      if (activation) {
        accounts.linkWhatsApp(job.sender, activation, Date.now());
        accounts.finish(job);
        continue;
      }
      const account = accounts.whatsappAccount(job.sender, Date.now());
      let reply: string | undefined;
      try {
        reply = await whatsappReply(job.sender, job.text, job.id, account?.id);
      } catch (error) {
        if (!(error instanceof ChatConflict || error instanceof AccountConflict)) throw error;
        if (job.attempts < 3) {
          accounts.retry(job, Date.now() + 3000 * (2 ** job.attempts));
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
  const cleanup = setInterval(() => accounts.prune(Date.now()), 60_000).unref();
  accounts.prune(Date.now());

  const server = createServer({ requestTimeout: 25_000, headersTimeout: 10_000, maxHeaderSize: 12_288 }, async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("permissions-policy", "microphone=(), camera=(), geolocation=()");
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(req.url ?? "/", origin);
      const path = url.pathname;
      if (o.billingAdmin?.(req, res, path, origin)) return;
      if (req.method === "GET") {
        const asset = staticFiles.get(path);
        if (asset) { res.writeHead(200, { "content-type": asset.type }); return res.end(asset.content); }
        if (path === "/health") return send(res, 200, { running: true });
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
          const account = token ? accounts.signedIn(token, Date.now()) : undefined;
          const pending = account?.pending && account.pending.expires > Date.now() ? account.pending.id : null;
          return send(res, 200, {
            signup: await enrollmentAvailable(), download: Boolean(installer), account: account ? { mode: account.mode, messages: account.messages, pending } : null,
            needsEnrollment: Boolean(account && !accounts.hasVerifiedEmail(account.id)),
          });
        }
      }

      if (req.method === "POST" && path === "/whatsapp/webhook" && o.whatsapp) {
        const bytes = await readBody(req, 256 * 1024);
        const signature = String(req.headers["x-hub-signature-256"] ?? "");
        if (!o.whatsapp.verify(bytes, signature)) throw new HttpError(403, "Invalid signature.");
        const now = Date.now();
        const payload = json(bytes);
        o.whatsapp.observeStatus?.(payload);
        for (const { id, sender, text, receivedAt } of o.whatsapp.messages(payload, now)) {
          const allowed = accounts.take([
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

      if (req.method !== "POST" || !path.startsWith("/api/")) throw new HttpError(404, "Not found.");
      if (req.headers.origin !== origin) throw new HttpError(403, "Invalid request origin.");
      const forwarded = req.headers["x-impex-client-ip"];
      const peer = req.socket.remoteAddress ?? "unknown";
      const source = o.trustProxy && (peer === "127.0.0.1" || peer === "::1") && typeof forwarded === "string" && isIP(forwarded) ? forwarded : peer;
      if (path === "/api/signup") {
        if (!signupReady) throw new HttpError(503, unavailable);
        const { email, phone } = await input(req, parsedSignup);
        const now = Date.now();
        if (!accounts.take([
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
        const now = Date.now();
        if (!accounts.take([{ key: `verify:source:${accounts.blind(source)}`, max: 60, window: CHALLENGE_TTL }], now)) {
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
        const now = Date.now();
        if (!accounts.take([{ key: `activate:source:${accounts.blind(source)}`, max: 60, window: 60_000 }], now)) {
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
      const account = token ? accounts.signedIn(token, Date.now()) : undefined;
      if (!account) throw new HttpError(401, "Sign in to your IMPEX account.");
      if (path === "/api/disconnect-whatsapp") {
        await input(req, emptyInput);
        if (accounts.signedIn(token!, Date.now())?.id !== account.id) throw new HttpError(401, "Sign in to your IMPEX account.");
        accounts.disconnectWhatsApp(account.id);
        return send(res, 200, { ok: true });
      }
      if (path === "/api/chat" || path === "/api/mode") {
        if (!accounts.take([{ key: `request:${account.id}`, max: 40, window: 60_000 }], Date.now())) throw new HttpError(429, "Too many requests. Try again in a minute.");
        const { text, requestId } = path === "/api/chat" ? await input(req, parsedChat) : { text: `/mode ${(await input(req, parsedMode)).mode}`, requestId: undefined };
        if (accounts.signedIn(token!, Date.now())?.id !== account.id) throw new HttpError(401, "Sign in to your IMPEX account.");
        const reply = await assistant.message(account.id, text, requestId);
        const saved = accounts.account(account.id);
        if (!saved) res.setHeader("set-cookie", cookie("", 0));
        return send(res, 200, { reply, mode: saved?.mode ?? null, pending: saved?.pending?.id ?? null });
      }
      throw new HttpError(404, "Not found.");
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      if (error instanceof ChatConflict || error instanceof AccountConflict) return send(res, 409, { error: error.message });
      log("Public IMPEX could not handle a request.");
      return send(res, 500, { error: "IMPEX is temporarily unavailable." });
    }
  });
  server.on("close", () => { clearInterval(polling); clearInterval(cleanup); });
  return { server, async drained() { await working; } };
}
