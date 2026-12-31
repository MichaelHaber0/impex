// Public IMPEX iMessage Free pilot, milestone 1 (ADR-0112). One operator-configured Photon Beta project, separate from
// the owner's: its own key, webhook path and signing secret, in the public process. A visitor submits the phone they
// text from; IMPEX creates a shared-line assignment for that handle (with an idempotency key) and returns the line and
// a one-time phrase. The phrase, typed as a direct iMessage from that handle to that line, binds one public account to
// that one conversation. Replies come from the public runtime (PlatformChat, its $0 model gate, the job queue) and go
// back only to the bound conversation. Nothing here reaches the owner's agent, ChatHub, vault or connector.
//
// Durable state lives in the public accounts database: line rows (one per handle), webhook receipts and an outbox.
// Phones are stored sealed and indexed by a keyed hash; message text only inside sealed jobs and the sealed outbox.
// Logs carry event names, never phones, keys or content.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { ApiError, Photon } from "@photon-ai/api";
import { z } from "zod";
import { lineHelp } from "./line-abilities.ts";
import { photonWebhook } from "../photon/webhook.ts";
import { zoneOfPhone } from "../shared/phone-zone.ts";
import type { Accounts } from "./accounts.ts";
import type { Control } from "./control.ts";
import type { PlatformChat } from "./conversation.ts";
import type { JobQueue } from "./jobs.ts";
import { seal, subkey, unseal } from "./seal.ts";
import { immediate } from "./sqlite-tx.ts";
import { START_WORDS } from "./talk-index.ts";
import { QuotaError, type TenantStore } from "./tenant-store.ts";

export const PHRASE_TTL = 10 * 60_000;
export const FREE_CAPACITY = 25;
const KIND = "imessage";
const CREATE_RETRY_MS = 15_000;
const CREATE_GIVE_UP_MS = 20 * 3_600_000; // Photon keeps an idempotency key 24 hours; stop well before.
const SEND_GIVE_UP_MS = 20 * 3_600_000;
const RECEIPT_RETENTION = 30 * 86_400_000;
const RELEASE_PARK_AFTER = 24; // unconfirmed release tries (about a day at the hourly cap) before the operator takes over
const MAX_TEXT = 2000;
const e164 = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
const providerId = z.string().regex(/^pho_[A-Za-z0-9_-]{1,120}$/);
const assignment = z.object({
  id: providerId, projectId: z.string(), platform: z.literal("imessage"), handle: z.string(),
  assignedPhoneNumber: e164, releasedAt: z.string().optional(),
}).loose();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS imessage_lines (
  handle TEXT PRIMARY KEY, phone TEXT NOT NULL, state TEXT NOT NULL, idem TEXT NOT NULL, assignment TEXT, line TEXT,
  phrase TEXT, expires INTEGER, account TEXT, conversation TEXT, space TEXT, sender TEXT, agent TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS imessage_lines_state ON imessage_lines(state, next_at);
CREATE TABLE IF NOT EXISTS imessage_receipts (event TEXT PRIMARY KEY, message TEXT NOT NULL UNIQUE, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS imessage_receipts_at ON imessage_receipts(at);
CREATE TABLE IF NOT EXISTS imessage_outbox (
  id TEXT PRIMARY KEY, handle TEXT NOT NULL REFERENCES imessage_lines(handle) ON DELETE CASCADE, job TEXT, body TEXT,
  stop INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, created INTEGER NOT NULL);
`;

/**
 * Line states. Every row may hold a Photon seat, so every row counts against capacity until its release is confirmed.
 * `parked`: a create or release IMPEX could not confirm in time; it keeps its seat counted and waits for the operator.
 */
type State = "creating" | "pending" | "active" | "stopping" | "releasing" | "parked";
interface Line {
  handle: string; state: State; idem: string; assignment?: string; line?: string; phrase?: string; expires?: number;
  account?: string; conversation?: string; space?: string; sender?: string; agent?: string; attempts: number; created: number; updated: number;
}

export type PilotMode = "operator" | "public";
export interface PilotConfig {
  mode: PilotMode;
  projectId: string;
  apiKey: string;
  webhookSecret: string;
  /** Seats the pilot may hold at once, pending assignments included (Photon Free: 25). */
  capacity?: number;
  /** Load tests only (scripts/load-imessage-server.ts): a line larger than the free plan's 25 seats. index.ts never sets it. */
  seatCeiling?: number;
  /** Operator mode: the only handles that may start (the operator's own test phones). */
  testHandles?: readonly string[];
}

export class StartError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const copy = {
  /** `more`: a welcome follows that already asks what the person needs (E-1450). */
  welcome: (more: boolean) => `You're connected to IMPEX. ${more ? "" : "Text me what you need: plans, research, drafts, files, reminders. "}Reply HELP to see what I can do, or STOP (in capitals) to disconnect and delete your data.`,
  stopHint: "To disconnect IMPEX and delete this conversation's data, reply STOP in capitals.",
  stop: "IMPEX is disconnected and this conversation's IMPEX data is deleted. You can start again from the IMPEX website.",
  textOnly: "I can read text messages only for now. Please type your request.",
  tooLong: `Please keep a message under ${MAX_TEXT} characters.`,
  busy: "You have several messages waiting. I'll answer them first; try again in a minute.",
  failed: "IMPEX couldn't answer that message. Please send it again.",
};

export const ALREADY_ISSUED = "A start message for this number was issued in the last 10 minutes. Send that message, or try again after it expires.";

/** A stable UUID-shaped idempotency key for one logical send, so a retry after an unclear result is one message. */
function idemKey(purpose: string): string {
  const h = createHash("sha256").update(`impex-public-imessage:${purpose}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** What a failed Photon call means: definitely not done, maybe done (retry with the same key), or a specific problem. */
function classify(error: unknown): { definite: boolean; code?: string; status?: number } {
  if (error instanceof ApiError) {
    const code = typeof error.body === "object" && error.body && "code" in error.body && typeof error.body.code === "string" ? error.body.code : undefined;
    const definite = error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429 && code !== "IDEMPOTENCY_REQUEST_IN_PROGRESS";
    return { definite: definite || code === "SHARED_LINE_POOL_EXHAUSTED" || code === "BILLING_NOT_PROVISIONED" || code === "BILLING_ENTITLEMENTS_PENDING", ...(code ? { code } : {}), status: error.status };
  }
  return { definite: false };
}

export function createIMessagePilot(o: {
  config: PilotConfig;
  accounts: Accounts;
  store: TenantStore;
  jobs: JobQueue;
  chat: Pick<PlatformChat, "turn">;
  control?: Pick<Control, "settings">;
  request?: typeof globalThis.fetch;
  now?: () => number;
  log?: (event: string) => void;
  /** Called when a released seat's account data is deleted, so the conversation layer forgets that account too. */
  onForget?: (account: string) => void;
  /** The answer to HELP: what works here now. */
  help?: () => string;
  /** The welcome that onPaired sends, as the person reads it. */
  greeting?: string;
  /** Called after the start phrase activated a seat, with that message's binding (sends IMPEX's contact card). */
  onPaired?: (sender: { phone: string; line: string; linePhone: string; spaceId: string }, account: string) => void;
}) {
  const { config, accounts, store, jobs, chat } = o;
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const request = o.request ?? globalThis.fetch;
  const capacity = Math.min(Math.max(1, config.capacity ?? FREE_CAPACITY), config.seatCeiling ?? FREE_CAPACITY);
  const pendingMax = Math.max(3, Math.ceil(capacity * 0.4)); // unpaired seats: a flood of strangers' numbers cannot take every seat
  if (config.mode !== "operator" && config.mode !== "public") throw new Error("Invalid iMessage pilot mode.");
  if (!/^[\x21-\x7e]{16,512}$/.test(config.apiKey)) throw new Error("Invalid public Photon API key.");
  const verify = photonWebhook(config.projectId, [config.webhookSecret]); // throws on a malformed project or secret
  if ((config.testHandles ?? []).some((h) => !e164.safeParse(h).success)) throw new Error("Each iMessage test handle must be a phone number with its country code.");
  const testHandles = new Set(config.testHandles ?? []);
  if (config.mode === "operator" && !testHandles.size) throw new Error("Operator mode needs at least one test handle.");

  const { db, key } = accounts.attach((db, key) => ({ db, key: subkey(key, "imessage-pilot") }));
  db.exec(SCHEMA);
  // Nestable: pairing creates the account and provisions its tenant (which has its own transactions) inside one.
  const tx = <T>(work: () => T): T => immediate(db, work);
  const handleOf = (phone: string) => accounts.blind(`imessage-handle:${config.projectId}:${phone}`);
  const phraseDigest = (handle: string, phrase: string) => accounts.blind(`imessage-phrase:${handle}:${phrase}`);
  const sealedPhone = (handle: string, phone: string) => seal(key, phone, `imessage-phone:${handle}`);
  const openPhone = (handle: string, value: string) => unseal<string>(key, value, `imessage-phone:${handle}`);

  const read = (row: Record<string, unknown> | undefined): (Line & { phone: string }) | undefined => {
    if (!row) return undefined;
    const pick = (k: string) => row[k] === null || row[k] === undefined ? undefined : String(row[k]);
    const handle = String(row.handle);
    return {
      handle, phone: openPhone(handle, String(row.phone)), state: String(row.state) as State, idem: String(row.idem),
      ...(pick("assignment") ? { assignment: pick("assignment")! } : {}), ...(pick("line") ? { line: pick("line")! } : {}),
      ...(pick("phrase") ? { phrase: pick("phrase")! } : {}), ...(row.expires !== null ? { expires: Number(row.expires) } : {}),
      ...(pick("account") ? { account: pick("account")! } : {}), ...(pick("conversation") ? { conversation: pick("conversation")! } : {}),
      ...(pick("space") ? { space: pick("space")! } : {}), ...(pick("sender") ? { sender: pick("sender")! } : {}), ...(pick("agent") ? { agent: pick("agent")! } : {}),
      attempts: Number(row.attempts), created: Number(row.created), updated: Number(row.updated),
    };
  };
  const line = (handle: string) => read(db.prepare("SELECT * FROM imessage_lines WHERE handle = ?").get(handle));
  const drop = (handle: string) => { db.prepare("DELETE FROM imessage_lines WHERE handle = ?").run(handle); };

  // ---- Photon: one client, one project, only the calls this pilot makes. ----
  const stop = new AbortController();
  const allowed = new RegExp(`^/v1/projects/${config.projectId}/(?:platforms/imessage/assignments(?:/pho_[A-Za-z0-9_-]+)?|messages)$`);
  const photon = new Photon({
    baseUrl: "https://api.photon.codes",
    headers: { Authorization: `Bearer ${config.apiKey}`, "Photon-Version": "2026-07-01" },
    retry: false,
    timeoutMs: 15_000,
    fetch: (resource, init) => {
      const outgoing = new Request(resource, init);
      const url = new URL(outgoing.url);
      if (url.origin !== "https://api.photon.codes" || !allowed.test(url.pathname) || stop.signal.aborted) {
        throw new Error("The public iMessage pilot can only reach its own Photon project.");
      }
      return request(outgoing, { redirect: "error", signal: AbortSignal.any([outgoing.signal, stop.signal]) });
    },
  });
  const assignments = photon.projects.platforms.imessage.assignments;

  /** Create (or replay, with the row's key) the row's assignment; the row becomes pending with a fresh phrase. */
  async function create(row: Line & { phone: string }, phrase?: string): Promise<"pending" | "ambiguous" | "in-progress" | "exists" | "full" | "unavailable"> {
    let made;
    try {
      made = assignment.parse(await assignments.create({
        path: { projectId: config.projectId }, headers: { idempotencyKey: row.idem }, body: { handle: row.phone },
      }));
    } catch (error) {
      const { definite, code } = classify(error);
      if (code === "IDEMPOTENCY_REQUEST_IN_PROGRESS") return "in-progress";
      if (!definite) {
        db.prepare("UPDATE imessage_lines SET attempts = attempts + 1, next_at = ?, updated = ? WHERE handle = ? AND state = 'creating' AND idem = ?")
          .run(now() + CREATE_RETRY_MS, now(), row.handle, row.idem);
        log("photon_public_assignment_unconfirmed");
        return "ambiguous";
      }
      db.prepare("DELETE FROM imessage_lines WHERE handle = ? AND state = 'creating' AND idem = ?").run(row.handle, row.idem);
      if (code === "ASSIGNMENT_EXISTS") { log("photon_public_assignment_exists"); return "exists"; }
      if (code === "SHARED_LINE_CAP_EXCEEDED" || code === "SHARED_LINE_POOL_EXHAUSTED") { log("photon_public_capacity_reached"); return "full"; }
      log(code?.startsWith("BILLING_") ? "photon_public_billing_unavailable" : "photon_public_assignment_refused");
      return "unavailable";
    }
    if (made.projectId !== config.projectId || made.handle !== row.phone || made.releasedAt || made.assignedPhoneNumber === row.phone) {
      // Not the assignment this request asked for: never adopt or release it.
      db.prepare("DELETE FROM imessage_lines WHERE handle = ? AND state = 'creating' AND idem = ?").run(row.handle, row.idem);
      log("photon_public_assignment_mismatch");
      return "unavailable";
    }
    const changed = db.prepare(`UPDATE imessage_lines SET state = 'pending', assignment = ?, line = ?, phrase = ?, expires = ?, next_at = 0, updated = ?
      WHERE handle = ? AND state = 'creating' AND idem = ?`)
      .run(made.id, made.assignedPhoneNumber, phrase ? phraseDigest(row.handle, phrase) : null, now() + PHRASE_TTL, now(), row.handle, row.idem).changes;
    return changed === 1 ? "pending" : "in-progress";
  }

  // ---- Start IMPEX (the landing page) ----

  async function start(phoneInput: string, source: string): Promise<{ line: string; phrase: string; url: string; expiresAt: number }> {
    const parsed = e164.safeParse(phoneInput);
    if (!parsed.success) throw new StartError(400, "Enter the iPhone number you text from, in international format (+1…).");
    const phone = parsed.data;
    if (config.mode === "operator" && !testHandles.has(phone)) throw new StartError(403, "The IMPEX iMessage pilot is not open yet.");
    const at = now();
    const handle = handleOf(phone);
    if (!accounts.take([
      { key: `imessage-start:source:${accounts.blind(source)}`, max: 5, window: 600_000, sliding: true },
      { key: `imessage-start:handle:${handle}`, max: 3, window: 600_000, sliding: true },
      { key: "imessage-start:global", max: 60, window: 600_000, sliding: true },
    ], at)) throw new StartError(429, "Too many attempts. Try again in 10 minutes.");

    const phrase = `${START_WORDS} ${randomBytes(18).toString("base64url")}`;
    const decision = tx((): { row: Line & { phone: string }; next: "create" | "issued" } | StartError => {
      const row = line(handle);
      if (row?.state === "active" || row?.state === "pending") {
        // The first unexpired phrase stands: anyone who knows a number could otherwise keep replacing its owner's draft.
        // The refusal is the same for a paired and an unpaired number, and carries no line, phrase or account.
        if (row.phrase && (row.expires ?? 0) > at) return new StartError(409, ALREADY_ISSUED);
        // Otherwise a fresh phrase for the same seat. On an active line it only acknowledges; it binds nothing new.
        db.prepare("UPDATE imessage_lines SET phrase = ?, expires = ?, updated = ? WHERE handle = ?").run(phraseDigest(handle, phrase), at + PHRASE_TTL, at, handle);
        return { row: line(handle)!, next: "issued" };
      }
      if (row?.state === "creating") {
        if (row.updated > at - CREATE_RETRY_MS) return new StartError(409, "IMPEX is setting up your line. Try again in a few seconds.");
        db.prepare("UPDATE imessage_lines SET updated = ? WHERE handle = ?").run(at, handle);
        return { row: line(handle)!, next: "create" };
      }
      if (row) return new StartError(409, "IMPEX is finishing an earlier request for this number. Try again in a minute.");
      const counts = db.prepare("SELECT COUNT(*) n, SUM(state IN ('creating','pending')) unpaired FROM imessage_lines").get()!;
      if (Number(counts.n) >= capacity) return new StartError(503, "The IMPEX iMessage pilot is full right now. Try again later.");
      if (Number(counts.unpaired ?? 0) >= pendingMax) return new StartError(503, "Many people are starting IMPEX right now. Try again in a few minutes.");
      db.prepare("INSERT INTO imessage_lines (handle, phone, state, idem, created, updated) VALUES (?, ?, 'creating', ?, ?, ?)")
        .run(handle, sealedPhone(handle, phone), randomUUID(), at, at);
      return { row: line(handle)!, next: "create" };
    });
    if (decision instanceof StartError) throw decision;
    let row = decision.row;
    if (decision.next === "create") {
      const result = await create(row, phrase);
      if (result === "full") throw new StartError(503, "The IMPEX iMessage pilot is full right now. Try again later.");
      if (result === "exists") throw new StartError(409, "This number already has an IMPEX iMessage line set up outside this page. Contact IMPEX support.");
      if (result === "unavailable") throw new StartError(503, "IMPEX iMessage is unavailable right now. Try again later.");
      if (result !== "pending") throw new StartError(503, "IMPEX is still setting up your line. Try again in a few seconds.");
      row = line(handle)!;
    }
    if (!row.line) throw new StartError(503, "IMPEX is still setting up your line. Try again in a few seconds.");
    return { line: row.line, phrase, url: `sms:${row.line}&body=${encodeURIComponent(phrase)}`, expiresAt: at + PHRASE_TTL };
  }

  // ---- Inbound (the signed Photon webhook) ----

  const receiptScope = (eventId: string, messageId: string) => ({
    event: accounts.blind(`imessage-event:${config.projectId}:${eventId}`),
    message: accounts.blind(`imessage-message:${config.projectId}:${messageId}`),
  });
  const seen = (r: { event: string; message: string }) =>
    Boolean(db.prepare("SELECT 1 FROM imessage_receipts WHERE event = ? OR message = ?").get(r.event, r.message));
  const record = (r: { event: string; message: string }) =>
    db.prepare("INSERT OR IGNORE INTO imessage_receipts VALUES (?, ?, ?)").run(r.event, r.message, now()).changes === 1;
  const outText = (id: string, handle: string, text: string, stopAfter = false) =>
    db.prepare("INSERT OR IGNORE INTO imessage_outbox (id, handle, body, stop, next_at, created) VALUES (?, ?, ?, ?, 0, ?)")
      .run(id, handle, seal(key, text, `imessage-out:${handle}:${id}`), stopAfter ? 1 : 0, now());

  /** HTTP status for Photon: 400 unsigned or malformed, 204 handled or ignored. Throws only on storage failure (503). */
  function ingest(bytes: Buffer, headers: IncomingHttpHeaders): number {
    const event = verify(bytes, headers);
    if (event.status === "invalid") return 400;
    if (event.status !== "message") return 204;
    const { binding: b, content } = event;
    const handle = handleOf(b.senderPhone);
    const row = line(handle);
    // Only the submitted phone, texting its own assigned line, in this project: everything else is not ours.
    if (!row || !row.line || row.line !== b.linePhone || row.phone !== b.senderPhone) return 204;
    const receipt = receiptScope(event.eventId, event.messageId);
    if (seen(receipt)) return 204;
    const space = providerId.safeParse(b.spaceId), sender = providerId.safeParse(b.senderId), agent = providerId.safeParse(b.lineId);
    if (!space.success || !sender.success || !agent.success) return 204;
    const text = content.type === "text" ? content.text.trim() : "";
    const at = now();

    if (row.state === "pending") {
      if (!text || !row.phrase || (row.expires ?? 0) <= at) return 204;
      const a = Buffer.from(phraseDigest(handle, text), "hex"), e = Buffer.from(row.phrase, "hex");
      if (a.length !== e.length || !timingSafeEqual(a, e)) return 204;
      // One transaction for everything pairing writes: the account, its tenant, the receipt, the binding and the welcome.
      // An exception or a crash anywhere in it leaves none of them (no orphan account), and the phrase stays usable.
      let outcome: "paired" | "race";
      let paired: string | undefined;
      try {
        outcome = tx(() => {
          const current = line(handle);
          // Re-read under the write lock: another delivery may have paired this line or a new phrase replaced this one.
          if (current?.state !== "pending" || current.phrase !== row.phrase || current.assignment !== row.assignment) { record(receipt); return "race"; }
          if (!record(receipt)) return "race";
          const account = accounts.createChannelAccount();
          store.provision(account, at);
          const conversation = store.tenant(account).conversations({ limit: 1 })[0]?.id;
          if (!conversation) throw new Error("Pairing provisioned no conversation.");
          const changed = db.prepare(`UPDATE imessage_lines SET state = 'active', account = ?, conversation = ?, space = ?, sender = ?, agent = ?,
            phrase = NULL, expires = NULL, updated = ? WHERE handle = ? AND state = 'pending' AND phrase = ? AND assignment = ?`)
            .run(account, conversation, space.data, sender.data, agent.data, at, handle, row.phrase!, row.assignment!).changes;
          if (changed !== 1) throw new Error("Pairing lost its line.");
          const hello = copy.welcome(Boolean(o.greeting));
          outText(idemKey(`welcome:${receipt.message}`), handle, hello);
          // What the phone shows, without the one-time code: "what is this?" is a likely first message (E-1455).
          store.tenant(account).addExchange(conversation, START_WORDS, [hello, o.greeting].filter(Boolean).join("\n\n"), at);
          paired = account;
          return "paired";
        });
      } catch (error) {
        // A full store is definite: answer 204 and let the person send the phrase again later. Anything else is a 503
        // (the server's catch), so Photon redelivers into a database where nothing of this attempt was kept.
        if (!(error instanceof QuotaError)) throw error;
        log("photon_public_storage_unavailable");
        return 204;
      }
      log(outcome === "paired" ? "photon_public_paired" : "photon_public_pair_race");
      if (outcome === "paired" && paired) o.onPaired?.({ phone: b.senderPhone, line: b.lineId, linePhone: b.linePhone, spaceId: b.spaceId }, paired);
      return 204;
    }

    if (row.state !== "active" || !row.account || !row.conversation) return 204;
    // The bound conversation and participants only: a new space or participant is not this pairing.
    if (row.space !== space.data || row.sender !== sender.data || row.agent !== agent.data) return 204;
    const reply = (message: string, stopAfter = false) => tx(() => {
      if (!record(receipt)) return;
      outText(idemKey(`reply:${receipt.message}`), handle, message, stopAfter);
      if (stopAfter) db.prepare("UPDATE imessage_lines SET state = 'stopping', updated = ? WHERE handle = ? AND state = 'active'").run(at, handle);
    });
    if (content.type !== "text") { reply(copy.textOnly); return 204; }
    const command = text.toUpperCase();
    // Only the word in capitals deletes: "stop" and the iPhone's own "Stop" mean what IMPEX is doing, as IMPEX itself says ("Send stop to cancel", E-1320).
    if (text === "STOP") { reply(copy.stop, true); return 204; }
    if (command === "STOP") { reply(copy.stopHint); return 204; }
    if (command === "HELP") {
      const list = o.help?.() ?? lineHelp({ calls: false, voice: false });
      tx(() => { if (!seen(receipt)) store.tenant(row.account!).addExchange(row.conversation!, text, list, at); reply(list); });
      return 204;
    }
    if (row.phrase && row.expires && row.expires > at) {
      const a = Buffer.from(phraseDigest(handle, text), "hex"), e = Buffer.from(row.phrase, "hex");
      if (a.length === e.length && timingSafeEqual(a, e)) {
        db.prepare("UPDATE imessage_lines SET phrase = NULL, expires = NULL WHERE handle = ?").run(handle);
        reply("You're already connected to IMPEX here. Text me what you need.");
        return 204;
      }
    }
    if (text.length > MAX_TEXT) { reply(copy.tooLong); return 204; }
    if (!accounts.take([
      { key: `imessage-in:${row.account}`, max: 20, window: 60_000, sliding: true },
      { key: "imessage-in:global", max: 300, window: 60_000, sliding: true },
    ], at)) { tx(() => { record(receipt); }); log("photon_public_inbound_limited"); return 204; }
    // Idempotent by message: a redelivery that slipped past the receipt check finds the same job and outbox row.
    let job: string;
    try {
      job = jobs.enqueue(row.account, KIND, { conversation: row.conversation, text }, { key: `imessage:${receipt.message}`, maxAttempts: 2 });
    } catch { reply(copy.busy); return 204; }
    tx(() => {
      db.prepare("INSERT OR IGNORE INTO imessage_outbox (id, handle, job, next_at, created) VALUES (?, ?, ?, 0, ?)").run(job, handle, job, at);
      record(receipt);
    });
    return 204;
  }

  // ---- Workers ----

  /** One model turn per call, through the public runtime (gate, quotas, tenant store). */
  let turning = false;
  async function turn(): Promise<boolean> {
    if (turning || stop.signal.aborted) return false;
    const settings = o.control?.settings();
    if (settings?.maintenance || settings?.backgroundOff) return false;
    const job = jobs.claim<{ conversation: string; text: string }>([KIND]);
    if (!job) return false;
    turning = true;
    const abort = new AbortController();
    const beat = setInterval(() => { if (!jobs.heartbeat(job) || jobs.isCancelled(job)) abort.abort(); }, Math.max(1000, jobs.limits.leaseMs / 3));
    try {
      const r = await chat.turn(job.account, job.payload.conversation, job.payload.text, { signal: AbortSignal.any([abort.signal, stop.signal]) });
      if (r.limited === "cancelled") return true;
      if (r.limited === "busy") jobs.fail(job, "busy", 3_000);
      // A limit is an answer too ("today's free allowance is used"): send it now rather than retry silently.
      else jobs.complete(job, { reply: r.reply.slice(0, MAX_TEXT) });
    } catch (e) {
      jobs.fail(job, e instanceof Error ? e.name : "error");
    } finally { clearInterval(beat); turning = false; }
    return true;
  }

  /** Re-asks Photon for assignments whose creation result was lost (same idempotency key), and gives up before it expires. */
  async function recoverCreating() {
    const at = now();
    for (const raw of db.prepare("SELECT * FROM imessage_lines WHERE state = 'creating' AND updated <= ? AND next_at <= ? LIMIT 5").all(at - CREATE_RETRY_MS, at)) {
      const row = read(raw)!;
      if (row.created <= at - CREATE_GIVE_UP_MS) {
        // Photon forgets the key soon: never guess. A seat may exist, so the row keeps counting against capacity until
        // the operator reconciles it (logged, no phone).
        db.prepare("UPDATE imessage_lines SET state = 'parked', updated = ? WHERE handle = ? AND state = 'creating'").run(at, row.handle);
        log("photon_public_assignment_parked");
        continue;
      }
      db.prepare("UPDATE imessage_lines SET updated = ? WHERE handle = ?").run(at, row.handle);
      await create(row);
    }
  }

  /** Unpaired seats whose phrase ran out, and stopped lines, are released; active lines and others' seats never are. */
  async function release() {
    const at = now();
    // Release tries count from here (create retries of the same row do not use up the release budget).
    db.prepare("UPDATE imessage_lines SET state = 'releasing', attempts = 0, next_at = 0, updated = ? WHERE state = 'pending' AND expires <= ?").run(at, at);
    // A line whose account is gone (deleted elsewhere) has nobody left to answer.
    db.prepare("UPDATE imessage_lines SET state = 'releasing', attempts = 0, next_at = 0, updated = ? WHERE state = 'active' AND account NOT IN (SELECT id FROM accounts)").run(at);
    for (const raw of db.prepare("SELECT * FROM imessage_lines WHERE state = 'releasing' AND next_at <= ? LIMIT 5").all(at)) {
      const row = read(raw)!;
      if (row.account) { accounts.delete(row.account); o.onForget?.(row.account); } // the conversation's data goes first, then the seat
      if (!row.assignment) { drop(row.handle); continue; }
      // The seat is gone only on evidence: Photon's release answers with the assignment and releasedAt (a repeat release
      // answers the same, since released rows are kept), or ASSIGNMENT_NOT_FOUND for this id in this project, which with
      // released rows kept means no seat of that id exists here. A 401/403, another 404, a 5xx, a timeout or an answer
      // that does not match keeps the reservation: retried with backoff, then parked for the operator.
      let gone: "released" | "not-found" | undefined;
      try {
        const out = assignment.parse(await assignments.release({ path: { projectId: config.projectId, assignmentId: row.assignment } }));
        if (out.id === row.assignment && out.projectId === config.projectId && out.releasedAt) gone = "released";
      } catch (error) {
        const { status, code } = classify(error);
        if (status === 404 && code === "ASSIGNMENT_NOT_FOUND") gone = "not-found";
      }
      if (gone) { drop(row.handle); log(gone === "released" ? "photon_public_released" : "photon_public_release_not_found"); continue; }
      if (row.attempts + 1 >= RELEASE_PARK_AFTER) {
        db.prepare("UPDATE imessage_lines SET state = 'parked', attempts = attempts + 1, updated = ? WHERE handle = ? AND state = 'releasing'").run(at, row.handle);
        log("photon_public_release_parked");
        continue;
      }
      db.prepare("UPDATE imessage_lines SET attempts = attempts + 1, next_at = ? WHERE handle = ?").run(at + Math.min(3_600_000, 30_000 * 2 ** Math.min(row.attempts, 7)), row.handle);
      log("photon_public_release_unconfirmed");
    }
  }

  /** The outbox in order per conversation: each message once, with a key that makes a retry the same message. */
  async function deliver() {
    const at = now();
    const blocked = new Set<string>();
    for (const r of db.prepare("SELECT * FROM imessage_outbox ORDER BY rowid LIMIT 50").all()) {
      const id = String(r.id), handle = String(r.handle);
      if (blocked.has(handle)) continue;
      blocked.add(handle); // later messages of this conversation wait for this one
      if (Number(r.next_at) > at) continue;
      const row = line(handle);
      if (!row?.space || !row.agent || (row.state !== "active" && row.state !== "stopping")) { db.prepare("DELETE FROM imessage_outbox WHERE id = ?").run(id); continue; }
      let text: string;
      if (r.job !== null) {
        const status = row.account ? jobs.status(row.account, String(r.job)) : undefined;
        if (status === "queued" || status === "running") continue;
        if (status === "done") text = jobs.result<{ reply: string }>(row.account!, String(r.job))?.reply || copy.failed;
        else if (status === "dead") text = copy.failed;
        else { db.prepare("DELETE FROM imessage_outbox WHERE id = ?").run(id); blocked.delete(handle); continue; }
      } else text = unseal<string>(key, String(r.body), `imessage-out:${handle}:${id}`);
      let sent = false;
      try {
        const res = await photon.projects.sendMessage({
          path: { id: config.projectId }, headers: { idempotencyKey: idemKey(`send:${id}`) },
          body: { spaceId: row.space, senderId: row.agent, content: { type: "text", text, format: "plain" } },
        });
        if (res.status === "failed") throw new Error("failed");
        sent = true;
      } catch (error) {
        const { definite } = error instanceof ApiError ? classify(error) : { definite: error instanceof Error && error.message === "failed" };
        if (!definite && Number(r.created) > at - SEND_GIVE_UP_MS && Number(r.attempts) < 6) {
          db.prepare("UPDATE imessage_outbox SET attempts = attempts + 1, next_at = ? WHERE id = ?").run(at + 5_000 * 2 ** Number(r.attempts), id);
          log("photon_public_send_unconfirmed");
          continue;
        }
        log("photon_public_send_failed");
      }
      tx(() => {
        db.prepare("DELETE FROM imessage_outbox WHERE id = ?").run(id);
        if (Number(r.stop) === 1) db.prepare("UPDATE imessage_lines SET state = 'releasing', attempts = 0, next_at = 0, updated = ? WHERE handle = ? AND state = 'stopping'").run(at, handle);
      });
      blocked.delete(handle);
      if (sent) log("photon_public_sent");
    }
  }

  function prune() {
    db.prepare("DELETE FROM imessage_receipts WHERE at < ?").run(now() - RECEIPT_RETENTION);
  }

  let housekeeping = false;
  async function tick() {
    if (housekeeping || stop.signal.aborted) return;
    housekeeping = true;
    try {
      prune();
      await recoverCreating();
      await release();
      await deliver();
    } catch { log("photon_public_worker_retry"); }
    finally { housekeeping = false; }
  }
  async function kick() {
    await tick();
    while (await turn().catch(() => false)) await tick();
    await tick();
  }

  return {
    mode: config.mode,
    start,
    ingest,
    tick,
    turn,
    kick,
    /** Counts only, for the operator: no phones, handles or content. */
    counts() {
      const out: Record<State | "outbox", number> = { creating: 0, pending: 0, active: 0, stopping: 0, releasing: 0, parked: 0, outbox: 0 };
      for (const r of db.prepare("SELECT state, COUNT(*) n FROM imessage_lines GROUP BY state").all()) out[String(r.state) as State] = Number(r.n);
      out.outbox = Number(db.prepare("SELECT COUNT(*) n FROM imessage_outbox").get()!.n);
      return { ...out, capacity };
    },
    /**
     * Operator: after fixing what blocked a release (key, scope, Photon outage), parked releases try again from zero.
     * A parked create (no assignment id) is not retried: its idempotency key may have expired, so a replay could make a
     * second seat; the operator reconciles it in Photon first. Returns how many were re-queued.
     */
    retryParkedReleases(): number {
      return Number(db.prepare("UPDATE imessage_lines SET state = 'releasing', attempts = 0, next_at = 0, updated = ? WHERE state = 'parked' AND assignment IS NOT NULL")
        .run(now()).changes);
    },
    /**
     * Which handler takes a webhook event. The pilot keeps pairing (no active line yet) and its exact STOP and HELP
     * (the welcome promises STOP disconnects and deletes the data); read receipts and an active line's other messages
     * go to the conversation layer (imessage-os.ts). An invalid event stays here (400).
     */
    owns(bytes: Buffer, headers: IncomingHttpHeaders): boolean {
      const event = verify(bytes, headers);
      if (event.status !== "message") return true;
      if (event.content.type === "message.read") return false;
      const row = line(handleOf(event.binding.senderPhone));
      if (!row || row.state !== "active") return true;
      // Photon may deliver an event twice. The start phrase (or HELP) handled here comes back when the line is already
      // active: it stays here, where its receipt is, instead of being answered as a request (E-1166).
      if (seen(receiptScope(event.eventId, event.messageId))) return true;
      const text = event.content.type === "text" ? event.content.text.trim() : "";
      return text === "STOP" || text.toUpperCase() === "HELP";
    },
    /** The conversation layer's lookup: the account only for an active line, its own phone, line phone, space and line. */
    accountFor(s: { phone: string; line: string; linePhone: string; spaceId: string }): string | undefined {
      const row = line(handleOf(s.phone));
      if (!row || row.state !== "active" || !row.account || !row.conversation) return undefined;
      if (row.phone !== s.phone || row.line !== s.linePhone || row.space !== s.spaceId || row.agent !== s.line) return undefined;
      return row.account;
    },
    /** Whether this active account's chat is with that phone number (ADR-0519). */
    ownsPhone(account: string, phone: string): boolean {
      const row = line(handleOf(phone));
      return row !== undefined && row.state === "active" && row.account === account && row.phone === phone;
    },
    /** The time zone the phone number of an active account suggests; the number itself stays in here (E-1883). */
    likelyZone(account: string): string | undefined {
      const row = read(db.prepare("SELECT * FROM imessage_lines WHERE account = ? AND state = 'active'").get(account));
      return row && zoneOfPhone(row.phone);
    },
    /** The bound conversation of an active account. */
    conversation(account: string): string | undefined {
      const r = db.prepare("SELECT conversation FROM imessage_lines WHERE account = ? AND state = 'active'").get(account);
      return r?.conversation ? String(r.conversation) : undefined;
    },
    close() { stop.abort(); },
  };
}

export type IMessagePilot = ReturnType<typeof createIMessagePilot>;
