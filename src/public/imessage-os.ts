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
import { createAggregator, replyContextLine } from "../photon/aggregate.ts";
import { assertPhotonSendBody, photonRequestAllowed } from "../photon/capabilities.ts";
import { inspectAttachment } from "../photon/attachments.ts";
import { createPhotonDelivery } from "../photon/delivery.ts";
import { createPhotonSignals } from "../photon/signals.ts";
import { createPhotonOutbox, type OutboundContent, type SubmitResult } from "../photon/outbox.ts";
import { ackPhotonWork, claimPhotonWork, photonReceipts, takeInterruptedPhotonWork } from "../photon/receipts.ts";
import { photonWebhook } from "../photon/webhook.ts";
import type { EventInput } from "../sessionlog/events.ts";
import { contactCardFile, contactPosterFile, DEFAULT_INTRO, type ContactCardFile, type ContactCardOptions } from "./contact-card.ts";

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
  /** One turn of the account's conversation (PlatformChat.turn), cancelled by `signal`. Files it returns are sent
   *  after the reply (at most 3, 5 MB in all). */
  turn: (account: string, text: string, signal: AbortSignal, input?: TurnInput) => Promise<{ reply: string; files?: TurnFile[] }>;
  /** True when `turn` reads attachments: photos, files and voice notes are then checked and passed to it. Otherwise
   *  they get a short note that this line reads text only. */
  acceptsAttachments?: boolean;
  /** Optional: sees each message of an accepted account before the public assistant (the device relay, ADR-0180).
   *  `handled` answers with `reply` (if any) instead of a turn. A plain stop reaches it as "stop" first, so a paired
   *  device can be cut off; when it does not handle it, the line's own stop runs. Absent: nothing changes. */
  intercept?: (account: string, text: string, signal: AbortSignal) => Promise<{ handled: boolean; reply?: string }>;
  /** Optional: IMPEX's contact card (a .vcf) is sent once into each new chat after the first answer, so the person can
   *  add IMPEX to Contacts from the chat. With `welcome` set (the default of `defaultContactCard()`) the whole welcome
   *  sequence (welcome text, poster, card, instructions) is sent first instead, before the first answer.
   *  Absent: nothing is sent. Build the options with `defaultContactCard()`. */
  contactCard?: ContactCardOptions;
  /**
   * Optional: notes each turn for the conversation review (ADR-0185): lengths, timings and outcomes only, never a
   * message, a reply, a phone number or a file. `account` is the IMPEX account id. Absent: nothing is recorded.
   */
  session?: (account: string, event: EventInput) => void;
  /**
   * Caps on inbound messages, checked before the account lookup (E-451): per sender (a phone number) a minute and an
   * hour, and for the whole line a minute. Over a cap a message is dropped (the webhook still answers 204, so Photon
   * does not resend it); a known chat gets one short note an hour. Defaults: 15, 150, 120.
   */
  inboundLimits?: { perSenderPerMinute?: number; perSenderPerHour?: number; linePerMinute?: number };
  request?: typeof fetch;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** A checked incoming attachment: voice notes are "audio", pictures "image", anything else that passed the checks "file". */
export interface TurnAttachment { kind: "audio" | "image" | "file"; mime: string; bytes: Buffer; name?: string }
export interface TurnFile { name: string; mime: string; bytes: Buffer }
/**
 * What a turn gets besides the person's own words. `quoted` holds IMPEX's earlier messages this one is an inline reply
 * to, as context lines: they are NOT the person's words and must never authorize an action, name a recipient or count
 * as "in the user's own words" (E-450). Pass them to PlatformChat.turn as `quoted`.
 */
export interface TurnInput { attachments: TurnAttachment[]; quoted?: string[] }
const AUDIO_MAX = 10 * 1024 * 1024, IMAGE_MAX = 4 * 1024 * 1024, IMAGES_PER_TURN = 2, FILES_OUT = 3, FILES_OUT_BYTES = 5 * 1024 * 1024;
const IMAGE_KINDS = new Set(["png", "jpeg", "gif", "webp", "heic"]);
const AUDIO_KINDS = new Set(["m4a", "mp3", "wav", "caf"]);
const mediaType = (type: string) => {
  const bare = type.split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/.test(bare) ? bare : "application/octet-stream";
};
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
    CREATE TABLE IF NOT EXISTS public_imessage_routes (chat TEXT PRIMARY KEY, space TEXT NOT NULL, line TEXT NOT NULL, account TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS public_imessage_cards (chat TEXT PRIMARY KEY, line_phone TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, step INTEGER NOT NULL DEFAULT 0)`);
  try { db.exec("ALTER TABLE public_imessage_cards ADD COLUMN step INTEGER NOT NULL DEFAULT 0"); } catch { /* the column exists */ }
  const upsertRoute = (chat: string, space: string, line: string, account: string, linePhone: string) => {
    db.prepare(`INSERT INTO public_imessage_routes (chat, space, line, account) VALUES (?, ?, ?, ?)
      ON CONFLICT(chat) DO UPDATE SET space = excluded.space, line = excluded.line, account = excluded.account`).run(chat, space, line, account);
    // The line's number is IMPEX's own, never the person's. A row exists only while a card is wanted; state 0 = not sent yet, 1 = sent or being sent.
    if (o.contactCard) db.prepare("INSERT OR IGNORE INTO public_imessage_cards (chat, line_phone) VALUES (?, ?)").run(chat, linePhone);
  };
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
  const signals = createPhotonSignals({ projectId: o.projectId, apiKey: o.apiKey, request, signal: stop.signal, onError: (event, data) => log("public_imessage_" + event.replace(/^photon_/, ""), data) });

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
  const heldFiles = new Map<string, TurnAttachment[]>();

  async function upload(bytes: Buffer, name: string, type: string): Promise<string> {
    const attachment = await api.uploadAttachment({
      path: { id: o.projectId }, headers: { idempotencyKey: "up-" + digest([name, type, createHash("sha256").update(bytes).digest("hex")]) },
      body: new File([new Uint8Array(bytes)], name, { type: mediaType(type) }),
    });
    return attachment.id;
  }

  /** Downloads and checks one incoming attachment; a refusal is the reason in words. */
  async function fetchAttachment(attachmentId: string, voice: boolean): Promise<TurnAttachment | string> {
    const info = await api.getAttachment({ path: { id: o.projectId, attachmentId } });
    if (info.sizeBytes > AUDIO_MAX) return "That file is over 10 MB, more than I take here.";
    const file = await api.downloadAttachment({ path: { id: o.projectId, attachmentId } });
    const bytes = Buffer.from(await file.arrayBuffer());
    const checked = inspectAttachment(bytes, info.filename ?? (voice ? "voice.m4a" : "attachment"), info.contentType);
    if (!checked.ok) return checked.reason ?? "I could not use that file.";
    const kind = voice || AUDIO_KINDS.has(checked.kind) ? "audio" : IMAGE_KINDS.has(checked.kind) ? "image" : "file";
    if (kind === "image" && bytes.length > IMAGE_MAX) return "That picture is over 4 MB. Send a smaller one.";
    return { kind, mime: checked.mediaType, bytes, name: checked.name };
  }

  async function typing(chat: string) {
    const route = routeOf(chat);
    if (!route) return;
    await signals.typing(route.space, route.line); // optional: a failure is only logged
  }

  async function sendFiles(chat: string, files: readonly TurnFile[], signal: AbortSignal) {
    let total = 0;
    for (const f of files.slice(0, FILES_OUT)) {
      total += f.bytes.length;
      if (total > FILES_OUT_BYTES || signal.aborted) break; // a stop while files go out ends the sending
      try {
        const name = f.name.replace(/[^\w.\- ]/g, "_").slice(0, 100) || "file";
        const id = await upload(f.bytes, name, f.mime);
        if (await delivery.sendAttachment(chat, "attachment", id, undefined, name) === "failed") log("public_imessage_file_failed");
      } catch { log("public_imessage_file_failed"); }
    }
  }

  /** Sends a new person's first messages from IMPEX, once per chat. With a `welcome` text the order is: the welcome, the poster,
   *  the contact card (.vcf), how to use them; otherwise one sentence, the card, then the poster if there is one. Files are uploaded
   *  before anything is sent, so an upload failure sends nothing. The claim is taken first and each bubble is recorded as sent,
   *  so no bubble goes out twice: a failed send is tried again after the next answer from the bubble that failed (three tries
   *  at most). */
  async function sendCard(chat: string, signal?: AbortSignal): Promise<boolean> {
    const card = o.contactCard;
    if (!card || signal?.aborted) return false;
    const claimed = db.prepare("UPDATE public_imessage_cards SET state = 1, tries = tries + 1 WHERE chat = ? AND state = 0 AND tries < 3 RETURNING line_phone, step").get(chat) as { line_phone: string; step: number } | undefined;
    if (!claimed) return false;
    try {
      const vcf = contactCardFile(claimed.line_phone, card);
      const poster = contactPosterFile(card);
      type Step = { text: string } | { file: ContactCardFile };
      const steps: Step[] = card.welcome
        ? [{ text: card.welcome }, ...(poster ? [{ file: poster }] : []), { file: vcf }, ...(card.howTo ? [{ text: card.howTo }] : [])]
        : [{ text: card.intro ?? DEFAULT_INTRO }, { file: vcf }, ...(poster ? [{ file: poster }] : [])];
      const todo = steps.slice(claimed.step);
      const ids = new Map<ContactCardFile, string>();
      for (const step of todo) if ("file" in step) ids.set(step.file, await upload(step.file.bytes, step.file.name, step.file.mime));
      for (const [i, step] of todo.entries()) {
        if (signal?.aborted) throw new Error("stopped");
        if ("text" in step) await delivery.sendText(chat, step.text);
        else await delivery.sendAttachment(chat, "attachment", ids.get(step.file)!, undefined, step.file.name);
        db.prepare("UPDATE public_imessage_cards SET step = ? WHERE chat = ?").run(claimed.step + i + 1, chat);
      }
      return true;
    } catch {
      db.prepare("UPDATE public_imessage_cards SET state = 0 WHERE chat = ?").run(chat);
      log("public_imessage_card_failed");
      return false;
    }
  }

  async function answer(chat: string, account: string, text: string, asked?: string, attachments: TurnAttachment[] = [], quoted: string[] = []) {
    const control = new AbortController();
    running.set(chat, control);
    void typing(chat);
    const welcomeFirst = o.contactCard?.welcome !== undefined;
    const keepTyping = setInterval(() => void typing(chat), 4500);
    keepTyping.unref?.();
    const note = (event: EventInput) => { try { o.session?.(account, event); } catch { /* a review must never stop a chat */ } };
    const began = (o.now ?? Date.now)();
    note({ t: "in", len: text.length, ...(attachments.length ? { files: attachments.length } : {}), outcome: "task" });
    let answered = false;
    try {
      const signal = AbortSignal.any([control.signal, stop.signal]);
      if (welcomeFirst) await sendCard(chat, control.signal); // a new person's first message from IMPEX is the welcome, before any answer
      if (o.intercept && text.trim()) {
        const x = await o.intercept(account, text, signal).catch(() => { log("public_imessage_intercept_failed"); return { handled: false, reply: undefined }; });
        if (x.handled) {
          if (x.reply && !control.signal.aborted) await delivery.sendText(chat, x.reply, asked && asked !== newest.get(chat) ? { replyTo: asked } : {});
          note({ t: "task", status: "done", len: x.reply?.length ?? 0, ms: Math.round((o.now ?? Date.now)() - began) });
          answered = true;
          if (!welcomeFirst) await sendCard(chat, control.signal);
          return;
        }
      }
      const result = attachments.length || quoted.length
        ? await o.turn(account, text, signal, { attachments, ...(quoted.length ? { quoted } : {}) }) : await o.turn(account, text, signal);
      if (control.signal.aborted) { answered = true; note({ t: "stopped" }); return; }
      const replyTo = asked && asked !== newest.get(chat) ? asked : undefined;
      const turnMs = Math.round((o.now ?? Date.now)() - began);
      try {
        await delivery.sendText(chat, result.reply, replyTo ? { replyTo } : {});
      } catch (e) { answered = true; note({ t: "send_failed", detail: e instanceof Error ? e.name : "Error" }); throw e; }
      note({ t: "task", status: "done", len: result.reply.length, ms: turnMs });
      if (!result.reply.trim()) note({ t: "reply_empty" });
      answered = true;
      await sendFiles(chat, result.files ?? [], signal);
      if (!welcomeFirst) await sendCard(chat, signal);
    } catch (e) {
      log("public_imessage_turn_failed");
      if (!answered) note(control.signal.aborted ? { t: "stopped" } : { t: "error", ms: Math.round((o.now ?? Date.now)() - began), detail: e instanceof Error ? e.name : "Error" });
    }
    finally { clearInterval(keepTyping); if (running.get(chat) === control) running.delete(chat); }
  }

  const replyContexts = new Map<string, string[]>();
  const aggregator = createAggregator({
    deliver(chat, text, _attachments, meta) {
      try {
        const ids = held.get(chat) ?? [];
        held.delete(chat);
        const files = heldFiles.get(chat) ?? [];
        heldFiles.delete(chat);
        const account = routeOf(chat)?.account;
        const context = replyContexts.get(chat) ?? [];
        replyContexts.delete(chat);
        if (text === "/stop") {
          const lineStop = () => {
            outbox.cancelQueued(chat);
            const active = running.get(chat);
            if (active) active.abort();
            void delivery.sendText(chat, active ? "Stopped." : "Nothing is running.").catch(() => {});
          };
          if (account && o.intercept) {
            void o.intercept(account, "stop", AbortSignal.any([AbortSignal.timeout(10_000), stop.signal]))
              .then((x) => { if (!x.handled) return lineStop(); if (x.reply) void delivery.sendText(chat, x.reply).catch(() => {}); })
              .catch(() => { log("public_imessage_intercept_failed"); lineStop(); });
          } else lineStop();
        } else if (account && (text.trim() || files.length)) {
          if (running.has(chat)) void delivery.sendText(chat, "I'm still on your last message. Send stop to cancel it.").catch(() => {});
          else void answer(chat, account, text, meta?.messageIds.at(-1), files, text.trim() ? [...new Set(context)] : []);
        }
        ackPhotonWork(o.dbFile, ids);
      } catch { log("public_imessage_handover_failed"); }
    },
  });

  // Inbound caps (E-451): timestamps of accepted messages, per sender and for the line. Memory stays bounded: the line
  // cap limits how many new senders can be added a minute, and senders quiet for an hour are dropped.
  const caps = { sender: o.inboundLimits?.perSenderPerMinute ?? 15, senderHour: o.inboundLimits?.perSenderPerHour ?? 150, line: o.inboundLimits?.linePerMinute ?? 120 };
  const senders = new Map<string, number[]>();
  let lineTimes: number[] = [];
  const floodNoted = new Map<string, number>();
  let lastSweep = 0;
  function admit(sender: string, at: number): boolean {
    lineTimes = lineTimes.filter((t) => t > at - 60_000);
    if (at - lastSweep > 600_000) {
      lastSweep = at;
      for (const [k, v] of senders) if (!v.length || v.at(-1)! <= at - 3_600_000) senders.delete(k);
      for (const [k, v] of floodNoted) if (v <= at - 3_600_000) floodNoted.delete(k);
    }
    const mine = (senders.get(sender) ?? []).filter((t) => t > at - 3_600_000);
    const lastMinute = mine.filter((t) => t > at - 60_000).length;
    if (lineTimes.length >= caps.line || lastMinute >= caps.sender || mine.length >= caps.senderHour) { senders.set(sender, mine); return false; }
    mine.push(at);
    senders.set(sender, mine);
    lineTimes.push(at);
    return true;
  }
  function floodNote(chat: string, at: number) {
    if (!routeOf(chat) || (floodNoted.get(chat) ?? 0) > at - 3_600_000) return;
    floodNoted.set(chat, at);
    void delivery.sendText(chat, "You're sending messages faster than I can read them. I skipped some; send your request again in a minute.").catch(() => {});
  }

  const checked = new Set<string>();
  let draining = false;
  let ticks = 0;
  let retrying = false;

  let current: Promise<void> = Promise.resolve();
  // A drain already running is waited for, not skipped: downloads make a pass take longer than one tick.
  function drain(): Promise<void> {
    if (draining || stop.signal.aborted) return current;
    current = pass();
    return current;
  }

  async function pass(): Promise<void> {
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
          if (route) void signals.markRead(route.space, route.line, work.messageId);
          newest.set(chat, work.messageId);
          if (!route) { ackPhotonWork(o.dbFile, [rowId]); continue; }
          // A kind of message this build cannot read (E-625): nothing to run or fetch; it is acknowledged, not answered.
          if (work.content.type === "unsupported") { ackPhotonWork(o.dbFile, [rowId]); continue; }
          if (work.content.type !== "text") {
            const voice = work.content.type === "voice";
            let refusal: string = TEXT_ONLY;
            if (o.acceptsAttachments) {
              try {
                const got = await fetchAttachment(work.content.attachmentId, voice);
                if (typeof got !== "string") {
                  const list = [...(heldFiles.get(chat) ?? []), got];
                  if (got.kind !== "image" || list.filter((a) => a.kind === "image").length <= IMAGES_PER_TURN) {
                    heldFiles.set(chat, list);
                    held.set(chat, [...(held.get(chat) ?? []), rowId]);
                    aggregator.push(chat, "", undefined, running.has(chat) ? "busy" : "idle", { messageId: work.messageId, voice });
                    continue;
                  }
                  refusal = "I take two pictures per message. Send the others after this one.";
                } else refusal = got;
              } catch { refusal = "I could not download that file. Send it again."; log("public_imessage_attachment_failed"); }
            }
            void delivery.sendText(chat, refusal, { replyTo: work.messageId }).catch(() => {});
            ackPhotonWork(o.dbFile, [rowId]);
            continue;
          }
          held.set(chat, [...(held.get(chat) ?? []), rowId]);
          const said = work.parentMessageId ? outbox.previewOf(chat, work.parentMessageId) : undefined;
          if (said) replyContexts.set(chat, [...(replyContexts.get(chat) ?? []), replyContextLine(said)]);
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
      const at = now();
      if (!admit(digest([o.projectId, senderPhone]), at)) {
        log("public_imessage_inbound_capped");
        floodNote(digest([o.projectId, spaceId, senderPhone]), at);
        return 204; // dropped on purpose: a non-2xx answer would only make Photon send it again
      }
      const text = event.content.type === "text" ? event.content.text : undefined;
      const account = event.content.type === "message.read" ? routeOf(digest([o.projectId, spaceId, senderPhone]))?.account
        : o.accountFor({ phone: senderPhone, line: lineId, linePhone, spaceId, ...(text !== undefined ? { text } : {}) });
      if (!account) return 204; // not ours to answer: ignored, nothing sent
      const chat = digest([o.projectId, spaceId, senderPhone]);
      upsertRoute(chat, spaceId, lineId, account, linePhone);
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
    /** A message IMPEX starts for this account (a due reminder): sent only to that account's own chat. False when the
     *  account has no chat on this line (the shared line cannot text first). */
    async deliver(account: string, text: string): Promise<boolean> {
      const row = db.prepare("SELECT chat FROM public_imessage_routes WHERE account = ? ORDER BY rowid DESC LIMIT 1").get(account) as { chat: string } | undefined;
      if (!row) return false;
      await delivery.sendText(row.chat, text, { origin: "proactive-" + digest([text, now()]).slice(0, 16) });
      return true;
    },
    /** For the caller that activates a seat (the start phrase): saves the route and sends IMPEX's contact card into that chat
     *  now, once, so the person has it from the very first reply (with `welcome` set: the whole welcome sequence). Needs
     *  `contactCard`; true when the sequence was sent. */
    async introduce(sender: { phone: string; line: string; linePhone: string; spaceId: string }, account: string): Promise<boolean> {
      if (!o.contactCard) return false;
      const chat = digest([o.projectId, sender.spaceId, sender.phone]);
      upsertRoute(chat, sender.spaceId, sender.line, account, sender.linePhone);
      return sendCard(chat);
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
        db.prepare("DELETE FROM public_imessage_cards WHERE chat = ?").run(chat);
        newest.delete(chat); held.delete(chat); heldFiles.delete(chat); checked.delete(chat);
      }
      return chats.length;
    },
    close() { clearInterval(timer); stop.abort(); db.close(); },
    /** For a status page: counts only, no content. */
    stats() { return { outbox: outbox.counts(), running: running.size }; },
  };
}
