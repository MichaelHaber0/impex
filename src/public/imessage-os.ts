// The public iMessage line (ADR-0112 pilot, rebuilt in git: E-213; ADR-0145). People with an IMPEX account text a
// Photon shared line; each phone number maps to its own account, and every turn runs through the public platform's
// PlatformChat (own tenant store, the $0 model gate, no owner data, no owner tools). This module never reaches the
// owner agent: it has its own Photon project, secret, ledger and inbox.
//
// Seats, sign-up and phone sealing stay with the caller (accountFor); this module only carries the conversation.
// What a texter gets: their messages marked read, typing while IMPEX really works, several short texts read as one,
// plain "stop", plain-text answers, a native reply when an answer comes after newer messages, and tracked sends that
// are never repeated. Files and voice notes get a plain note: the public assistant reads text only. Unknown numbers get nothing.
import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Photon } from "@photon-ai/api";
import { createAggregator } from "../photon/aggregate.ts";
import { assertPhotonSendBody, photonRequestAllowed } from "../photon/capabilities.ts";
import { createPhotonDelivery } from "../photon/delivery.ts";
import { createPhotonOutbox, type OutboundContent, type SubmitResult } from "../photon/outbox.ts";
import { ackPhotonWork, claimPhotonWork, photonReceipts, takeInterruptedPhotonWork } from "../photon/receipts.ts";
import { photonWebhook } from "../photon/webhook.ts";

export interface PublicIMessageOptions {
  projectId: string;
  /** The public project's webhook signing secrets (whsec_...); during rotation, old and new. */
  webhookSecrets: readonly string[];
  apiKey: string;
  /** SQLite file for this line's receipts, inbox, outbox and routes. Never the owner's file. */
  dbFile: string;
  /** The IMPEX account this sender may use, or undefined to ignore the message silently (unknown numbers get nothing).
   *  Seats, sign-up, the one-time start phrase and phone sealing stay with the caller (the pilot's accounts). */
  accountFor: (sender: { phone: string; line: string; linePhone: string; spaceId: string; text?: string }) => string | undefined;
  /** One turn of the account's conversation (PlatformChat.turn), cancelled by `signal`. */
  turn: (account: string, text: string, signal: AbortSignal) => Promise<{ reply: string }>;
  request?: typeof fetch;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const TEXT_ONLY = "I can only read text here for now. Send me the question in words.";

export function createPublicIMessage(o: PublicIMessageOptions) {
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const request = o.request ?? globalThis.fetch;
  const verify = photonWebhook(o.projectId, o.webhookSecrets);
  const record = photonReceipts(o.dbFile);
  const outbox = createPhotonOutbox(o.dbFile, now);
  const stop = new AbortController();

  // chat -> where to answer and who it is. Written only from a verified webhook event.
  const db = new DatabaseSync(o.dbFile);
  db.exec(`PRAGMA busy_timeout = 1000;
    CREATE TABLE IF NOT EXISTS public_imessage_routes (chat TEXT PRIMARY KEY, space TEXT NOT NULL, line TEXT NOT NULL, account TEXT NOT NULL)`);
  // No phone number is stored here: the chat key is a hash, the account id comes from the caller.
  const routeOf = (chat: string) => db.prepare("SELECT space, line, account FROM public_imessage_routes WHERE chat = ?").get(chat) as
    { space: string; line: string; account: string } | undefined;

  const client = new Photon({
    baseUrl: "https://api.photon.codes",
    headers: { Authorization: `Bearer ${o.apiKey}`, "Photon-Version": "2026-07-01" },
    retry: false,
    timeoutMs: 20_000,
    fetch: async (resource, init) => {
      const req = new Request(resource, init);
      if (!photonRequestAllowed(req.method, req.url)) throw Object.assign(new Error("This Photon request is not allowed."), { refused: true });
      return request(req, { redirect: "error", signal: AbortSignal.any([req.signal, stop.signal]) });
    },
  });
  const api = client.projects;

  async function submit(chat: string, content: OutboundContent, idempotencyKey: string): Promise<SubmitResult> {
    const route = routeOf(chat);
    if (!route) throw Object.assign(new Error("Unknown conversation."), { refused: true });
    const { replyTo, ...sent } = content;
    const body = { spaceId: route.space, senderId: route.line, content: sent, ...(replyTo ? { parentMessageId: replyTo } : {}) };
    try { assertPhotonSendBody(body); } catch (e) { throw Object.assign(e as Error, { refused: true }); }
    const response = await api.sendMessage({ path: { id: o.projectId }, headers: { idempotencyKey }, body });
    const failure = (response as { failure?: { code?: unknown } }).failure;
    return { status: String(response.status), ...(typeof response.id === "string" ? { id: response.id } : {}),
      ...(typeof failure?.code === "string" ? { failureCode: failure.code } : {}) };
  }
  const delivery = createPhotonDelivery({
    outbox, submit,
    uploadText: () => Promise.reject(new Error("Files are not sent on the public line.")), // long replies go as text
    async lookup(_chat, messageId) {
      const message = await api.getMessage({ path: { id: o.projectId, messageId } });
      return { status: String(message?.status ?? "unknown") };
    },
    warn: (event) => log(event),
  });

  // Per chat: the running turn (for stop), the newest message (for native replies), claimed rows held by the aggregator.
  const running = new Map<string, AbortController>();
  const newest = new Map<string, string>();
  const held = new Map<string, number[]>();

  async function typing(chat: string) {
    const route = routeOf(chat);
    if (!route) return;
    try { await api.setSpaceTyping({ path: { id: o.projectId, spaceId: route.space }, body: { senderId: route.line, typing: true } }); } catch { /* optional */ }
  }

  async function answer(chat: string, account: string, text: string, asked?: string) {
    const control = new AbortController();
    running.set(chat, control);
    void typing(chat);
    const keepTyping = setInterval(() => void typing(chat), 4500);
    keepTyping.unref?.();
    try {
      const { reply } = await o.turn(account, text, AbortSignal.any([control.signal, stop.signal]));
      if (control.signal.aborted) return;
      const replyTo = asked && asked !== newest.get(chat) ? asked : undefined;
      await delivery.sendText(chat, reply, replyTo ? { replyTo } : {});
    } catch { log("public_imessage_turn_failed"); }
    finally { clearInterval(keepTyping); if (running.get(chat) === control) running.delete(chat); }
  }

  const aggregator = createAggregator({
    deliver(chat, text, _attachments, meta) {
      try {
        const ids = held.get(chat) ?? [];
        held.delete(chat);
        const account = routeOf(chat)?.account;
        if (text === "/stop") {
          outbox.cancelQueued(chat);
          const active = running.get(chat);
          if (active) active.abort();
          void delivery.sendText(chat, active ? "Stopped." : "Nothing is running.").catch(() => {});
        } else if (account && text.trim()) {
          if (running.has(chat)) void delivery.sendText(chat, "I'm still on your last message. Send stop to cancel it.").catch(() => {});
          else void answer(chat, account, text, meta?.messageIds.at(-1));
        }
        ackPhotonWork(o.dbFile, ids);
      } catch { log("public_imessage_handover_failed"); }
    },
  });

  const checked = new Set<string>();
  let draining = false;
  let ticks = 0;
  let retrying = false;

  async function drain(): Promise<void> {
    if (draining || stop.signal.aborted) return;
    draining = true;
    try {
      // One row per accepted conversation (25 seats on the free plan); the receipts module owns the inbox table.
      const chats = (db.prepare("SELECT chat FROM public_imessage_routes").all() as { chat: string }[]).map((r) => r.chat);
      for (const chat of chats) {
        if (!checked.has(chat)) {
          checked.add(chat);
          if (takeInterruptedPhotonWork(o.dbFile, chat).length) {
            void delivery.sendText(chat, "I restarted while reading your last message and did not act on it. Send it again if you still want it.").catch(() => {});
          }
        }
        for (let n = 0; n < 20; n++) {
          const claimed = claimPhotonWork(o.dbFile, chat, now());
          if (!claimed) break;
          const { id: rowId, work } = claimed;
          const route = routeOf(chat);
          if (work.content.type === "message.read") {
            if (work.parentMessageId) outbox.markRead(work.parentMessageId);
            ackPhotonWork(o.dbFile, [rowId]);
            continue;
          }
          void api.markMessageRead({ path: { id: o.projectId, messageId: work.messageId }, headers: { idempotencyKey: "read-" + work.messageId } })
            .catch((e: unknown) => log("public_imessage_mark_read_failed", { status: (e as { status?: unknown })?.status ?? "no_answer" }));
          newest.set(chat, work.messageId);
          if (!route) { ackPhotonWork(o.dbFile, [rowId]); continue; }
          if (work.content.type !== "text") {
            void delivery.sendText(chat, TEXT_ONLY, { replyTo: work.messageId }).catch(() => {});
            ackPhotonWork(o.dbFile, [rowId]);
            continue;
          }
          held.set(chat, [...(held.get(chat) ?? []), rowId]);
          aggregator.push(chat, work.content.text, undefined, running.has(chat) ? "busy" : "idle", { messageId: work.messageId });
        }
      }
    } catch { log("public_imessage_inbox_unavailable"); }
    finally { draining = false; }
    if (++ticks % 15 === 0 && !retrying) {
      retrying = true;
      void (async () => {
        try { await delivery.retryPending(60_000); await delivery.confirmRecent(); } catch { log("public_imessage_retry_unavailable"); }
        finally { retrying = false; }
      })();
    }
  }

  const timer = setInterval(() => void drain(), 2000);
  timer.unref?.();

  return {
    /** The signed webhook (POST /photon/public-webhook). 400 unsigned/invalid, 204 otherwise. */
    ingest(bytes: Buffer, headers: IncomingHttpHeaders): number {
      const event = verify(bytes, headers);
      if (event.status === "invalid") return 400;
      if (event.status !== "message") return 204;
      const { spaceId, senderPhone, lineId, linePhone } = event.binding;
      const text = event.content.type === "text" ? event.content.text : undefined;
      const account = event.content.type === "message.read" ? routeOf(digest([o.projectId, spaceId, senderPhone]))?.account
        : o.accountFor({ phone: senderPhone, line: lineId, linePhone, spaceId, ...(text !== undefined ? { text } : {}) });
      if (!account) return 204; // not ours to answer: ignored, nothing sent
      const chat = digest([o.projectId, spaceId, senderPhone]);
      db.prepare(`INSERT INTO public_imessage_routes (chat, space, line, account) VALUES (?, ?, ?, ?)
        ON CONFLICT(chat) DO UPDATE SET space = excluded.space, line = excluded.line, account = excluded.account`).run(chat, spaceId, lineId, account);
      record(chat, event.eventId, event.messageId, now(), {
        chat, messageId: event.messageId, content: event.content,
        ...(event.parentMessageId ? { parentMessageId: event.parentMessageId } : {}),
      });
      void drain();
      return 204;
    },
    kick: drain,
    outbox,
    /** Hands over held messages and waits for running turns (tests, shutdown). */
    async idle() {
      aggregator.flushAll();
      for (let i = 0; i < 500 && running.size; i++) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 10));
    },
    /** Removes everything this layer keeps for an account (call when the pilot frees its seat). */
    forget(account: string) {
      const chats = (db.prepare("SELECT chat FROM public_imessage_routes WHERE account = ?").all(account) as { chat: string }[]).map((r) => r.chat);
      for (const chat of chats) {
        running.get(chat)?.abort();
        for (const table of ["photon_inbox", "photon_outbox"]) {
          try { db.prepare(`DELETE FROM ${table} WHERE chat = ?`).run(chat); } catch { /* table not created yet */ }
        }
        db.prepare("DELETE FROM public_imessage_routes WHERE chat = ?").run(chat);
        newest.delete(chat); held.delete(chat); checked.delete(chat);
      }
      return chats.length;
    },
    close() { clearInterval(timer); stop.abort(); db.close(); },
    /** For a status page: counts only, no content. */
    stats() { return { outbox: outbox.counts(), running: running.size }; },
  };
}
