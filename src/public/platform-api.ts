// The platform's HTTP API (ADR-0096): email + password accounts, conversations, memory, background tasks, export,
// account deletion, and the operator's console. Mounted by publicServer under /api/ (same-origin POST, session cookie,
// SameSite=Strict) and /admin/ (operator bearer token). The account always comes from the session cookie.
import { PLAN_KIND, type PlanDesk } from "./plans.ts";
import { REMINDER_KIND, type ReminderPayload } from "./reminders.ts";
import type { Job } from "./jobs.ts";
import { savedBoxes } from "./saved.ts";
import { STEP_KIND } from "./work.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { CHALLENGE_TTL, opaque, SESSION_TTL, type Accounts } from "./accounts.ts";
import { backup, list as listBackups } from "./backup.ts";
import { heldMemory, measure, worst, type Control, type Level, type PlatformSettings } from "./control.ts";
import type { PlatformChat } from "./conversation.ts";
import { cookie, equal, HttpError, input, readBody, send, sessionToken } from "./http.ts";
import { CALL_LIMITS, CALL_NOTICE, checkWav, spoken } from "./call.ts";
import { splitCallReply } from "../call/words.ts";
import type { JobQueue } from "./jobs.ts";
import type { ModelGate } from "./model-gate.ts";
import { HASH_BYTES, HashBusy, hashPassword, passwordProblem, verifyPassword } from "./passwords.ts";
import { verificationCode } from "./providers.ts";
import { NotFound, QuotaError, type TenantStore } from "./tenant-store.ts";

const email = z.string().trim().max(254).email().toLowerCase();
const password = z.string().min(1).max(200);
const id = z.string().uuid();
const layer = z.enum(["fact", "preference", "instruction", "rule", "decision", "project", "business"]);
const S = {
  register: z.object({ email, password, consent: z.literal(true) }).strict(),
  verify: z.object({ email, code: verificationCode }).strict(),
  login: z.object({ email, password }).strict(),
  forgot: z.object({ email }).strict(),
  reset: z.object({ email, code: verificationCode, password }).strict(),
  none: z.object({}).strict(),
  page: z.object({ before: z.number().int().positive().optional(), archived: z.boolean().optional() }).strict(),
  create: z.object({ title: z.string().trim().min(1).max(200).default("New conversation") }).strict(),
  rename: z.object({ id, title: z.string().trim().min(1).max(200) }).strict(),
  archive: z.object({ id, archived: z.boolean() }).strict(),
  byId: z.object({ id }).strict(),
  messages: z.object({ id, before: z.number().int().positive().optional() }).strict(),
  say: z.object({ conversation: id, text: z.string().trim().min(1).max(8000), private: z.boolean().optional() }).strict(),
  memList: z.object({ layer: layer.optional(), history: z.boolean().optional(), offset: z.number().int().min(0).optional() }).strict(),
  memAdd: z.object({ layer, text: z.string().trim().min(1).max(2000), scope: z.string().max(80).optional() }).strict(),
  memEdit: z.object({ id, text: z.string().trim().min(1).max(2000) }).strict(),
  memFlag: z.object({ id, disabled: z.boolean() }).strict(),
  task: z.object({ conversation: id, text: z.string().trim().min(1).max(8000), private: z.boolean().optional() }).strict(),
  deleteAccount: z.object({ password }).strict(),
  callSpeak: z.object({ text: z.string().trim().min(1).max(CALL_LIMITS.speakChars), private: z.boolean().optional() }).strict(),
};
const A = {
  settings: z.object({
    signupsPaused: z.boolean(), maintenance: z.boolean(), inferenceOff: z.boolean(), backgroundOff: z.boolean(),
    disabledProviders: z.array(z.string().max(40)).max(50), userRequestsPerDay: z.number().int().min(0).max(100_000), userTokensPerDay: z.number().int().min(0).max(100_000_000),
    unlimitedAccounts: z.array(z.string().min(1).max(80)).max(20),
    thresholds: z.object({ warn: z.number(), restrict: z.number(), reject: z.number() }).strict(),
  }).partial().strict(),
  account: z.object({ account: id, reason: z.string().max(200).default("operator") }).strict(),
  job: z.object({ id }).strict(),
};

/** Rate-limit identity of a client: an IPv6 address counts by its /64, which one subscriber usually holds. */
export function sourceKey(ip: string): string {
  const v6 = ip.replace(/^::ffff:/, "");
  if (!v6.includes(":")) return v6;
  const [head = "", tail = ""] = v6.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = v6.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${full.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "").toLowerCase()).join(":")}::/64`;
}

/**
 * The wider network of a client for limits that many sources share: an IPv6 /48 (one site's allocation; a free tunnel
 * gives anyone one, which holds 65,536 /64s), undefined for IPv4 (one address is already the source).
 */
export function networkKey(ip: string): string | undefined {
  const source = sourceKey(ip);
  if (!source.endsWith("::/64")) return undefined;
  return `${source.split(":").slice(0, 3).join(":")}::/48`;
}

/** Largest database a backup is taken of (it streams, but the copy needs disk): 2 GB. */
export const BACKUP_MAX = 2 * 1024 ** 3;

export interface PlatformOptions {
  accounts: Accounts;
  store: TenantStore;
  chat: PlatformChat;
  plans: PlanDesk;
  jobs: JobQueue;
  control: Control;
  gate: ModelGate;
  /** Sends a six-digit code; false when it could not be sent. */
  sendCode?: (email: string, code: string, purpose: "signup" | "reset") => Promise<boolean>;
  /** Whether a sign-up code can be sent now (the day's share of emails for sign-ups is not used up); absent: always. */
  signupOpen?: () => Promise<boolean>;
  adminToken?: string;
  dataDir: string;
  backupDir?: string;
  memoryLimit: number;
  /** Model turns at once (default 12); more wait up to 15 s in order. */
  maxTurns?: number;
  log: (message: string) => void;
  now?: () => number;
  /** Sends a due reminder to the account's own chat; false when it could not (ADR-0170). */
  deliver?: (account: string, text: string) => Promise<boolean>;
  /** A verified email address is known for an account (sign-up, sign-in): the mailbox name is made from it (ADR-0171). Emails are stored blinded, so this is the only moment the plain address exists. */
  onEmail?: (account: string, email: string) => void;
  /** An account was deleted: what other layers keep for it (the iMessage line's route, inbox and outbox) goes too (E-452). */
  onAccountDeleted?: (account: string) => void;
}

/** One part of a download that cannot be read does not hold back the rest. */
const part = <T>(read: () => T): T | string => { try { return read(); } catch { return "This could not be read just now. It was not deleted."; } };
export function platformApi(o: PlatformOptions) {
  const { accounts, store, jobs, control } = o;
  const now = o.now ?? Date.now;
  let readings = { at: 0, level: "normal" as Level, list: [] as ReturnType<typeof measure> };
  const resources = () => {
    if (now() - readings.at > 5_000) {
      const s = control.settings();
      const list = measure({ memoryLimit: o.memoryLimit, dataDir: o.dataDir, running: jobs.counts().running, maxRunning: jobs.limits.global, thresholds: s.thresholds });
      readings = { at: now(), level: worst(list.map((r) => r.level)), list };
    }
    return readings;
  };
  // Whether this many bytes more fit under the level at which heavy work is refused; measured at once, not up to 5 s ago.
  const room = (bytes: number) => heldMemory() + bytes <= o.memoryLimit * control.settings().thresholds.reject;
  // Backpressure: a bounded number of model turns at once; the rest wait briefly in order, then get a clear "busy".
  const turns = { running: 0, waiting: [] as (() => void)[], max: o.maxTurns ?? 12, queue: 100 };
  async function slot(): Promise<() => void> {
    if (turns.running >= turns.max) {
      if (turns.waiting.length >= turns.queue) throw new HttpError(503, "IMPEX is busy right now. Try again in a moment.");
      await new Promise<void>((resolve, reject) => {
        const go = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { turns.waiting.splice(turns.waiting.indexOf(go), 1); reject(new HttpError(503, "IMPEX is busy right now. Try again in a moment.")); }, 15_000);
        turns.waiting.push(go);
      });
    }
    turns.running++;
    let done = false;
    return () => { if (done) return; done = true; turns.running--; turns.waiting.shift()?.(); };
  }
  const provisioned = new Set<string>();
  const saved = savedBoxes(accounts);
  const started = now();
  const latency: number[] = [];
  let requests = 0, errors = 0;

  const signIn = (res: ServerResponse, account: string, ...more: string[]) => {
    res.setHeader("set-cookie", [cookie(accounts.startSession(account, now()), SESSION_TTL / 1000), ...more]);
  };
  /** A browser that signed in to an email with its password (see /api/login): remembered per email, never the account. */
  const DEVICE_COOKIE = "__Host-impex-device", DEVICE_TTL = 90 * 86_400_000;
  const deviceKey = (email: string, device: string) => `logindevice:${accounts.blind(email)}:${accounts.blind(device)}`;
  const trustDevice = (req: IncomingMessage, email: string) => {
    const device = sessionToken(req, DEVICE_COOKIE) ?? opaque();
    accounts.remember(deviceKey(email, device), now() + DEVICE_TTL);
    return cookie(device, DEVICE_TTL / 1000, DEVICE_COOKIE);
  };
  // Every limit here guards against guessing or abuse, so it counts the last window (sliding), not a calendar window.
  const limit = (limits: { key: string; max: number; window: number }[], message: string) => {
    if (!accounts.take(limits.map((l) => ({ ...l, sliding: true })), now())) throw new HttpError(429, message);
  };
  const quota = <T>(work: () => T): T => {
    try { return work(); } catch (e) {
      if (e instanceof QuotaError) throw new HttpError(507, e.message);
      if (e instanceof NotFound) throw new HttpError(404, e.message);
      throw e;
    }
  };

  /**
   * A background worker: claims at most one job at a time, only while resources and the operator allow. A due reminder
   * is one short text without a model call, so it does not wait for memory: this process normally sits near the level
   * that holds background tasks back, and a held reminder came late or not at all, in silence (E-1303).
   */
  let working = false;
  async function work() {
    if (working || control.settings().backgroundOff || control.settings().maintenance) return;
    const lvl = resources().level;
    const short = lvl === "restrict" || lvl === "reject";
    // Only the kinds this worker answers: the iMessage line's jobs ("imessage") go back through its own outbox.
    const job = jobs.claim<{ conversation: string; text: string; private?: boolean }>(short ? [REMINDER_KIND, PLAN_KIND] : ["turn", REMINDER_KIND, PLAN_KIND], [STEP_KIND]);
    if (!job) return;
    if (job.kind === REMINDER_KIND) { void remind(job as unknown as Job<ReminderPayload>); return; }
    if (job.kind === PLAN_KIND) { void plan(job as unknown as Job); return; }
    working = true;
    const beat = setInterval(() => { if (!jobs.heartbeat(job) || jobs.isCancelled(job)) abort.abort(); }, Math.max(1000, jobs.limits.leaseMs / 3));
    const abort = new AbortController();
    try {
      if (jobs.isCancelled(job)) return;
      const r = await o.chat.turn(job.account, job.payload.conversation, job.payload.text, { signal: abort.signal, private: job.payload.private === true });
      if (r.limited === "cancelled") return;
      if (r.limited === "pool-limit" || r.limited === "user-limit" || r.limited === "no-free-model" || r.limited === "busy") jobs.fail(job, r.limited, 10 * 60_000);
      // A background task's files cannot be kept (results are small, sealed rows): say so instead of implying they were sent.
      else jobs.complete(job, { reply: r.reply.slice(0, 2000), ...(r.files?.length ? { filesNotKept: r.files.map((f) => f.name) } : {}) });
    } catch (e) {
      jobs.fail(job, e instanceof Error ? e.name : "error");
    } finally { clearInterval(beat); working = false; }
  }
  /** A due reminder: kept in the account's newest conversation (seen on the web) and sent to its own chat. */
  async function remind(job: Job<ReminderPayload>) {
    try {
      const sent = await tell(job.account, `Reminder: ${job.payload.text}`);
      jobs.complete(job, { sent });
    } catch (e) { jobs.fail(job, e instanceof Error ? e.name : "error"); }
  }
  async function tell(account: string, text: string): Promise<boolean> {
    const t = store.tenant(account), conv = t.conversations()[0];
    if (conv) { try { t.addMessage(conv.id, "assistant", text); } catch { /* storage full: the chat send still goes */ } }
    // Well inside the 60 s lease, so a slow send is never handed out (and sent) a second time.
    return o.deliver ? await Promise.race([o.deliver(account, text).catch(() => false), new Promise<boolean>((r) => setTimeout(() => r(false), 20_000).unref?.())]) : false;
  }
  /** To-dos that are due and events that begin (ADR-0422): what there is to say is decided now, so one that was ticked off says nothing. */
  async function plan(job: Job) {
    try {
      const due = o.plans.due(job.account);
      const sent = due ? await tell(job.account, due.text) : false;
      due?.said(); // first: if this process ends here, the job runs once more, finds nothing to say and sets the next timer
      jobs.complete(job, { sent });
    } catch (e) { jobs.fail(job, e instanceof Error ? e.name : "error"); }
  }
  const worker = setInterval(() => { void work().catch(() => o.log("A background task failed to start.")); }, 2_000).unref();

  function admin(req: IncomingMessage): string {
    const auth = String(req.headers.authorization ?? "");
    if (!o.adminToken || o.adminToken.length < 32 || !auth.startsWith("Bearer ") || !equal(auth.slice(7), o.adminToken)) throw new HttpError(401, "Unauthorized.");
    return "operator";
  }

  /** Counts and states only: no conversation, memory or email content ever leaves here. */
  function metrics() {
    const t = store.totals();
    const sessions = accounts.attach((db) => ({
      active: Number(db.prepare("SELECT COUNT(DISTINCT account) n FROM sessions WHERE expires > ?").get(now())!.n),
      users: Number(db.prepare("SELECT COUNT(*) n FROM accounts").get()!.n),
      suspended: Number(db.prepare("SELECT COUNT(*) n FROM suspended").get()!.n),
      dbBytes: Number(db.prepare("SELECT page_count * page_size n FROM pragma_page_count(), pragma_page_size()").get()!.n),
      perUser: db.prepare("SELECT bytes FROM storage ORDER BY bytes DESC LIMIT 10").all().map((r) => Number(r.bytes)),
    }));
    const sorted = [...latency].sort((a, b) => a - b);
    const pct = (p: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]! : 0;
    return {
      uptimeMs: now() - started, users: sessions.users, activeUsers: sessions.active, suspended: sessions.suspended,
      storage: { totalBytes: t.bytes, limitBytes: store.limits.globalBytes, largestUsers: sessions.perUser, conversations: t.conversations, memories: t.memories, databaseBytes: sessions.dbBytes },
      resources: resources().list, level: resources().level, jobs: jobs.counts(),
      models: { eligible: o.gate.eligible().map((c) => `${c.provider}/${c.model}`), health: o.gate.health() },
      http: { requests, errors, p50ms: pct(0.5), p95ms: pct(0.95) },
      costUsd: { platformBudget: 0, spent: 0, note: "Only models priced at $0 can be chosen; no paid path exists." },
      backups: o.backupDir ? listBackups(o.backupDir).slice(0, 3).map((b) => ({ at: b.at, bytes: b.bytes })) : [],
      settings: control.settings(),
    };
  }

  async function handle(req: IncomingMessage, res: ServerResponse, path: string, client: string): Promise<boolean> {
    const source = sourceKey(client);
    const t0 = performance.now();
    requests++;
    try { return await route(req, res, path, source, networkKey(client)); } catch (e) {
      errors++;
      if (e instanceof HashBusy) throw new HttpError(503, e.message);
      throw e;
    } finally {
      latency.push(performance.now() - t0);
      if (latency.length > 2000) latency.splice(0, 1000);
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse, path: string, source: string, network?: string): Promise<boolean> {
    // ---- Operator console ----
    if (path.startsWith("/admin/")) {
      const actor = admin(req);
      if (req.method === "GET" && path === "/admin/metrics") { send(res, 200, metrics()); return true; }
      if (req.method === "GET" && path === "/admin/audit") { send(res, 200, control.auditLog()); return true; }
      if (req.method !== "POST") throw new HttpError(404, "Not found.");
      if (path === "/admin/settings") { send(res, 200, control.update(actor, await input(req, A.settings) as Partial<PlatformSettings>)); return true; }
      if (path === "/admin/suspend") { const b = await input(req, A.account); control.suspend(actor, b.account, b.reason); accounts.endSessions(b.account); send(res, 200, { ok: true }); return true; }
      if (path === "/admin/unsuspend") { const b = await input(req, A.account); control.unsuspend(actor, b.account); send(res, 200, { ok: true }); return true; }
      if (path === "/admin/jobs/stop") { const b = await input(req, A.job); const ok = jobs.stop(b.id); control.audit(actor, "stop-job", b.id); send(res, 200, { ok }); return true; }
      if (path === "/admin/backup") {
        if (!o.backupDir) throw new HttpError(503, "No backup folder is set (IMPEX_PUBLIC_BACKUP_DIR).");
        const info = await accounts.attach((db, key) => backup(db, key, o.backupDir!, { keep: 7, maxBytes: BACKUP_MAX }));
        control.audit(actor, "backup", String(info.bytes));
        send(res, 200, { at: info.at, bytes: info.bytes }); return true;
      }
      throw new HttpError(404, "Not found.");
    }
    if (req.method !== "POST") return false;
    const s = control.settings();
    // The desktop app's login and what it keeps sealed here (ADR-0424). Its own proof (a bearer token), never the cookie.
    if (path.startsWith("/api/saved/")) {
      await saved.handle(req, res, path, {
        now, source, network, signupsPaused: s.signupsPaused || s.maintenance, full: s.maintenance || resources().level === "reject",
        suspended: (account) => control.isSuspended(account), onAccountDeleted: o.onAccountDeleted,
      });
      return true;
    }

    // ---- Accounts ----
    // Codes are bound to the browser that asked (a __Host- cookie); emails are sent in the background and every answer
    // is the same whether or not the email has an account, so neither the reply nor its timing tells who is registered.
    const CODE_COOKIE = "__Host-impex-code";
    const codeBrowser = (res: ServerResponse) => { const b = opaque(); res.setHeader("set-cookie", cookie(b, CHALLENGE_TTL / 1000, CODE_COOKIE)); return b; };
    const deliver = (address: string, code: string | undefined, purpose: "signup" | "reset") => {
      if (!code || !o.sendCode) return;
      void o.sendCode(address, code, purpose).then((ok) => { if (!ok) o.log("A verification email could not be sent."); }, () => o.log("A verification email could not be sent."));
    };
    // Guessing is bounded by codes, not by counting wrong answers per email: each code takes five tries (useCode), and an
    // email gets at most CODES_PER_DAY codes. A per-email count of wrong answers let anyone lock a stranger out of reset
    // with 20 requests and a made-up cookie, and answered 429 only for registered emails (who is registered).
    // Every limit below is taken before the account is looked up, so it answers the same for any email.
    const CODES_PER_DAY = 10;
    // Sign-up and sign-in hash a password, which costs real CPU; many /64s of one /48 share one allowance, so a site
    // with a free tunnel cannot keep the hash queue full for everyone (E-12). IPv4: the address is already the source.
    const wide = (name: string, max: number, window: number) => network ? [{ key: `${name}:net:${accounts.blind(network)}`, max, window }] : [];
    if (path === "/api/register") {
      if (s.signupsPaused || s.maintenance) throw new HttpError(503, "New accounts are paused right now. Try again later.");
      if (!o.sendCode) throw new HttpError(503, "Signup is waiting for verified email delivery.");
      const b = await input(req, S.register);
      const problem = passwordProblem(b.password);
      if (problem) throw new HttpError(400, problem);
      limit([{ key: `register:source:${accounts.blind(source)}`, max: 10, window: 600_000 }, { key: `register:email:${accounts.blind(b.email)}`, max: 3, window: CHALLENGE_TTL }, { key: `register:email-day:${accounts.blind(b.email)}`, max: CODES_PER_DAY, window: 86_400_000 }, { key: "register:global", max: 300, window: 3_600_000 }, ...wide("register", 30, 600_000)],
        "Too many signup attempts. Try again in 10 minutes.");
      // Asked before the account is looked up, so the answer is the same for every email. Closed when the day's emails
      // left are only the share kept for password resets: a clear "full" instead of a code that never comes (E-12).
      if (o.signupOpen && !await o.signupOpen()) throw new HttpError(503, "New accounts are full for today. Try again tomorrow.");
      const hash = await hashPassword(b.password, { room });
      const browser = codeBrowser(res);
      if (!accounts.accountForEmail(b.email)) deliver(b.email, accounts.issueCode("signup", b.email, { hash }, now(), browser), "signup");
      send(res, 200, { ok: true, next: "Enter the six-digit code we emailed you." }); return true;
    }
    if (path === "/api/register/verify") {
      const b = await input(req, S.verify);
      limit([{ key: `verify:source:${accounts.blind(source)}`, max: 30, window: CHALLENGE_TTL }], "Too many attempts. Try again in 10 minutes.");
      const browser = sessionToken(req, CODE_COOKIE);
      const p = browser && accounts.useCode<{ hash: string }>("signup", b.email, b.code, now(), browser);
      if (!p) throw new HttpError(400, "That code is wrong, expired or already used.");
      const account = accounts.createPasswordAccount(b.email, p.hash, now());
      if (!account) throw new HttpError(409, "This email already has an account. Sign in instead.");
      store.provision(account, now());
      try { o.onEmail?.(account, b.email); } catch { /* a mailbox name never blocks sign-up; the next sign-in or sweep makes it */ }
      res.setHeader("set-cookie", [cookie(accounts.startSession(account, now()), SESSION_TTL / 1000), cookie("", 0, CODE_COOKIE)]);
      send(res, 200, { ok: true }); return true;
    }
    if (path === "/api/login") {
      const b = await input(req, S.login);
      // Only failures count, per email and source: a stranger cannot lock someone out from elsewhere. The per-email
      // ceiling across all sources bounds guessing from many addresses; a browser that already signed in to this email
      // (a device cookie, OWASP's "device cookies") is not held by it, so that ceiling cannot lock the owner out.
      const mine = `loginfail:${accounts.blind(b.email)}:${accounts.blind(source)}`, all = `loginfail:${accounts.blind(b.email)}`;
      const device = sessionToken(req, DEVICE_COOKIE);
      const known = Boolean(device) && accounts.remembered(deviceKey(b.email, device!), now());
      if (accounts.used(mine, 900_000, now(), true) >= 10 || (!known && accounts.used(all, 3_600_000, now(), true) >= 100)) throw new HttpError(429, "Too many wrong passwords. Wait 15 minutes and try again.");
      limit([{ key: `login:source:${accounts.blind(source)}`, max: 30, window: 900_000 }, ...wide("login", 100, 900_000)], "Too many sign-in attempts. Wait 15 minutes and try again.");
      const found = accounts.passwordFor(b.email);
      // A browser that already signed in to this email hashes in the reserved slots, so a flood cannot keep it out.
      const ok = await verifyPassword(b.password, found.hash, { reserved: known, room }); // same work when the email is unknown
      if (!ok || !found.account) {
        accounts.charge([{ key: mine, window: 900_000, units: 1, sliding: true }, { key: all, window: 3_600_000, units: 1, sliding: true }], now());
        throw new HttpError(401, "Wrong email or password.");
      }
      if (control.isSuspended(found.account)) throw new HttpError(403, "This account is suspended.");
      store.provision(found.account, now()); // older accounts made before the platform get their space now
      try { o.onEmail?.(found.account, b.email); } catch { /* see sign-up */ }
      signIn(res, found.account, trustDevice(req, b.email));
      send(res, 200, { ok: true }); return true;
    }
    if (path === "/api/password/forgot") {
      const b = await input(req, S.forgot);
      // E-451: the per-email ceilings bound how many codes strangers can send to someone (no email bombing), but they
      // must not lock the owner out: a browser that already signed in to this email (its device cookie) is counted on
      // its own key instead, the way sign-in treats it. A new browser of the owner's can still be held for a day.
      const device = sessionToken(req, DEVICE_COOKIE);
      const known = Boolean(device) && accounts.remembered(deviceKey(b.email, device!), now());
      const perEmail = known
        ? [{ key: `forgot:device:${accounts.blind(b.email)}:${accounts.blind(device!)}`, max: 3, window: CHALLENGE_TTL }]
        : [{ key: `forgot:email:${accounts.blind(b.email)}`, max: 3, window: CHALLENGE_TTL }, { key: `forgot:email-day:${accounts.blind(b.email)}`, max: CODES_PER_DAY, window: 86_400_000 }];
      limit([{ key: `forgot:source:${accounts.blind(source)}`, max: 10, window: 600_000 }, ...perEmail], "Too many requests. Try again in 10 minutes.");
      const browser = codeBrowser(res);
      if (accounts.accountForEmail(b.email)) deliver(b.email, accounts.issueCode("reset", b.email, {}, now(), browser), "reset");
      send(res, 200, { ok: true, next: "If that email has an account, a code is on its way." }); return true;
    }
    if (path === "/api/password/reset") {
      const b = await input(req, S.reset);
      const problem = passwordProblem(b.password);
      if (problem) throw new HttpError(400, problem);
      limit([{ key: `reset:source:${accounts.blind(source)}`, max: 30, window: CHALLENGE_TTL }], "Too many attempts. Try again in 10 minutes.");
      if (!room(HASH_BYTES)) throw new HttpError(503, "IMPEX is busy right now. Try again in a moment."); // before the code is used up
      const account = accounts.accountForEmail(b.email);
      const browser = sessionToken(req, CODE_COOKIE);
      const used = browser && accounts.useCode("reset", b.email, b.code, now(), browser);
      if (!used || !account) throw new HttpError(400, "That code is wrong, expired or already used.");
      // A right code proves the email: reserved hash slots. Ends every other session.
      accounts.setPassword(account, await hashPassword(b.password, { reserved: true, room }), now());
      if (control.isSuspended(account)) { res.setHeader("set-cookie", cookie("", 0, CODE_COOKIE)); throw new HttpError(403, "This account is suspended."); }
      res.setHeader("set-cookie", [cookie(accounts.startSession(account, now()), SESSION_TTL / 1000), cookie("", 0, CODE_COOKIE)]);
      send(res, 200, { ok: true }); return true;
    }

    // ---- Everything below needs a signed-in, active account ----
    const platformPaths = /^\/api\/(conversations|messages|say|memory|tasks|export|usage|account|logout-everywhere|call)(\/|$)/;
    if (!platformPaths.test(path)) return false;
    const token = sessionToken(req);
    const account = token ? accounts.sessionAccount(token, now()) : undefined;
    if (!account) throw new HttpError(401, "Sign in to your IMPEX account.");
    if (control.isSuspended(account)) throw new HttpError(403, "This account is suspended.");
    if (s.maintenance) throw new HttpError(503, "IMPEX is under maintenance. Your data is safe; try again shortly.");
    limit([{ key: `request:${account}`, max: 60, window: 60_000 }], "Too many requests. Try again in a minute.");
    if (!provisioned.has(account)) { store.provision(account, now()); if (provisioned.size > 50_000) provisioned.clear(); provisioned.add(account); }
    const t = store.tenant(account);

    if (path === "/api/logout-everywhere") { await input(req, S.none); accounts.endSessions(account); res.setHeader("set-cookie", cookie("", 0)); send(res, 200, { ok: true }); return true; }
    if (path === "/api/usage") {
      await input(req, S.none);
      send(res, 200, { storage: t.usage(), aiToday: { requests: accounts.used(`user:${account}:requests`, 86_400_000, now()), requestLimit: s.userRequestsPerDay, tokens: accounts.used(`user:${account}:tokens`, 86_400_000, now()), tokenLimit: s.userTokensPerDay } });
      return true;
    }
    if (path === "/api/conversations/list") { const b = await input(req, S.page); send(res, 200, t.conversations({ ...(b.before ? { before: b.before } : {}), archived: Boolean(b.archived) })); return true; }
    if (path === "/api/conversations/create") { const b = await input(req, S.create); send(res, 200, quota(() => t.createConversation(b.title))); return true; }
    if (path === "/api/conversations/rename") { const b = await input(req, S.rename); send(res, 200, { ok: quota(() => t.renameConversation(b.id, b.title)) }); return true; }
    if (path === "/api/conversations/archive") { const b = await input(req, S.archive); send(res, 200, { ok: t.archiveConversation(b.id, b.archived) }); return true; }
    if (path === "/api/conversations/delete") { const b = await input(req, S.byId); const ok = t.deleteConversation(b.id); if (ok) o.chat.recent.forget(`${account}:${b.id}`); send(res, 200, { ok }); return true; }
    if (path === "/api/messages") { const b = await input(req, S.messages); send(res, 200, t.messages(b.id, b.before ? { before: b.before } : {})); return true; }
    if (path === "/api/say") {
      const b = await input(req, S.say);
      if (resources().level === "reject") throw new HttpError(503, "IMPEX is at capacity right now. Your conversations are safe; try again in a few minutes.");
      const release = await slot();
      try {
        const r = await quota(() => o.chat.turn(account, b.conversation, b.text, { private: Boolean(b.private) }));
        // Files go to the web app as base64 (a Buffer would serialise as an array of numbers, 3-4x larger).
        const { files, ...rest } = r;
        send(res, 200, { ...rest, ...(files ? { files: files.map((f) => ({ name: f.name, mime: f.mime, data: f.bytes.toString("base64") })) } : {}), usage: t.usage() }); return true;
      } finally { release(); }
    }
    // ---- The call page (ADR-0176): speak, hear the answer. One utterance in, one reply out; the server keeps no audio. ----
    if (path === "/api/call/config") {
      await input(req, S.none);
      const can = o.chat.callAbilities(account);
      send(res, 200, { listen: can.listen, serverVoice: can.speak, maxSeconds: 20, notice: CALL_NOTICE }); return true;
    }
    if (path === "/api/call/turn") {
      limit([{ key: `call-turn:${account}`, max: 30, window: 60_000 }], "Slow down a little: too many spoken turns in a minute.");
      if (resources().level === "reject") throw new HttpError(503, "IMPEX is at capacity right now. Your conversations are safe; try again in a few minutes.");
      if (req.method !== "POST" || String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "audio/wav") throw new HttpError(415, "Expected WAV audio.");
      const url = new URL(req.url ?? "/", "http://x");
      const conversation = z.string().uuid().safeParse(url.searchParams.get("c"));
      if (!conversation.success) throw new HttpError(400, "Check the information you entered.");
      const priv = url.searchParams.get("p") === "1";
      const wav = await readBody(req, CALL_LIMITS.maxBytes);
      const checked = checkWav(wav);
      if (!checked.ok) throw new HttpError(400, checked.reason);
      // A caller who hangs up or closes the page stops the work: no answer is generated for nobody.
      const gone = new AbortController();
      res.on("close", () => { if (!res.writableEnded) gone.abort(); });
      const release = await slot();
      try {
        const t0 = performance.now();
        const heard = await o.chat.listen(account, { kind: "audio", mime: "audio/wav", bytes: wav }, { signal: gone.signal, private: priv });
        const listenMs = Math.round(performance.now() - t0);
        if ("error" in heard) { send(res, 200, { heard: "", reply: "", limited: heard.limited ?? "speech", ...(heard.error ? { note: heard.error } : {}), listenMs }); return true; }
        const t1 = performance.now();
        const r = await quota(() => o.chat.turn(account, conversation.data, heard.text, { signal: AbortSignal.any([gone.signal, AbortSignal.timeout(CALL_LIMITS.turnMs)]), private: priv, voice: true }));
        const thinkMs = Math.round(performance.now() - t1);
        const reply = r.limited === "cancelled" ? "Sorry, that took too long. Could you say it again?" : spoken(splitCallReply(r.reply).say); // what is to be read or pasted is in the chat
        send(res, 200, { heard: heard.text, reply, ...(r.limited ? { limited: r.limited } : {}), ...(r.model ? { model: r.model } : {}), ...(r.files?.length ? { filesInChat: true } : {}), listenMs, thinkMs }); return true;
      } finally { release(); }
    }
    if (path === "/api/call/speak") {
      limit([{ key: `call-speak:${account}`, max: 90, window: 60_000 }], "Too many sentences to speak in a minute.");
      const b = await input(req, S.callSpeak);
      const made = await o.chat.speak(account, b.text, { private: Boolean(b.private) });
      if ("limited" in made) { send(res, 200, { limited: made.limited }); return true; }
      res.writeHead(200, { "content-type": made.mime === "audio/mpeg" ? "audio/mpeg" : "application/octet-stream" });
      res.end(made.audio); return true;
    }
    if (path === "/api/memory/list") { const b = await input(req, S.memList); send(res, 200, t.memories({ ...(b.layer ? { layer: b.layer } : {}), history: Boolean(b.history), offset: b.offset ?? 0 })); return true; }
    if (path === "/api/memory/add") { const b = await input(req, S.memAdd); send(res, 200, quota(() => t.remember({ layer: b.layer, text: b.text, source: "user", ...(b.scope ? { scope: b.scope } : {}) }))); return true; }
    if (path === "/api/memory/update") { const b = await input(req, S.memEdit); send(res, 200, quota(() => t.update(b.id, b.text))); return true; }
    if (path === "/api/memory/confirm") { const b = await input(req, S.byId); send(res, 200, { ok: t.confirm(b.id) }); return true; }
    if (path === "/api/memory/disable") { const b = await input(req, S.memFlag); send(res, 200, { ok: t.disable(b.id, b.disabled) }); return true; }
    if (path === "/api/memory/delete") { const b = await input(req, S.byId); send(res, 200, { ok: t.forget(b.id) }); return true; }
    if (path === "/api/tasks/start") {
      const b = await input(req, S.task);
      if (s.backgroundOff) throw new HttpError(503, "Background tasks are paused right now.");
      if (!t.conversation(b.conversation)) throw new HttpError(404, "Conversation not found.");
      let jobId: string;
      try { jobId = jobs.enqueue(account, "turn", { conversation: b.conversation, text: b.text, ...(b.private ? { private: true } : {}) }); } catch (e) { throw new HttpError(429, e instanceof Error ? e.message : "Queue full."); }
      setImmediate(() => { void work().catch(() => {}); });
      send(res, 200, { id: jobId }); return true;
    }
    if (path === "/api/tasks/list") { await input(req, S.none); send(res, 200, jobs.list(account)); return true; }
    if (path === "/api/tasks/cancel") { const b = await input(req, S.byId); send(res, 200, { ok: jobs.cancel(account, b.id) }); return true; }
    if (path === "/api/tasks/retry") { const b = await input(req, S.byId); send(res, 200, { ok: jobs.retryDead(account, b.id) }); return true; }
    if (path === "/api/tasks/result") { const b = await input(req, S.byId); send(res, 200, { result: jobs.result(account, b.id) ?? null }); return true; }
    if (path === "/api/export") { await input(req, S.none); limit([{ key: `export:${account}`, max: 5, window: 3_600_000 }], "Exports are limited to five an hour."); send(res, 200, { ...t.export(), lists: part(() => o.chat.lists(account)), people: part(() => o.chat.people(account)), records: part(() => o.chat.records(account)), flashcards: part(() => o.chat.cards(account)), meetings: part(() => o.chat.meetings(account)), places: part(() => o.chat.places(account)), tasks: jobs.list(account, 200) }); return true; }
    if (path === "/api/account/delete") {
      const b = await input(req, S.deleteAccount);
      const pw = accounts.attach((db) => db.prepare("SELECT hash FROM passwords WHERE account = ?").get(account));
      if (!pw || !await verifyPassword(b.password, String(pw.hash), { reserved: true, room })) throw new HttpError(401, "Wrong password.");
      accounts.delete(account); // cascades: sessions, conversations, messages, memory, search terms, jobs (usage counters expire within a day)
      provisioned.delete(account);
      try { o.onAccountDeleted?.(account); } catch { o.log("An account's iMessage data could not be removed."); }
      res.setHeader("set-cookie", cookie("", 0));
      send(res, 200, { ok: true }); return true;
    }
    throw new HttpError(404, "Not found.");
  }

  return { handle, metrics, work, level: () => resources().level, close() { clearInterval(worker); } };
}
