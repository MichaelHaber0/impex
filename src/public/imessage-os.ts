// The public iMessage line (ADR-0112 pilot, rebuilt in git: E-213; ADR-0145). People with an IMPEX account text a
// Photon shared line; each phone number maps to its own account, and every turn runs through the public platform's
// PlatformChat (own tenant store, the $0 model gate, no owner data, no owner tools). This module never reaches the
// owner agent: it has its own Photon project, secret, ledger and inbox.
//
// Seats, sign-up and phone sealing stay with the caller (accountFor); this module only carries the conversation.
// What a texter gets: their messages marked read, typing while IMPEX really works, several short texts read as one,
// plain "stop", plain-text answers, a native reply when an answer comes after newer messages, and tracked sends that
// are never repeated. Files and voice notes get a plain note: the public assistant reads text only. Unknown numbers get nothing.
import { hideCode } from "../iphone/jobs.ts";
import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Photon } from "@photon-ai/api";
import { createAggregator, isStopInstruction } from "../photon/aggregate.ts";
import { replyContextLine } from "../shared/quoted.ts";
import { assertPhotonSendBody, photonRequestAllowed } from "../photon/capabilities.ts";
import { inspectAttachment } from "../photon/attachments.ts";
import { createPhotonDelivery } from "../photon/delivery.ts";
import { createPhotonSignals } from "../photon/signals.ts";
import { createPhotonOutbox, photonResult, type DeliveryState, type OutboundContent, type SubmitResult } from "../photon/outbox.ts";
import { photonWebhook } from "../photon/webhook.ts";
import type { BackgroundChoice } from "../photon/background.ts";
import type { CallLine } from "../call/desk.ts";
import { splitCallReply } from "../call/words.ts";
import type { CallSink } from "../chat/hub.ts";
import type { EventInput } from "../sessionlog/events.ts";
import { createBudget, createPublicInbox, type InboxRow, type Kept } from "./imessage-inbox.ts";
import type { Waited } from "./limits.ts";
import { seal, unseal } from "./seal.ts";
import { contactCardFile, contactPosterFile, DEFAULT_INTRO, type ContactCardFile, type ContactCardOptions } from "./contact-card.ts";

export interface PublicIMessageOptions {
  projectId: string;
  /** The public project's webhook signing secrets (whsec_...); during rotation, old and new. */
  webhookSecrets: readonly string[];
  apiKey: string;
  /** SQLite file for this line's receipts, inbox, outbox and routes. Never the owner's file. */
  dbFile: string;
  /** 32 bytes: what people write and the notes of what they were sent are sealed with it on the disk (E-1783). */
  key: Buffer;
  /** The IMPEX account this sender may use, or undefined to ignore the message silently (unknown numbers get nothing).
   *  Seats, sign-up, the one-time start phrase and phone sealing stay with the caller (the pilot's accounts). */
  accountFor: (sender: { phone: string; line: string; linePhone: string; spaceId: string; text?: string }) => string | undefined;
  /** One turn of the account's conversation (PlatformChat.turn), cancelled by `signal`. Files it returns are sent
   *  after the reply (at most 3, 5 MB in all). */
  turn: (account: string, text: string, signal: AbortSignal, input?: TurnInput) => Promise<TurnAnswer>;
  /** True when `turn` reads attachments: photos, files and voice notes are then checked and passed to it. Otherwise
   *  they get a short note that this line reads text only. */
  acceptsAttachments?: boolean;
  /** Optional: sees each message of an accepted account before the public assistant (the device relay, ADR-0180).
   *  `handled` answers with `reply` (if any) instead of a turn. A plain stop reaches it as "stop" first, so a paired
   *  device can be cut off (`busy`: a turn is running or was waiting, so that is what stops); when it does not handle it, the line's own stop runs.
   *  `kept`: how many earlier messages wait for a free model (E-1443). Absent: nothing changes. */
  intercept?: (account: string, text: string, signal: AbortSignal, on: { busy: boolean; kept?: number }) => Promise<{ handled: boolean; reply?: string }>;
  /** Optional: whether something of this account goes on beside the chat that a stop would end (a longer job). */
  working?: (account: string) => boolean;
  /** Optional: sees each text of an accepted account as it arrives. True: it was a machine's answer (the iPhone shortcut's
   *  "iPhone done ...", ADR-0345), which must reach a turn that is waiting for it and is never a request itself. */
  take?: (account: string, text: string) => boolean;
  /** For a turn that returns `again` (E-1443): whether a message of this account, sent at `since`, may be asked now
   *  (undefined), or when to look again. `vision`: by a model that sees pictures. Nothing is sent to a model. */
  ready?: (account: string, since: number, vision: boolean) => number | undefined;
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
   * hour, and for the whole line a minute, counted apart for numbers with a conversation here and for strangers, so
   * strangers cannot use up the line of the people on it. Read receipts and repeated deliveries do not count (E-1161).
   * Over a cap a message is dropped (the webhook still answers 204, so Photon does not resend it); a known chat gets a
   * short note, at most one every ten minutes. Defaults: 15, 150, 600.
   */
  inboundLimits?: { perSenderPerMinute?: number; perSenderPerHour?: number; linePerMinute?: number };
  /** How long a message waits for the rest of what the person is typing (tests only). */
  quietMs?: number;
  /** After how long an answer that takes its time is announced (tests only). */
  progressMs?: number;
  /** Turns that may run at once; the rest wait their turn, first come first served (E-1167). Default 12. */
  maxTurns?: number;
  request?: typeof fetch;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

/** `origin`: the same origin and words are sent once, however often this is called. `exact`: words a shortcut on the phone reads, not Markdown. */
export interface Delivered { origin?: string; exact?: boolean; files?: readonly TurnFile[] }

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** A checked incoming attachment: voice notes and sound files (`shared`) are "audio", pictures "image", anything else that passed the checks "file". */
export interface TurnAttachment { kind: "audio" | "image" | "file"; mime: string; bytes: Buffer; name?: string; shared?: boolean }
export interface TurnFile { name: string; mime: string; bytes: Buffer }
/**
 * `voice`: the reply as a voice note, with the words it says (texted instead when the note cannot be sent); `reply` is then
 * what is only for reading. `again`: no free model could answer (`limited` says why), nothing was done, and `reply` says so:
 * the message is kept and asked again then (E-1443).
 */
export interface TurnAnswer { reply: string; files?: TurnFile[]; voice?: { note: TurnFile; words: string }; again?: number; vision?: boolean; limited?: string; urgent?: boolean }
/**
 * What a turn gets besides the person's own words. `quoted` holds IMPEX's earlier messages this one is an inline reply
 * to, as context lines: they are NOT the person's words and must never authorize an action, name a recipient or count
 * as "in the user's own words" (E-450). Pass them to PlatformChat.turn as `quoted`.
 */
export interface TurnInput {
  attachments: TurnAttachment[];
  quoted?: string[];
  /** How much longer this message may wait for a free model (PlatformChat.turn's `patienceMs`). */
  patienceMs?: number;
  /** The turn is done with this attachment's bytes (a voice note is written down): their memory goes to the next one waiting. */
  read?: (a: TurnAttachment) => void;
  /** This message was kept before. */
  waited?: Waited;
  /** A picture of theirs from before this message still waits for a model that sees (E-2976): nobody has looked at it. */
  unseen?: boolean;
  /** Said on a live call (ADR-0345): the answer is read aloud. */
  spoken?: boolean;
  /** Tells the line which tool started, for a word of progress when the turn takes long. */
  onStep?: (tool: string) => void;
}
const AUDIO_MAX = 10 * 1024 * 1024, IMAGE_MAX = 4 * 1024 * 1024, IMAGES_PER_TURN = 6, FILES_OUT = 3, FILES_OUT_BYTES = 5 * 1024 * 1024;
const IMAGE_KINDS = new Set(["png", "jpeg", "gif", "webp", "heic"]);
const AUDIO_KINDS = new Set(["m4a", "mp3", "wav", "caf"]);
/** Gives a downloaded file's memory back now, not at some later garbage collection. Only for a buffer nobody reads any more. */
const empty = (bytes: Buffer) => { if (bytes.byteLength) (bytes.buffer as ArrayBuffer).transfer(0); };
const mediaType = (type: string) => {
  const bare = type.split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/.test(bare) ? bare : "application/octet-stream";
};
/** Attachments held in memory at once: the server has 1 GB, and one voice note may be 10 MB (E-1163). */
const FILE_BYTES = 16 * 1024 * 1024, FILES_PER_TURN = 6;
const DOWNLOAD_MS = 60_000;
/** One turn takes at most this much waiting text; the rest is the next turn's. */
const TURN_CHARS = 8_000, TURN_MESSAGES = 20;
/** A message may wait this long for a free model, from the moment it was ready, and at least the second figure once its turn began. */
const PATIENCE_MS = 150_000, PATIENCE_MIN_MS = 20_000;
/** A turn that has not answered by now is given up, so a hung one cannot keep a place forever. */
const TURN_LIMIT_MS = 8 * 60_000;
/** A second message during a turn is told about only when the turn is not nearly instant. */
const BUSY_NOTE_MS = 8_000;
/** Told at most this often that messages were skipped. */
const FLOOD_NOTE_MS = 10 * 60_000;
/** Told at most this often that messages are kept, and so many chats with kept messages are looked at in one pass. */
const KEPT_NOTE_MS = 10 * 60_000, WAKES = 4;
/** A question of IMPEX's is waited on this long before a picture that was kept is answered after it, and a chat in use is looked at again this soon (E-2976). */
const QUESTION_MS = 5 * 60_000, LATE_LOOK_MS = 20_000;
/** The write-ahead log is emptied this often: a text lies there as it was sent until then (E-1784). */
const LOG_MS = 10 * 60_000;
/** A turn that is still using its tools after this long says once what it is doing. */
const PROGRESS_MS = 25_000;
const PROGRESS: Record<string, string> = { research: "I'm searching and reading several pages for this. It takes a minute or two.", web_search: "Still looking this up.", find_places: "Still looking on the map.", find_song: "Still looking for that song.", read_page: "Still reading up on this.", make_document: "I'm writing the document now.", make_picture: "I'm drawing it. It can take a minute.", make_shortcut: "Still building your shortcut.", edit_photo: "I'm working on your photo.", edit_pdf: "I'm working on your PDF.", writing: "I'm writing it now. A long text takes me a minute or two." };
const BUSY = "I'm still on your last message; I'll answer this one next. Send stop to cancel.";
const NOTHING_RUNS = "Nothing is running. To disconnect IMPEX and delete your data here, text STOP in capitals.";
const NO_ANSWER = "I couldn't answer that just now. Send it again in a minute.";
const RESTARTED = "I restarted while working on your last message and did not finish it. Send it again if you still want it.";
const TOO_BIG = "That file is over 10 MB, more than I take here.", PICTURE_TOO_BIG = "That picture is over 4 MB. Send a smaller one.";
const TEXT_ONLY = "I can only read text here for now. Send me the question in words.";

export function createPublicIMessage(o: PublicIMessageOptions) {
  const now = o.now ?? Date.now;
  const log = o.log ?? (() => {});
  const request = o.request ?? globalThis.fetch;
  const verify = photonWebhook(o.projectId, o.webhookSecrets);
  const stop = new AbortController();

  // chat -> where to answer and who it is. Written only from a verified webhook event.
  // One connection for everything this layer keeps (E-1169): a message used to open the file about 80 times and wait for the
  // disk about 26 times. The write-ahead log makes that one wait per step; FULL keeps every step safe from a power cut.
  const db = new DatabaseSync(o.dbFile);
  db.exec(`PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS public_imessage_routes (chat TEXT PRIMARY KEY, space TEXT NOT NULL, line TEXT NOT NULL, account TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS public_imessage_cards (chat TEXT PRIMARY KEY, line_phone TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, step INTEGER NOT NULL DEFAULT 0)`);
  try { db.exec("ALTER TABLE public_imessage_cards ADD COLUMN step INTEGER NOT NULL DEFAULT 0"); } catch { /* the column exists */ }
  const inbox = createPublicInbox(db, o.key, now);
  const outbox = createPhotonOutbox(db, now, { maxAttempts: 20, notes: {
    seal: (note, key) => seal(o.key, note, `note:${key}`),
    open: (sealed, key) => { try { return unseal<string>(o.key, sealed, `note:${key}`); } catch { return undefined; } },
  } });
  let emptied = now();
  /** What was answered, sent or deleted must not live on in the write-ahead log. */
  const emptyLog = () => { emptied = now(); try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* busy: the next one does it */ } };
  emptyLog(); // the notes of an older version were sealed just now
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
    fetch: (resource, init) => guarded(new Request(resource, init)),
  });
  async function guarded(req: Request): Promise<Response> {
    if (!photonRequestAllowed(req.method, req.url)) throw Object.assign(new Error("This Photon request is not allowed."), { refused: true });
    return request(req, { redirect: "error", signal: AbortSignal.any([req.signal, stop.signal]) });
  }
  const api = client.projects;
  const signals = createPhotonSignals({ projectId: o.projectId, apiKey: o.apiKey, request, signal: stop.signal, onError: (event, data) => log("public_imessage_" + event.replace(/^photon_/, ""), data) });

  async function submit(chat: string, content: OutboundContent, idempotencyKey: string): Promise<SubmitResult> {
    const route = routeOf(chat);
    if (!route) throw Object.assign(new Error("Unknown conversation."), { refused: true });
    const { replyTo, ...sent } = content;
    const body = { spaceId: route.space, senderId: route.line, content: sent, ...(replyTo ? { parentMessageId: replyTo } : {}) };
    try { assertPhotonSendBody(body); } catch (e) { throw Object.assign(e as Error, { refused: true }); }
    return photonResult(await api.sendMessage({ path: { id: o.projectId }, headers: { idempotencyKey }, body }));
  }
  const delivery = createPhotonDelivery({
    outbox, submit,
    uploadText: () => Promise.reject(new Error("Files are not sent on the public line.")), // long replies go as text
    lookup: async (_chat, messageId) => photonResult(await api.getMessage({ path: { id: o.projectId, messageId } })),
    warn: (event, data) => log(event, data),
    ordered: {},
  });

  // One conversation: messages go from the inbox to the aggregator (`picked`), from there, read as one, to `batch`, and with a
  // free place into the one running turn. What arrives during a turn stays in the inbox and is answered next.
  interface Part { id: number; chars: number; waited?: Waited; file?: TurnAttachment; quoted?: string; free?: () => void }
  interface Batch { texts: string[]; parts: Part[]; asked?: string; since: number; spoken?: boolean }
  /** `settle`: its messages leave the inbox, unless they are `kept`. `forgot`: the person had something deleted, and the answer may name it. */
  /** `apart`: of a kept turn, the messages that do not wait with its pictures (E-2976): read again at once, or at `until` when no model is free for them either. */
  interface Run { control: AbortController; began: number; noted: boolean; kept?: Kept; apart?: { ids: number[]; until?: number }; forgot?: true; settle: () => void; free: () => void; read: (a: TurnAttachment) => void }
  interface Talk {
    picked: Map<string, Part>; // by message id
    batch?: Batch;
    run?: Run;
    /** Waiting for a place. */
    queued: boolean;
    /** Fetching a file (or waiting for room for it): the turn waits, so a caption and its picture stay together. */
    fetching: boolean;
    picking?: Promise<void>;
    /** Something arrived while picking: look once more before ending. */
    again: boolean;
    /** Ends the fetch (stop, account deleted). */
    drop: AbortController;
    /** Messages (by inbox id) that read like a stop when there was nothing to stop: about the conversation, so the turn's (E-1444). */
    plain: Set<number>;
  }
  const talks = new Map<string, Talk>();
  const talkOf = (chat: string): Talk => {
    let t = talks.get(chat);
    if (!t) talks.set(chat, t = { picked: new Map(), queued: false, fetching: false, again: false, drop: new AbortController(), plain: new Set() });
    return t;
  };
  /** Live calls: where the answer to a spoken sentence goes while the call lasts. */
  const sinks = new Map<string, CallSink>();
  const chatsOf = (account: string) => (db.prepare("SELECT chat FROM public_imessage_routes WHERE account = ?").all(account) as { chat: string }[]).map((r) => r.chat);
  const chatOf = (account: string) => (db.prepare("SELECT chat FROM public_imessage_routes WHERE account = ? ORDER BY rowid DESC LIMIT 1").get(account) as { chat: string } | undefined)?.chat;
  const places = createBudget(o.maxTurns ?? 12);
  const fileRoom = createBudget(FILE_BYTES);
  /** The newest message of a chat, for native replies. */
  const newest = new Map<string, string>();
  /** Everything picked up but not begun is dropped (its inbox rows are the caller's). */
  function reset(t: Talk): void {
    for (const p of [...t.picked.values(), ...t.batch?.parts ?? []]) p.free?.();
    t.picked.clear();
    delete t.batch;
    t.drop.abort();
    t.drop = new AbortController();
  }

  async function upload(bytes: Buffer, name: string, type: string): Promise<string> {
    const attachment = await api.uploadAttachment({
      path: { id: o.projectId }, headers: { idempotencyKey: "up-" + digest([name, type, createHash("sha256").update(bytes).digest("hex")]) },
      body: new File([new Uint8Array(bytes)], name, { type: mediaType(type) }),
    });
    return attachment.id;
  }

  /**
   * One attachment's bytes, written straight into a buffer of the size Photon named; undefined when it is over 10 MB. The
   * client's own download keeps up to four copies until the next garbage collection, which one large voice note is
   * enough to run the 180 MB service out of memory with (E-1163).
   */
  async function download(attachmentId: string, size: number, drop: AbortSignal): Promise<Buffer | undefined> {
    const signal = AbortSignal.any([drop, AbortSignal.timeout(DOWNLOAD_MS)]);
    const response = await guarded(new Request(`https://api.photon.codes/v1/projects/${encodeURIComponent(o.projectId)}/attachments/${encodeURIComponent(attachmentId)}/content`,
      { headers: { Authorization: `Bearer ${o.apiKey}`, "Photon-Version": "2026-07-01" }, signal }));
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error(`Photon answered ${response.status} for an attachment.`); }
    let bytes = Buffer.alloc(Math.max(1, Math.min(size, AUDIO_MAX)));
    let at = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if (at + chunk.length > AUDIO_MAX) return undefined; // ends the download too
      if (at + chunk.length > bytes.length) { const more = Buffer.alloc(AUDIO_MAX); bytes.copy(more, 0, 0, at); bytes = more; } // more than Photon said
      bytes.set(chunk, at);
      at += chunk.length;
    }
    return bytes.subarray(0, at);
  }

  /** Downloads and checks one incoming attachment; a refusal is the reason in words. */
  async function fetchAttachment(attachmentId: string, voice: boolean, info: { filename?: string | null; contentType: string; sizeBytes: number }, drop: AbortSignal): Promise<TurnAttachment | string> {
    const bytes = await download(attachmentId, info.sizeBytes, drop);
    if (!bytes) return TOO_BIG;
    const checked = inspectAttachment(bytes, info.filename ?? (voice ? "voice.m4a" : "attachment"), info.contentType);
    if (!checked.ok) return checked.reason ?? "I could not use that file.";
    const kind = voice || AUDIO_KINDS.has(checked.kind) ? "audio" : IMAGE_KINDS.has(checked.kind) ? "image" : "file";
    if (kind === "image" && bytes.length > IMAGE_MAX) return PICTURE_TOO_BIG;
    return { kind, mime: checked.mediaType, bytes, name: checked.name, ...(kind === "audio" && !voice ? { shared: true } : {}) };
  }

  async function typing(chat: string) {
    if (stop.signal.aborted) return;
    const route = routeOf(chat);
    if (!route) return;
    await signals.typing(route.space, route.line); // optional: a failure is only logged
  }

  async function sendFiles(chat: string, files: readonly TurnFile[], signal: AbortSignal): Promise<boolean> {
    let total = 0, all = files.length <= FILES_OUT;
    for (const f of files.slice(0, FILES_OUT)) {
      total += f.bytes.length;
      if (total > FILES_OUT_BYTES || signal.aborted) { all = false; break; } // a stop while files go out ends the sending
      try {
        const name = f.name.replace(/[^\p{L}\p{M}\p{N}_.\-' ]/gu, "_").slice(0, 100) || "file"; // a shortcut is called on the phone what its file is called (ADR-0384)
        const id = await upload(f.bytes, name, f.mime);
        if (await delivery.sendAttachment(chat, "attachment", id, undefined, name) === "failed") { all = false; log("public_imessage_file_failed"); }
      } catch { all = false; log("public_imessage_file_failed"); }
    }
    return all;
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

  async function answer(chat: string, t: Talk, run: Run, account: string, batch: Batch) {
    const { control } = run;
    const { asked } = batch;
    const text = batch.texts.join("\n");
    const attachments = batch.parts.flatMap((p) => p.file ? [p.file] : []);
    const pictures = new Set(batch.parts.flatMap((p) => p.file?.kind === "image" ? [p.id] : [])); // noted now: a turn lets go of its files
    const quoted = text.trim() ? [...new Set(batch.parts.flatMap((p) => p.quoted ? [p.quoted] : []))] : [];
    const spoken = batch.spoken === true;
    if (!spoken) void typing(chat);
    const welcomeFirst = o.contactCard?.welcome !== undefined && !spoken;
    const keepTyping = setInterval(() => { if (!spoken) void typing(chat); }, 4500);
    keepTyping.unref?.();
    const note = (event: EventInput) => { try { o.session?.(account, event); } catch { /* a review must never stop a chat */ } };
    // How long an answer took and which model wrote it: the only record of speed on the live line (E-2963). No word of the
    // chat, no account, no phone.
    const turnLog = (status: "done" | "waiting" | "error", r?: { model?: string; limited?: string }) => log("public_imessage_turn", { status, ms: Math.round(now() - began), ...(r?.model ? { model: r.model.slice(0, 60) } : {}), ...(r?.limited ? { limited: r.limited.slice(0, 20) } : {}) });
    const began = now();
    if (!spoken) asking.delete(chat); // they have written since: whatever IMPEX asked is answered or left
    note({ t: "in", len: text.length, ...(attachments.length ? { files: attachments.length } : {}), outcome: "task" });
    // The reply is written to the ledger and the messages it answers leave the inbox in one step (E-1164). It is a native
    // inline reply when newer messages came in between.
    const say = async (reply: string): Promise<unknown> => {
      if (spoken) {
        if (sinks.get(chat)?.say(reply, "reply")) return run.settle();
        const { say: words, text: written } = splitCallReply(reply); // the call ended meanwhile: all of it is texted
        reply = [words, written].filter(Boolean).join("\n\n");
      }
      const replyTo = asked && asked !== newest.get(chat) ? asked : undefined;
      const states = await delivery.sendText(chat, reply, { queued: run.settle, ...(run.forgot ? { unnoted: true } : {}), ...(replyTo ? { replyTo } : {}) });
      if (run.forgot && !stop.signal.aborted) emptyLog();
      return states;
    };
    let answered = false;
    let step = "";
    const fresh = batch.parts.some((p) => !p.waited); // a kept message: the person knows that its answer comes by itself, and it may take five tries
    const progress = setTimeout(() => { if (step && fresh && !answered && !spoken && !control.signal.aborted) void delivery.sendText(chat, PROGRESS[step] ?? "Still working on this.").catch(() => {}); }, o.progressMs ?? PROGRESS_MS);
    progress.unref?.();
    const overdue = new AbortController();
    const limit = setTimeout(() => { overdue.abort(); run.free(); }, TURN_LIMIT_MS);
    limit.unref?.();
    try {
      const signal = AbortSignal.any([control.signal, stop.signal, overdue.signal]);
      if (welcomeFirst) await sendCard(chat, control.signal); // a new person's first message from IMPEX is the welcome, before any answer
      if (o.intercept && text.trim() && !spoken) {
        const x = await o.intercept(account, text, signal, { busy: true, kept: inbox.held(chat) }).catch(() => { log("public_imessage_intercept_failed"); return { handled: false, reply: undefined }; });
        if (x.handled) {
          answered = true;
          run.free();
          if (x.reply && !control.signal.aborted) { await say(x.reply); saidLast(chat, x.reply); }
          note({ t: "task", status: "done", len: x.reply?.length ?? 0, ms: Math.round(now() - began) });
          if (!welcomeFirst) await sendCard(chat, control.signal);
          return;
        }
      }
      if (!spoken && inbox.held(chat, false) && o.ready && o.ready(account, now(), false) === undefined) {
        // A model is free again: what was kept and this are read as one, in the order they were written. A picture that waits
        // for a model that sees stays where it is (E-2976): that model may be free and fail, and this message would wait with it.
        inbox.wake(chat, 0, false);
        run.kept = {};
        answered = true;
        return;
      }
      const unseen = !spoken && inbox.held(chat, true) > 0;
      const waits = batch.parts.flatMap((p) => p.waited ? [p.waited] : []), joined = waits.length < batch.parts.length;
      const waited: Waited | undefined = waits.length ? { since: Math.min(...waits.map((w) => w.since)), times: Math.max(...waits.map((w) => w.times)), ...(joined ? { joined } : {}) } : undefined;
      const result = await o.turn(account, text, signal, { attachments, ...(quoted.length ? { quoted } : {}), ...(waited ? { waited } : {}), ...(unseen ? { unseen } : {}),
        patienceMs: Math.max(PATIENCE_MIN_MS, PATIENCE_MS - (Date.now() - batch.since)), read: run.read, onStep: (tool) => { step = tool; }, ...(spoken ? { spoken } : {}) });
      for (const a of attachments) empty(a.bytes);
      run.free(); // the answer is there: the next turn may begin while this one is being sent
      if (stop.signal.aborted) return; // IMPEX is closing: the messages stay marked, and the next run tells the person
      if (control.signal.aborted) { answered = true; note({ t: "stopped" }); return; }
      if (overdue.signal.aborted) throw new Error("The turn took too long.");
      if (result.again !== undefined) {
        run.kept = { until: result.again, failed: result.limited === "no-answer", ...(result.vision ? { vision: true } : {}) };
        // Only the pictures wait for a model that sees (E-2976). What came with them needs no eyes: it is read again without
        // them, at once when a model for that is free. Nothing was done for it yet: a turn that did something is not kept.
        if (result.vision && pictures.size && pictures.size < batch.parts.length) {
          const until = o.ready?.(account, now(), false);
          run.apart = { ids: batch.parts.flatMap((p) => pictures.has(p.id) ? [] : [p.id]), ...(until === undefined ? {} : { until }) };
        }
        answered = true;
        note({ t: "task", status: "waiting", ms: Math.round(now() - began) });
        turnLog("waiting", result);
        // Said when there is something new to say it about, not at every try.
        if (result.urgent || (joined && now() - (keptNoted.get(chat) ?? -Infinity) >= KEPT_NOTE_MS)) { keptNoted.set(chat, now()); await say(result.reply); keptLast.add(chat); }
        return;
      }
      const turnMs = Math.round(now() - began);
      const files = result.files ?? [];
      let reply = result.reply.trim() ? result.reply : "";
      let voiced = false;
      if (result.voice) {
        const { note: clip, words } = result.voice;
        try { voiced = await delivery.sendAttachment(chat, "voice", await upload(clip.bytes, clip.name, clip.mime), undefined, clip.name) !== "failed"; }
        catch { log("public_imessage_voice_failed"); }
        if (voiced) run.settle(); else reply = [words, reply].filter(Boolean).join("\n\n");
      }
      try {
        if (reply || (!files.length && !voiced)) await say(reply || NO_ANSWER);
      } catch (e) { answered = true; note({ t: "send_failed", detail: e instanceof Error ? e.name : "Error" }); throw e; }
      if (!spoken) saidLast(chat, reply);
      note({ t: "task", status: "done", len: reply.length, ms: turnMs });
      turnLog("done", result);
      if (!reply && !voiced) note({ t: "reply_empty" });
      answered = true;
      await sendFiles(chat, files, signal);
      if (!welcomeFirst) await sendCard(chat, signal);
    } catch (e) {
      log("public_imessage_turn_failed");
      turnLog("error");
      if (!answered && !stop.signal.aborted) {
        note(control.signal.aborted ? { t: "stopped" } : { t: "error", ms: Math.round(now() - began), detail: e instanceof Error ? e.name : "Error" });
        // Silence would look like a lost message (E-1165).
        if (!control.signal.aborted) await say(NO_ANSWER).catch(() => {});
      }
    }
    finally {
      clearInterval(keepTyping);
      clearTimeout(progress);
      clearTimeout(limit);
      run.free();
      delete t.run;
      if (!stop.signal.aborted) {
        try { run.settle(); } catch { log("public_imessage_inbox_unavailable"); }
        if (talks.get(chat) === t) { begin(chat, t); void pick(chat); }
      }
    }
  }

  /** Starts the turn for what has been read, once there is a place. A conversation has one turn at a time. */
  function begin(chat: string, t: Talk): void {
    if (!t.batch || t.run || t.queued || t.fetching || aggregator.holding(chat) || stop.signal.aborted) return;
    t.queued = true;
    void places.take(1).then((free) => {
      t.queued = false;
      const batch = t.batch, account = routeOf(chat)?.account;
      if (!free || !batch || !account || stop.signal.aborted || talks.get(chat) !== t) { free?.(); return; } // stopped while it waited
      delete t.batch;
      const ids = batch.parts.map((p) => p.id);
      try { inbox.start(chat, ids); }
      catch (e) { free(); for (const p of batch.parts) p.free?.(); throw e; } // still in the inbox: read again on the next pass
      let settled = false;
      const run: Run = {
        control: new AbortController(), began: Date.now(), noted: false,
        settle: () => { // once: the inbox may use an id again
          if (settled) return;
          settled = true;
          const apart = run.kept ? run.apart : undefined, rest = new Set(apart?.ids);
          for (const id of ids) if (!apart || apart.until !== undefined || !rest.has(id)) t.plain.delete(id); // one that is read again at once is read as it was read before
          if (!run.kept) return inbox.done(chat, ids);
          inbox.keep(chat, ids.filter((id) => !rest.has(id)), run.kept);
          if (apart) inbox.keep(chat, apart.ids, { ...(apart.until === undefined ? {} : { until: apart.until }), vision: false });
        },
        free: () => { free(); for (const p of batch.parts) { p.free?.(); delete p.file; } },
        read: (a) => { const p = batch.parts.find((x) => x.file === a); if (p) { empty(a.bytes); p.free?.(); delete p.file; } },
      };
      t.run = run;
      return answer(chat, t, run, account, batch);
    }).catch(() => { if (!stop.signal.aborted) log("public_imessage_handover_failed"); });
  }

  /** The person said stop: the running turn ends and everything they sent before it is dropped. */
  function stopAsked(chat: string, t: Talk, dropped: boolean): void {
    const account = routeOf(chat)?.account;
    const lineStop = () => {
      outbox.cancelQueued(chat);
      const { run } = t;
      if (run) { delete run.kept; run.settle(); run.control.abort(); }
      void delivery.sendText(chat, run || dropped ? "Stopped." : NOTHING_RUNS).catch(() => {});
    };
    if (account && o.intercept) {
      void o.intercept(account, "stop", AbortSignal.any([AbortSignal.timeout(10_000), stop.signal]), { busy: Boolean(t.run) || dropped })
        .then((x) => { if (!x.handled) return lineStop(); if (x.reply) void delivery.sendText(chat, x.reply).catch(() => {}); })
        .catch(() => { if (stop.signal.aborted) return; log("public_imessage_intercept_failed"); lineStop(); });
    } else lineStop();
  }

  const aggregator = createAggregator({
    ...(o.quietMs ? { quietMs: o.quietMs, shortQuietMs: o.quietMs } : {}),
    deliver(chat, text, _attachments, meta) {
      if (text === "/stop") return; // it only dropped what was being collected; `waiting` below does the rest
      const t = talkOf(chat);
      const batch = t.batch ??= { texts: [], parts: [], since: Date.now() };
      if (text.trim()) batch.texts.push(text);
      for (const id of meta?.messageIds ?? []) {
        const part = t.picked.get(id);
        if (part) { batch.parts.push(part); t.picked.delete(id); }
        batch.asked = id;
      }
      begin(chat, t);
    },
  });

  /** A chat's messages that are not picked up yet. A stop among them is carried out at once, whatever else is going on. */
  function waiting(chat: string, t: Talk): InboxRow[] {
    let rows = inbox.waiting(chat);
    const command = (words: string) => words.trim().toLowerCase() === "/stop" || isStopInstruction(words, true);
    const at = rows.findLastIndex(({ id, work: { content: c } }) => c.type === "text" && !t.plain.has(id) && (command(c.text) || isStopInstruction(c.text)));
    const account = routeOf(chat)?.account, said = rows[at]?.work.content;
    // "Cancel that" and "nvm" stop what is going on. With nothing going on they are about the conversation (the reminder that
    // was just set), and "Nothing is running" would leave the person believing it is cancelled.
    if (at === 0 && said?.type === "text" && !command(said.text) && !t.run && !t.batch && !t.picked.size && (!inbox.held(chat) || !keptLast.has(chat)) && !(account && o.working?.(account))) t.plain.add(rows[0]!.id);
    else if (at >= 0) {
      inbox.done(chat, rows.slice(0, at + 1).map((r) => r.id));
      reset(t);
      aggregator.push(chat, "/stop");
      keptLast.delete(chat);
      asking.delete(chat);
      heldBack.delete(chat);
      const dropped = inbox.dropHeld(chat) > 0;
      if (dropped) keptNoted.delete(chat); // what the note was about is gone: the next message that is kept is said again
      stopAsked(chat, t, dropped || at > 0);
      rows = rows.slice(at + 1);
    }
    const have = new Set([...t.picked.values(), ...t.batch?.parts ?? []].map((p) => p.id));
    return rows.filter((r) => !have.has(r.id));
  }

  /** Reads a chat's inbox. Each chat goes on its own: a slow file holds up only the person who sent it (E-1162). */
  function pick(chat: string): Promise<void> {
    const t = talkOf(chat);
    if (stop.signal.aborted) return Promise.resolve();
    if (t.picking) {
      t.again = true;
      try { waiting(chat, t); } catch { /* the running pass reports it */ } // a stop does not wait for a download
      return t.picking;
    }
    return t.picking = (async () => {
      try { do { t.again = false; await pickAll(chat, t); } while (t.again); }
      catch { if (!stop.signal.aborted) log("public_imessage_inbox_unavailable"); }
      finally { delete t.picking; }
    })();
  }

  async function pickAll(chat: string, t: Talk): Promise<void> {
    const refused = new Set<number>();
    while (!stop.signal.aborted && talks.get(chat) === t) {
      const rows = waiting(chat, t);
      const row = rows[0];
      if (!row || refused.has(row.id)) return; // refused and still there: the note could not be written, so the next pass tries again
      if (!newest.has(chat)) newest.set(chat, rows.at(-1)!.work.messageId); // left by the run before this one
      if (t.run) {
        if (!t.run.noted && Date.now() - t.run.began >= BUSY_NOTE_MS) { t.run.noted = true; void delivery.sendText(chat, BUSY).catch(() => {}); }
        return; // read when this turn is done
      }
      const { id, work } = row;
      const refuse = (why: string) => {
        refused.add(id);
        void delivery.sendText(chat, why, { replyTo: work.messageId, queued: () => { inbox.done(chat, [id]); refused.delete(id); } }).catch(() => {});
      };
      const parts = [...t.picked.values(), ...t.batch?.parts ?? []];
      if (work.content.type === "text") {
        const { text } = work.content;
        if (parts.length && (parts.length >= TURN_MESSAGES || parts.reduce((n, p) => n + p.chars, text.length) > TURN_CHARS)) return; // the next turn's
        const said = work.parentMessageId ? outbox.previewOf(chat, work.parentMessageId) : undefined;
        t.picked.set(work.messageId, { id, chars: text.length, ...(row.waited ? { waited: row.waited } : {}), ...(said ? { quoted: replyContextLine(said) } : {}) });
        aggregator.push(chat, text, undefined, t.plain.has(id) ? "asking" : "idle", { messageId: work.messageId }); // "asking": only a plain stop is a stop
        continue;
      }
      // A read receipt (an older build kept them here) or a kind of message this build cannot read (E-625): nothing to
      // run or fetch; it is acknowledged, not answered.
      if (work.content.type === "message.read" || work.content.type === "unsupported") { inbox.done(chat, [id]); continue; }
      if (!o.acceptsAttachments) { refuse(TEXT_ONLY); continue; }
      if (parts.length >= TURN_MESSAGES || parts.filter((p) => p.file).length >= FILES_PER_TURN) return; // the next turn's
      const { attachmentId } = work.content, voice = work.content.type === "voice", drop = t.drop.signal;
      let free: (() => void) | undefined;
      let refusal: string | undefined;
      t.fetching = true;
      try {
        const info = await api.getAttachment({ path: { id: o.projectId, attachmentId } });
        if (drop.aborted) continue;
        // Refused by the size Photon names, before any of it is downloaded.
        if (info.sizeBytes > AUDIO_MAX) refusal = TOO_BIG;
        else if (/^image\//i.test(info.contentType) && info.sizeBytes > IMAGE_MAX) refusal = PICTURE_TOO_BIG;
        else {
          // Room in memory before the download: waited for with empty hands only, otherwise this file is the next turn's.
          const holds = parts.some((p) => p.file);
          free = holds ? fileRoom.now(info.sizeBytes) : await fileRoom.take(info.sizeBytes, drop);
          if (drop.aborted || stop.signal.aborted) continue;
          if (!free) return;
          // A file that ended the process each time it was read would do so forever.
          if (inbox.tried(chat, id) >= 3) refusal = "I could not read that file.";
          else {
            const got = await fetchAttachment(attachmentId, voice, info, drop);
            if (drop.aborted) continue;
            if (typeof got === "string") refusal = got;
            else if (got.kind === "image" && parts.filter((p) => p.file?.kind === "image").length >= IMAGES_PER_TURN) refusal = "I take six pictures per message. Send the others after this one.";
            else {
              t.picked.set(work.messageId, { id, chars: 0, ...(row.waited ? { waited: row.waited } : {}), file: got, free });
              free = undefined;
              aggregator.push(chat, "", undefined, "idle", { messageId: work.messageId, voice });
            }
          }
        }
      } catch {
        if (drop.aborted || stop.signal.aborted) continue;
        refusal = "I could not download that file. Send it again.";
        log("public_imessage_attachment_failed");
      } finally { free?.(); t.fetching = false; if (!stop.signal.aborted) { if (refusal) refuse(refusal); begin(chat, t); } }
    }
  }

  // Inbound caps (E-451): times of accepted messages, per sender and for the line. Memory stays bounded: the line cap
  // limits how many new senders can be added a minute, and senders quiet for an hour are dropped.
  const caps = { sender: o.inboundLimits?.perSenderPerMinute ?? 15, senderHour: o.inboundLimits?.perSenderPerHour ?? 150, line: o.inboundLimits?.linePerMinute ?? 600 };
  const senders = new Map<string, number[]>();
  const lineTimes: { known: number[]; stranger: number[] } = { known: [], stranger: [] };
  const floodNoted = new Map<string, number>(), keptNoted = new Map<string, number>();
  /** Chats where the last thing IMPEX said was that a message is kept: there "nvm" is about that message. After any other answer it is about the conversation (E-2976). */
  const keptLast = new Set<string>();
  /** Chats where the last thing IMPEX said asks something and the person has not written since, and when it was said. */
  const asking = new Map<string, number>();
  /** Chats where a question of IMPEX's held a picture's answer back, and since when: many answers end in a question, and together they hold it no longer than one. */
  const heldBack = new Map<string, number>();
  const saidLast = (chat: string, reply: string) => { keptLast.delete(chat); if (reply.includes("?")) asking.set(chat, now()); else asking.delete(chat); };
  /**
   * A picture that is answered late does not come into the middle of a conversation (E-2976): not while a turn of this chat
   * runs or is being read, and not while IMPEX's last word there is a question the person may be answering. Their "yes"
   * belongs to that question, and code acts on it (a deletion, a send). `turn`: something runs or is being read; `question`: only that.
   */
  const midTalk = (chat: string): "turn" | "question" | undefined => {
    const t = talks.get(chat);
    if ((t && (t.run || t.batch || t.picked.size || t.queued || t.fetching || t.picking)) || aggregator.holding(chat)) return "turn";
    return now() - (asking.get(chat) ?? -Infinity) < QUESTION_MS ? "question" : undefined;
  };
  let lastSweep = 0;
  function admit(sender: string, group: keyof typeof lineTimes, at: number): boolean {
    const line = lineTimes[group] = lineTimes[group].filter((x) => x > at - 60_000);
    if (at - lastSweep > 600_000) {
      lastSweep = at;
      for (const [k, v] of senders) if (!v.length || v.at(-1)! <= at - 3_600_000) senders.delete(k);
      for (const [k, v] of floodNoted) if (v <= at - FLOOD_NOTE_MS) floodNoted.delete(k);
      for (const [k, v] of keptNoted) if (v <= at - KEPT_NOTE_MS) keptNoted.delete(k);
      for (const [k, v] of asking) if (v <= at - QUESTION_MS) asking.delete(k);
    }
    const mine = (senders.get(sender) ?? []).filter((x) => x > at - 3_600_000);
    const lastMinute = mine.filter((x) => x > at - 60_000).length;
    if (line.length >= caps.line || lastMinute >= caps.sender || mine.length >= caps.senderHour) { senders.set(sender, mine); return false; }
    mine.push(at);
    senders.set(sender, mine);
    line.push(at);
    return true;
  }
  function floodNote(chat: string, at: number) {
    if ((floodNoted.get(chat) ?? -Infinity) > at - FLOOD_NOTE_MS) return;
    floodNoted.set(chat, at);
    void delivery.sendText(chat, "You're sending messages faster than I can read them. I skipped some; send your request again in a minute.").catch(() => {});
  }

  let recovered = false;
  /** Once, before the first turn: tells the people whose turn the last run did not finish, and sends what it had written. */
  function recover(): void {
    if (recovered) return;
    recovered = true;
    for (const chat of inbox.interrupted()) void delivery.sendText(chat, RESTARTED, { queued: () => inbox.dropStarted(chat) }).catch(() => {});
    retry();
  }

  /** Reads every chat with waiting messages; resolves when they are all picked up. */
  async function drain(): Promise<void> {
    if (stop.signal.aborted) return;
    try {
      recover();
      for (const { chat, since, vision } of inbox.due(WAKES)) {
        const account = routeOf(chat)?.account;
        const talking = vision ? midTalk(chat) : undefined;
        if (talking === "question" && !heldBack.has(chat)) heldBack.set(chat, now());
        if (talking === "turn" || (talking && now() - heldBack.get(chat)! < QUESTION_MS)) { inbox.wake(chat, now() + LATE_LOOK_MS, true); continue; }
        if (vision) heldBack.delete(chat);
        inbox.wake(chat, account ? o.ready?.(account, since, vision) : undefined, vision);
      }
      if (Math.abs(now() - emptied) > LOG_MS) emptyLog();
      await Promise.all(inbox.chats().map(pick));
    } catch { if (!stop.signal.aborted) log("public_imessage_inbox_unavailable"); }
  }

  // Unsent parts and delivery look-ups go on apart from each other and from the inbox: a slow one delays nothing else.
  const oneAtATime = (work: () => Promise<unknown>, failed: string) => {
    let going = false;
    return () => {
      if (going) return;
      going = true;
      void work().catch(() => { if (!stop.signal.aborted) log(failed); }).finally(() => { going = false; });
    };
  };
  const retry = oneAtATime(() => delivery.retryPending(), "public_imessage_retry_unavailable");
  const confirm = oneAtATime(() => delivery.confirmRecent(60), "public_imessage_confirm_unavailable");
  let ticks = 0;
  const timer = setInterval(() => {
    void drain();
    if (++ticks % 3 === 0) retry();
    if (ticks % 15 === 0) confirm();
  }, 2000);
  timer.unref?.();
  const first = setTimeout(() => void drain(), 100); // what the last run left does not wait for a new message
  first.unref?.();

  return {
    /** The signed webhook (POST /photon/public-webhook). 400 unsigned/invalid, 204 otherwise. */
    ingest(bytes: Buffer, headers: IncomingHttpHeaders): number {
      const event = verify(bytes, headers);
      if (event.status === "invalid") return 400;
      if (event.status !== "message") return 204;
      const { spaceId, senderPhone, lineId, linePhone } = event.binding;
      const at = now();
      const chat = digest([o.projectId, spaceId, senderPhone]);
      const route = routeOf(chat);
      // Reading a reply and a delivery Photon repeats are not messages: neither may use up the caps (E-1161).
      if (event.content.type === "message.read") {
        if (route && event.parentMessageId) outbox.markRead(event.parentMessageId, chat);
        return 204;
      }
      if (inbox.seen(chat, event.eventId, event.messageId)) return 204;
      if (!admit(digest([o.projectId, senderPhone]), route ? "known" : "stranger", at)) {
        log("public_imessage_inbound_capped");
        if (route) floodNote(chat, at);
        return 204; // dropped on purpose: a non-2xx answer would only make Photon send it again
      }
      const text = event.content.type === "text" ? event.content.text : undefined;
      const account = o.accountFor({ phone: senderPhone, line: lineId, linePhone, spaceId, ...(text !== undefined ? { text } : {}) });
      if (!account) return 204; // not ours to answer: ignored, nothing sent
      if (text !== undefined && o.take?.(account, text)) return 204; // the iPhone answered: a turn may be waiting for it now
      recover(); // before this message can be mistaken for one of the last run's
      inbox.record(chat, event.eventId, event.messageId, {
        chat, messageId: event.messageId, content: event.content,
        ...(event.parentMessageId ? { parentMessageId: event.parentMessageId } : {}),
      }, () => upsertRoute(chat, spaceId, lineId, account, linePhone));
      newest.set(chat, event.messageId);
      void signals.markRead(spaceId, lineId, event.messageId);
      void pick(chat);
      return 204;
    },
    kick: drain,
    outbox,
    /** Hands over held messages and waits for running turns (tests, shutdown). */
    async idle() {
      const busy = () => [...talks].some(([chat, t]) => t.picking || t.queued || t.run || t.batch || aggregator.holding(chat));
      for (let i = 0; i < 500; i++) {
        aggregator.flushAll();
        if (!busy()) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await new Promise((r) => setTimeout(r, 10));
    },
    /** A message IMPEX starts for this account (a due reminder): sent only to that account's own chat. False when the
     *  account has no chat on this line (the shared line cannot text first). */
    async deliver(account: string, text: string, d: Delivered = {}): Promise<boolean> {
      const chat = chatOf(account);
      if (!chat) return false;
      if (text) {
        const states = await delivery.sendText(chat, text, { origin: d.origin ?? "proactive-" + digest([text, now()]).slice(0, 16), ...(d.exact ? { exact: true } : {}) });
        if (d.exact && states.includes("failed")) return false;
      }
      return d.files?.length ? sendFiles(chat, d.files, stop.signal) : true;
    },
    /** One exact text of the account's own app into its chat (ADR-0519): what Photon said of each part. Undefined: no chat here. The same origin and words are never sent twice. */
    async sendFrom(account: string, text: string, origin: string): Promise<DeliveryState[] | undefined> {
      const chat = chatOf(account);
      // Exact, so that nothing is read as Markdown; but an app's words are not the line's own, so they never start the iPhone shortcut (E-1507, E-2884).
      return chat ? delivery.sendText(chat, hideCode(text), { origin, exact: true }) : undefined;
    },
    /** What is known now of a text sent with `sendFrom`. */
    statesOf(account: string, origin: string): DeliveryState[] | undefined {
      const chat = chatOf(account), states = chat ? outbox.statesOf(chat, origin) : [];
      return states.length ? states : undefined;
    },
    /** Sets or clears this account's chat background; false when Photon refused it. */
    async background(account: string, choice: BackgroundChoice): Promise<boolean> {
      const route = routeOf(chatOf(account) ?? "");
      return route ? signals.background(route.space, route.line, choice) : false;
    },
    /** The account's chat as a live call sees it (ADR-0345): a spoken sentence is a turn of the same conversation, one at a
     *  time with the typed ones. Speech runs no command: a misheard word may stop a turn, nothing more. */
    callLine(account: string): CallLine | undefined {
      if (!chatOf(account)) return undefined;
      return {
        chat: () => chatOf(account),
        attachCall(chat, sink) { if (sink) sinks.set(chat, sink); else sinks.delete(chat); },
        async sendText(chat, text) { await delivery.sendText(chat, text); },
        onSpoken(chat, said, { barge }) {
          const t = talkOf(chat), text = said.trim().replace(/^\/+/, "");
          if (isStopInstruction(text, barge || !t.run)) { // with nothing to stop, "cancel that" is about the conversation (E-1444)
            const { run } = t;
            if (!barge && run) { run.settle(); run.control.abort(); }
            sinks.get(chat)?.say(!barge && run ? "Stopped." : "Okay.", "command");
            return "command";
          }
          const batch = t.batch ??= { texts: [], parts: [], since: Date.now() };
          batch.texts.push(text);
          batch.spoken = true;
          begin(chat, t);
          return t.run ? "added" : "task";
        },
      };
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
      const chats = chatsOf(account);
      for (const chat of chats) {
        const t = talks.get(chat);
        if (t) {
          talks.delete(chat);
          reset(t);
          aggregator.push(chat, "/stop"); // drops what it was still collecting; the chat has no route, so nothing is said
          t.run?.settle();
          t.run?.control.abort();
        }
        outbox.together(() => {
          for (const table of ["photon_inbox", "photon_outbox", "public_imessage_routes", "public_imessage_cards"]) db.prepare(`DELETE FROM ${table} WHERE chat = ?`).run(chat);
        });
        newest.delete(chat);
        keptNoted.delete(chat);
        keptLast.delete(chat);
        asking.delete(chat);
        heldBack.delete(chat);
        sinks.delete(chat);
      }
      if (chats.length) emptyLog();
      return chats.length;
    },
    /** The person had IMPEX forget something: the notes of what it sent go too where they say it, and the answer to this message leaves none (E-1784). */
    forgot(account: string, says: (text: string) => boolean): void {
      for (const chat of chatsOf(account)) {
        const run = talks.get(chat)?.run;
        if (run) run.forgot = true;
        outbox.forget(chat, says);
      }
      emptyLog();
    },
    close() { clearInterval(timer); clearTimeout(first); stop.abort(); db.close(); },
    /** For a status page: counts only, no content. `kept`: messages waiting for a free model. */
    stats() { return { outbox: outbox.counts(), running: [...talks.values()].filter((t) => t.run).length, waiting: places.waiting(), kept: inbox.held() }; },
  };
}
