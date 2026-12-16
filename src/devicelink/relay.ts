// The device relay (ADR-0180): links a person's account on the public iMessage line to the IMPEX app on their own PC.
// The PC only ever connects out (long poll); nothing reaches into it. Pairing needs a code shown on the PC and a click on
// the PC, one account per PC and one PC per account, and "stop" / "disconnect" from iMessage or the app ends it at once.
// Text from the relay is a request to the PC's agent, never a command: consequential steps are approved on the PC.
// No message log: queued text lives in memory until it is delivered, answered or expired.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";

export interface DeviceRelayOptions {
  /** SQLite file for devices and pairing codes (":memory:" in tests). Never the owner's database. */
  dbFile: string;
  /** Sends a later text to the account on the iMessage line (an answer that came after the wait, a pairing result). */
  push: (account: string, text: string) => Promise<void>;
  /** What the PC shows to identify the account waiting to pair (a masked phone number). Never the full number. */
  label?: (account: string) => string;
  /** The free-model route for paired devices (the broker), given an OpenAI-style chat body. Unset: the route answers 503. */
  model?: (deviceId: string, body: unknown, signal: AbortSignal) => Promise<unknown>;
  now?: () => number;
  random?: (bytes: number) => Buffer;
  replyWaitMs?: number;
  pollWaitMs?: number;
  messageTtlMs?: number;
  codeTtlMs?: number;
  /** Requests a device may make to the model route in one UTC day, and all devices together. */
  modelPerDevice?: number;
  modelGlobal?: number;
  /** The client address for rate limits (behind a proxy, the proxy's verified header). Default: the socket's address. */
  clientIp?: (req: IncomingMessage) => string;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

export type HandleResult = { handled: false } | { handled: true; reply: string };

/** One item the PC receives from a poll. */
export type DeviceItem =
  | { kind: "message"; id: string; text: string; at: number }
  | { kind: "pair-request"; id: string; label: string; at: number }
  | { kind: "paired"; id: string; at: number };

interface Pending {
  item: DeviceItem;
  expires: number;
  /** Resolves the iMessage turn still waiting for this answer; unset once the wait is over (the answer is pushed). */
  waiter?: (text: string) => void;
}

interface DeviceRow { id: string; account: string | null; pending_account: string | null; pending_since: number | null; revoked: number; last_seen: number; created: number }

const DAY = 86_400_000;
const PAIR = /^pair\s+([0-9][0-9 -]{6,14}[0-9])$/i;
const KILL = /^(stop|disconnect)[.!]?$/i;
const MAX_TEXT = 20_000;
const MAX_BODY = 256 * 1024;
const WRONG_CODES = 5, LOCK_MS = 15 * 60_000, GLOBAL_TRIES_PER_HOUR = 300, REGISTER_PER_IP_HOUR = 10;
const ACK_MS = 30_000, TASK_MS = 2 * 3_600_000;
const OFFLINE_MS = 90_000, SILENT_DROP_MS = 30 * DAY, UNPAIRED_DROP_MS = DAY;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const digits = (code: string) => code.replace(/[^0-9]/g, "");
/** "+15551234567" -> "•••• 4567"; anything else -> its last 4 characters behind dots. */
export const maskAccount = (account: string) => `•••• ${account.replace(/[^0-9A-Za-z]/g, "").slice(-4)}`;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function createDeviceRelay(o: DeviceRelayOptions) {
  const now = o.now ?? Date.now;
  const random = o.random ?? randomBytes;
  const log = o.log ?? (() => {});
  const label = o.label ?? maskAccount;
  const replyWaitMs = o.replyWaitMs ?? 60_000;
  const pollWaitMs = o.pollWaitMs ?? 25_000;
  const messageTtlMs = o.messageTtlMs ?? 10 * 60_000;
  const codeTtlMs = o.codeTtlMs ?? 10 * 60_000;
  const modelPerDevice = o.modelPerDevice ?? 300;
  const modelGlobal = o.modelGlobal ?? 5_000;
  const clientIp = o.clientIp ?? ((req: IncomingMessage) => req.socket.remoteAddress ?? "?");

  const db = new DatabaseSync(o.dbFile);
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL UNIQUE, account TEXT UNIQUE,
      pending_account TEXT, pending_since INTEGER, revoked INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS codes (code_hash TEXT PRIMARY KEY, device_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS model_use (device_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (device_id, day));
  `);

  // In memory only: queues, poll waiters, rate-limit counters.
  const queues = new Map<string, Pending[]>();
  const inflight = new Map<string, { p: Pending; device: string; account: string }>();
  const unacked = new Map<string, { p: Pending; device: string; account: string | null; deadline: number }>();
  const pollers = new Map<string, Set<() => void>>();
  const wrong = new Map<string, { n: number; until: number }>();
  const tries: number[] = [];
  const registers = new Map<string, number[]>();

  const id = () => random(12).toString("base64url");
  const device = (deviceId: string) => db.prepare("SELECT id, account, pending_account, pending_since, revoked, last_seen, created FROM devices WHERE id = ?").get(deviceId) as DeviceRow | undefined;
  const byAccount = (account: string) => db.prepare("SELECT id, account, pending_account, pending_since, revoked, last_seen, created FROM devices WHERE account = ? AND revoked = 0").get(account) as DeviceRow | undefined;

  function wake(deviceId: string) {
    for (const f of pollers.get(deviceId) ?? []) f();
  }
  function enqueue(deviceId: string, p: Pending) {
    const q = queues.get(deviceId) ?? [];
    q.push(p);
    queues.set(deviceId, q);
    wake(deviceId);
  }
  function newCode(deviceId: string): string {
    db.prepare("DELETE FROM codes WHERE device_id = ? OR expires <= ?").run(deviceId, now());
    for (;;) {
      const code = String(random(4).readUInt32BE(0) % 100_000_000).padStart(8, "0");
      const r = db.prepare("INSERT OR IGNORE INTO codes (code_hash, device_id, expires) VALUES (?, ?, ?)").run(sha256(code), deviceId, now() + codeTtlMs);
      if (r.changes === 1) return code;
    }
  }
  function revoke(deviceId: string, why: string) {
    db.prepare("UPDATE devices SET revoked = 1, account = NULL, pending_account = NULL, pending_since = NULL WHERE id = ?").run(deviceId);
    db.prepare("DELETE FROM codes WHERE device_id = ?").run(deviceId);
    for (const p of queues.get(deviceId) ?? []) p.waiter?.("");
    queues.delete(deviceId);
    for (const [k, v] of inflight) if (v.device === deviceId) { v.p.waiter?.(""); inflight.delete(k); }
    for (const [k, v] of unacked) if (v.device === deviceId) { v.p.waiter?.(""); unacked.delete(k); }
    wake(deviceId);
    log("devicelink_revoked", { why });
  }

  // ---- iMessage side ----

  async function pair(account: string, code: string): Promise<string> {
    if (byAccount(account)) return "This number is already linked to a PC. Text disconnect first to link another one.";
    const t = now();
    const w = wrong.get(account);
    if (w && w.until > t) return "Too many wrong codes. Wait 15 minutes, then try again with the code your PC shows.";
    while (tries.length && tries[0]! < t - 3_600_000) tries.shift();
    if (tries.length >= GLOBAL_TRIES_PER_HOUR) return "Linking is busy right now. Try again in a few minutes.";
    tries.push(t);
    const row = db.prepare("SELECT device_id FROM codes WHERE code_hash = ? AND expires > ?").get(sha256(digits(code)), t) as { device_id: string } | undefined;
    const target = row && device(row.device_id);
    if (!target || target.revoked || target.account) {
      const n = (w && w.until <= t && w.n >= WRONG_CODES ? 0 : (w?.n ?? 0)) + 1;
      wrong.set(account, { n, until: n >= WRONG_CODES ? t + LOCK_MS : 0 });
      log("devicelink_pair_wrong");
      return "That code is not valid or has expired. Open IMPEX on your PC for the current code.";
    }
    wrong.delete(account);
    db.prepare("DELETE FROM codes WHERE device_id = ?").run(target.id);
    db.prepare("UPDATE devices SET pending_account = ?, pending_since = ? WHERE id = ?").run(account, t, target.id);
    enqueue(target.id, { item: { kind: "pair-request", id: id(), label: label(account), at: t }, expires: t + codeTtlMs });
    return "Almost done: on your PC, click Confirm in IMPEX to finish linking.";
  }

  /**
   * One text from an account on the public line. Pairing and the kill switch are handled here; a paired account's other
   * texts go to its PC. `{ handled: false }`: not for a device (the public assistant answers as before).
   */
  async function handle(account: string, text: string, signal?: AbortSignal): Promise<HandleResult> {
    const t = text.trim();
    const pairing = PAIR.exec(t);
    if (pairing) return { handled: true, reply: await pair(account, pairing[1]!) };
    const linked = byAccount(account);
    if (!linked) return { handled: false };
    if (KILL.test(t)) {
      revoke(linked.id, "imessage");
      return { handled: true, reply: "Disconnected. Your PC no longer takes messages from here. Open IMPEX on the PC to link again." };
    }
    if (now() - linked.last_seen > OFFLINE_MS) return { handled: true, reply: "Your PC is offline or IMPEX is not running on it. Start IMPEX on the PC and text me again." };
    const at = now();
    const item: DeviceItem = { kind: "message", id: id(), text: t.slice(0, MAX_TEXT), at };
    const answer = await new Promise<string | undefined>((resolve) => {
      const p: Pending = { item, expires: at + messageTtlMs, waiter: resolve };
      const timer = setTimeout(() => { p.waiter = undefined; resolve(undefined); }, replyWaitMs);
      timer.unref?.();
      signal?.addEventListener("abort", () => { clearTimeout(timer); p.waiter = undefined; resolve(undefined); }, { once: true });
      const done = p.waiter!;
      p.waiter = (s) => { clearTimeout(timer); done(s); };
      enqueue(linked.id, p);
    });
    if (answer !== undefined) return { handled: true, reply: answer || "Your PC disconnected before it answered." };
    return { handled: true, reply: "Working on it on your PC. I'll text you when it's done." };
  }

  // ---- PC side (HTTP) ----

  function auth(req: IncomingMessage): DeviceRow & { revoked: number } {
    const h = req.headers.authorization ?? "";
    const m = /^Bearer ([A-Za-z0-9_-]{40,64})$/.exec(h);
    if (!m) throw new HttpError(401, "missing device secret");
    const hash = sha256(m[1]!);
    const row = db.prepare("SELECT id, secret_hash, account, pending_account, pending_since, revoked, last_seen, created FROM devices WHERE secret_hash = ?").get(hash) as (DeviceRow & { secret_hash: string }) | undefined;
    if (!row || !timingSafeEqual(Buffer.from(row.secret_hash), Buffer.from(hash))) throw new HttpError(401, "unknown device");
    if (row.revoked) throw new HttpError(410, "revoked");
    return row;
  }

  async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) throw new HttpError(413, "too large");
      chunks.push(c as Buffer);
    }
    if (!size) return {};
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* fall through */ }
    throw new HttpError(400, "bad json");
  }

  function register(ip: string) {
    const t = now();
    const recent = (registers.get(ip) ?? []).filter((x) => x > t - 3_600_000);
    if (recent.length >= REGISTER_PER_IP_HOUR) throw new HttpError(429, "too many registrations");
    recent.push(t);
    registers.set(ip, recent);
    const deviceId = id();
    const secret = random(32).toString("base64url");
    db.prepare("INSERT INTO devices (id, secret_hash, last_seen, created) VALUES (?, ?, ?, ?)").run(deviceId, sha256(secret), t, t);
    return { deviceId, secret, code: newCode(deviceId), codeExpires: t + codeTtlMs };
  }

  /** Expired items are dropped; a person still waiting is told, and nothing from the past runs later. */
  function takeQueue(deviceId: string, account: string | null): DeviceItem[] {
    const t = now();
    // Items handed to a poll that the PC never acknowledged (the connection died on the way) go back to the front.
    const back: Pending[] = [];
    for (const [k, v] of unacked) if (v.device === deviceId && v.deadline <= t) { unacked.delete(k); back.push(v.p); }
    const q = [...back, ...(queues.get(deviceId) ?? [])];
    const live: Pending[] = [];
    for (const p of q) {
      if (p.expires > t) { live.push(p); continue; }
      if (p.item.kind === "message" && account) {
        if (p.waiter) p.waiter("Your PC did not pick that up in time, so I dropped it. Send it again when the PC is on.");
        else void o.push(account, "Your PC did not pick up your last message in time, so I dropped it. Send it again.").catch(() => {});
      }
    }
    // A text the PC took but never answered within the task limit: the person is told, not left waiting for ever.
    for (const [k, v] of inflight) {
      if (v.device !== deviceId || v.p.expires > t) continue;
      inflight.delete(k);
      if (v.p.waiter) v.p.waiter("Your PC did not answer that in time. Send it again if it still matters.");
      else void o.push(v.account, "Your PC did not finish your last request in time. Send it again if it still matters.").catch(() => {});
    }
    queues.delete(deviceId);
    const out = live.slice(0, 10);
    if (live.length > 10) queues.set(deviceId, live.slice(10));
    for (const p of out) unacked.set(p.item.id, { p, device: deviceId, account, deadline: t + ACK_MS });
    return out.map((p) => p.item);
  }

  /** The PC confirms it received these items: texts become in flight (answerable for the task limit), the rest are done. */
  function ack(deviceId: string, ids: unknown) {
    if (!Array.isArray(ids)) throw new HttpError(400, "ids");
    const t = now();
    for (const i of ids.slice(0, 50)) {
      const v = typeof i === "string" ? unacked.get(i) : undefined;
      if (!v || v.device !== deviceId) continue;
      unacked.delete(i as string);
      if (v.p.item.kind === "message" && v.account) {
        v.p.expires = t + TASK_MS;
        inflight.set(v.p.item.id, { p: v.p, device: deviceId, account: v.account });
      }
    }
  }

  async function poll(row: DeviceRow, signal: AbortSignal): Promise<DeviceItem[]> {
    const touch = () => db.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").run(now(), row.id);
    touch();
    let items = takeQueue(row.id, row.account);
    if (items.length) return items;
    await new Promise<void>((resolve) => {
      const set = pollers.get(row.id) ?? new Set();
      const finish = () => { clearTimeout(timer); set.delete(finish); resolve(); };
      const timer = setTimeout(finish, pollWaitMs);
      timer.unref?.();
      signal.addEventListener("abort", finish, { once: true });
      set.add(finish);
      pollers.set(row.id, set);
    });
    // The PC hung up while waiting: leave the queue for its next poll, never hand items to a dead connection.
    if (signal.aborted) return [];
    const now_ = device(row.id);
    if (!now_ || now_.revoked) throw new HttpError(410, "revoked");
    touch();
    items = takeQueue(row.id, now_.account);
    return items;
  }

  async function reply(row: DeviceRow, b: Record<string, unknown>) {
    const msgId = typeof b.id === "string" ? b.id : "";
    const text = typeof b.text === "string" ? b.text.slice(0, MAX_TEXT) : "";
    const u = unacked.get(msgId);
    const f = inflight.get(msgId) ?? (u?.account ? { p: u.p, device: u.device, account: u.account } : undefined);
    if (!f || f.device !== row.id || f.p.item.kind !== "message") throw new HttpError(404, "no such message");
    inflight.delete(msgId);
    unacked.delete(msgId);
    if (f.p.waiter) f.p.waiter(text);
    else if (row.account && text) await o.push(row.account, text);
  }

  async function confirmPair(row: DeviceRow, accept: boolean) {
    const account = row.pending_account;
    if (!account || row.pending_since === null) throw new HttpError(409, "nothing to confirm");
    db.prepare("UPDATE devices SET pending_account = NULL, pending_since = NULL WHERE id = ?").run(row.id);
    if (now() - row.pending_since > codeTtlMs) throw new HttpError(409, "pairing expired");
    if (!accept) { await o.push(account, "Linking was declined on the PC.").catch(() => {}); return { paired: false }; }
    if (byAccount(account)) throw new HttpError(409, "account already linked");
    db.prepare("UPDATE devices SET account = ? WHERE id = ?").run(account, row.id);
    enqueue(row.id, { item: { kind: "paired", id: id(), at: now() }, expires: now() + codeTtlMs });
    await o.push(account, "Linked. Text me here and IMPEX works on your PC. Text disconnect at any time to cut the link.").catch(() => {});
    log("devicelink_paired");
    return { paired: true };
  }

  async function model(row: DeviceRow, b: Record<string, unknown>, signal: AbortSignal) {
    if (!row.account) throw new HttpError(403, "link this PC first");
    if (!o.model) throw new HttpError(503, "no free model on this relay");
    const day = new Date(now()).toISOString().slice(0, 10);
    const mine = (db.prepare("SELECT n FROM model_use WHERE device_id = ? AND day = ?").get(row.id, day) as { n: number } | undefined)?.n ?? 0;
    const all = (db.prepare("SELECT SUM(n) AS n FROM model_use WHERE day = ?").get(day) as { n: number | null }).n ?? 0;
    if (mine >= modelPerDevice || all >= modelGlobal) throw new HttpError(429, "daily free model limit reached");
    db.prepare("INSERT INTO model_use (device_id, day, n) VALUES (?, ?, 1) ON CONFLICT(device_id, day) DO UPDATE SET n = n + 1").run(row.id, day);
    return o.model(row.id, b, signal);
  }

  function send(res: ServerResponse, status: number, value: unknown) {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(value));
  }

  /** Serves /device/v1/*; returns false for any other path so the caller can route it. */
  async function http(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://relay");
    if (!url.pathname.startsWith("/device/v1/")) return false;
    const route = `${req.method} ${url.pathname.slice("/device/v1/".length)}`;
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    try {
      switch (route) {
        case "POST register": send(res, 200, register(clientIp(req))); break;
        case "GET poll": { const row = auth(req); send(res, 200, { items: await poll(row, ac.signal) }); break; }
        case "POST ack": { const row = auth(req); ack(row.id, (await body(req)).ids); send(res, 200, { ok: true }); break; }
        case "POST reply": { const row = auth(req); await reply(row, await body(req)); send(res, 200, { ok: true }); break; }
        case "POST confirm-pair": { const row = auth(req); send(res, 200, await confirmPair(row, (await body(req)).accept === true)); break; }
        case "POST code": {
          const row = auth(req);
          if (row.account) throw new HttpError(409, "already linked");
          send(res, 200, { code: newCode(row.id), codeExpires: now() + codeTtlMs });
          break;
        }
        case "POST revoke": {
          const row = auth(req);
          revoke(row.id, "app");
          if (row.account) await o.push(row.account, "Your PC disconnected from IMPEX. Texts here no longer reach it.").catch(() => {});
          send(res, 200, { ok: true });
          break;
        }
        case "GET status": { const row = auth(req); send(res, 200, { linked: Boolean(row.account), label: row.account ? label(row.account) : undefined, waiting: row.pending_account ? label(row.pending_account) : undefined }); break; }
        case "POST model": { const row = auth(req); send(res, 200, await model(row, await body(req), ac.signal)); break; }
        default: send(res, 404, { error: "not found" });
      }
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message });
      else { log("devicelink_error", { error: e instanceof Error ? e.name : "error" }); if (!res.headersSent) send(res, 500, { error: "relay error" }); }
    }
    return true;
  }

  /** Drops devices silent for 30 days and registrations never linked within a day (offline uninstalls). */
  function sweep() {
    const t = now();
    const gone = db.prepare("SELECT id FROM devices WHERE (account IS NOT NULL AND last_seen < ?) OR (account IS NULL AND created < ?) OR revoked = 1").all(t - SILENT_DROP_MS, t - UNPAIRED_DROP_MS) as { id: string }[];
    for (const g of gone) {
      queues.delete(g.id);
      db.prepare("DELETE FROM codes WHERE device_id = ?").run(g.id);
      db.prepare("DELETE FROM devices WHERE id = ?").run(g.id);
    }
    db.prepare("DELETE FROM codes WHERE expires <= ?").run(t);
    db.prepare("DELETE FROM model_use WHERE day < ?").run(new Date(t - 2 * DAY).toISOString().slice(0, 10));
    return gone.length;
  }

  return { handle, http, sweep, close: () => db.close() };
}

export type DeviceRelay = ReturnType<typeof createDeviceRelay>;
