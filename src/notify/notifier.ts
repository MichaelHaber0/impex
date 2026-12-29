// The notifier (ADR-0020): how IMPEX reaches Michael on its own initiative. One call puts the message in the
// desktop inbox (always) and sends it through whatever is set up: the first configured channel that accepts it (Telegram, SMS, or email) and the local desktop notification.
// Interfaces register their channel when they start; nothing here knows how any of them works.
import type { ApprovalRequest } from "../brain/agent.ts";
import type { Logger } from "../shared/logger.ts";
import { taskHoldsPrivate } from "../models/private-data.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { defaultPriority, type Category, type ChannelRecord, type ChannelState, type Courier, type Entry, type Priority } from "./courier.ts";
import type { Inbox, InboxKind } from "./inbox.ts";
import type { Quiet } from "./quiet.ts";

/** What a channel may say about a message it took: its own state for it and an id to hear about it again by (ADR-0240). */
export interface ChannelReceipt { state?: ChannelState; ref?: string }

export interface Channel {
  name: string;
  /** Lower goes first. Telegram 10, SMS 30, email 40, chat window 90. */
  priority: number;
  /** "push" reaches Michael's phone or mailbox: one is enough. "local" is this PC: always told. */
  kind: "push" | "local";
  /** `key`: an id for this one message, the same on every retry, so a channel with its own ledger never sends it twice (ADR-0240). */
  send(text: string, opts: { title?: string; files?: string[]; key?: string }): Promise<void | ChannelReceipt>;
  /** Ask Michael yes or no here. Only a clear yes approves. */
  ask?: ((req: ApprovalRequest, context: string) => Promise<boolean>) | undefined;
  /** Takes urgent messages only now (his mailbox, ADR-0481). The others are not failed or tried again there: the IMPEX window has them. */
  urgentOnly?(): boolean;
}

export interface NotifyOptions {
  title?: string;
  kind?: InboxKind;
  session?: string;
  /** Files that go with the message (a goal's or a scheduled job's finished work). Only a channel that can carry files sends them; the rest send the text alone. */
  files?: string[];
  /** Can wait for the end of quiet hours (ADR-0223): a goal's progress, a scheduled job's result. Never a reminder, an alert or an approval. */
  deferrable?: boolean;
  /** Send through every channel, not only the first that works. */
  urgent?: boolean;
  /** Leave these channels out, e.g. ["telegram"]: Michael wants reminders in the IMPEX app, not Telegram (2026-11-25). */
  skipChannels?: string[];
  /** ADR-0240: what kind of thing this is, how much it matters, what makes it the same message again, and the mission it is about. */
  category?: Category;
  priority?: Priority;
  key?: string;
  missionId?: string;
  /** Made with his private business data (his mail, his calendar, a business). What a private task or conversation tells is so without it (E-1498). */
  private?: boolean;
}

export interface NotifyResult {
  /** Inbox id (0 when only delivered, not stored). */
  id: number;
  delivered: string[];
  failed: Array<{ channel: string; error: string }>;
  /** Not sent now, and why: "duplicate", "muted", "digest" (waits for a summary) or "retry" (no phone channel took it; tried again later). */
  skipped?: "duplicate" | "muted" | "digest" | "retry";
  /** The courier's record of it (ADR-0240). */
  entry?: string;
}

export interface Notifier {
  /** Store in the inbox and send through the channels. Never throws. */
  notify(text: string, opts?: NotifyOptions): Promise<NotifyResult>;
  /** Send through the channels only (the caller already stored it). Never throws. */
  deliver(text: string, opts?: NotifyOptions): Promise<NotifyResult>;
  /** Ask Michael to approve an action taken while he is not in a conversation. No channel that can ask: declined. */
  ask(req: ApprovalRequest, context: string): Promise<boolean>;
  /** Returns a function that removes the channel again. */
  addChannel(c: Channel): () => void;
  channels(): string[];
  /** A phone or mail channel that can ask Michael a question is set up. */
  canAsk(): boolean;
  /** Sends what quiet hours held back as one summary, once the quiet is over. Returns how many items it covered. */
  flushHeld(): Promise<number>;
  /** How many background texts quiet hours are holding now. */
  heldCount(): number;
  /** The courier: history, preferences, summaries (ADR-0240). Absent in a notifier made without one. */
  courier?: Courier;
  /** For a short reply from Michael: the note that ties it to the mission of the notification it answers, or undefined. */
  followUp(text: string, repliedTo?: readonly string[]): string | undefined;
}

interface Held { title?: string; text: string; files?: string[]; at: string; entry?: string; private?: true }
const MAX_HELD = 40;

export interface NotifierOptions {
  inbox: Inbox;
  logger: Logger;
  quiet?: Quiet;
  heldFile?: string;
  now?: () => number;
  courier?: Courier;
  /** Whether this conversation holds his private business data. */
  sessionIsPrivate?: (id: string) => boolean;
  /** Told the words of every private alert, so that a quote of one and its spoken form are recognised. */
  onPrivate?: (text: string) => void;
}

export function createNotifier(opts: NotifierOptions): Notifier {
  let list: Channel[] = [];
  const now = opts.now ?? Date.now;
  const privateMark = (o: NotifyOptions): { private?: true } =>
    (o.private || taskHoldsPrivate() || (o.session !== undefined && opts.sessionIsPrivate?.(o.session)) ? { private: true } : {});
  const heldStore = opts.heldFile ? jsonFile<{ items: Held[] }>(opts.heldFile, {
    parse: (data) => { const d = objectOf(data).items; return { items: Array.isArray(d) ? d.filter((x): x is Held => !!x && typeof x.text === "string").slice(-MAX_HELD) : [] }; },
    empty: () => ({ items: [] }), holds: "held notifications",
  }) : undefined;
  let heldMemory: Held[] = [];
  const readHeld = () => heldStore?.read().items ?? heldMemory;
  const writeHeld = (items: Held[]) => { if (heldStore) { try { heldStore.write({ items }); } catch { /* the inbox has every one of them */ } } else heldMemory = items; };
  const ordered = () => [...list].sort((a, b) => a.priority - b.priority);

  /** One pass over the channels. `have`: channels that already took this message (a retry never tells them twice). */
  async function sendThrough(text: string, o: NotifyOptions, have: ReadonlySet<string> = new Set()): Promise<{ delivered: ChannelRecord[]; failed: Array<{ channel: string; error: string }>; pushExpected: boolean }> {
    const delivered: ChannelRecord[] = [];
    const failed: Array<{ channel: string; error: string }> = [];
    let pushed = [...have].some((n) => list.find((c) => c.name === n)?.kind === "push");
    let pushExpected = false;
    for (const c of ordered()) {
      if (o.skipChannels?.includes(c.name) || have.has(c.name) || (!o.urgent && c.urgentOnly?.())) continue;
      if (c.kind === "push") pushExpected = true;
      if (c.kind === "push" && pushed && !o.urgent) continue;
      try {
        const receipt = await c.send(text, { ...(o.title ? { title: o.title } : {}), ...(o.files?.length ? { files: o.files } : {}), ...(o.key ? { key: o.key } : {}) });
        delivered.push({ name: c.name, state: (receipt && receipt.state) || "accepted", at: new Date(now()).toISOString(), ...(receipt && receipt.ref ? { ref: receipt.ref } : {}) });
        if (c.kind === "push") pushed = true;
      } catch (e) {
        const error = opts.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
        failed.push({ channel: c.name, error });
        opts.logger.warn("notify_failed", { channel: c.name, detail: error });
      }
    }
    return { delivered, failed, pushExpected };
  }

  const courier = opts.courier;
  // The courier's retries and its summaries go out through the same channels as everything else.
  courier?.resume(async (entry: Entry) => {
    const p = entry.payload;
    if (!p) return { delivered: [], failed: [], pushExpected: false };
    return sendThrough(p.text, { ...(p.title ? { title: p.title } : {}), ...(p.files ? { files: p.files } : {}), ...(p.skip ? { skipChannels: p.skip } : {}), ...(p.urgent ? { urgent: true } : {}), key: entry.id },
      new Set(entry.channels.filter((c) => c.state !== "failed").map((c) => c.name)));
  });
  courier?.onSummary(async (kind, s) => {
    const title = kind === "daily" ? "Daily summary" : kind === "weekly" ? "Weekly summary" : "While things were busy";
    const r = await deliver(s.text, { title, category: "summary", priority: "normal", key: `summary:${kind}:${new Date(now()).toISOString().slice(0, kind === "weekly" ? 10 : 13)}`, private: s.private });
    // No channel takes it now (mail is for urgent things, ADR-0481): then the IMPEX window has it.
    if (!r.delivered.length && !r.failed.length && !r.skipped) try { opts.inbox.add({ kind: "message", title, text: s.text, ...(s.private ? { private: true as const } : {}) }); } catch (e) { opts.logger.error("inbox_failed", { detail: e instanceof Error ? e.message : String(e) }); return; }
    if (!r.failed.length || r.delivered.length) courier.summarized(s.ids);
  });

  async function deliver(text: string, o: NotifyOptions = {}): Promise<NotifyResult> {
    const result: NotifyResult = { id: 0, delivered: [], failed: [] };
    const mark = privateMark(o);
    if (mark.private) try { opts.onPrivate?.(`${o.title ?? ""}\n${text}`); } catch (e) { opts.logger.warn("private_words_failed", { detail: e instanceof Error ? e.message : String(e) }); }
    const quiet = Boolean(o.deferrable && !o.urgent && opts.quiet?.isQuiet(now()));
    const admission = courier?.admit({
      text, ...(o.title ? { title: o.title } : {}), ...(o.category ? { category: o.category } : {}), ...(o.priority ? { priority: o.priority } : {}), ...(o.key ? { key: o.key } : {}),
      ...(o.missionId ? { missionId: o.missionId } : {}), ...(o.session ? { session: o.session } : {}), ...(o.files?.length ? { files: o.files } : {}),
      ...(o.deferrable ? { deferrable: true } : {}), ...(o.urgent ? { urgent: true } : {}), ...(o.skipChannels?.length ? { skipChannels: o.skipChannels } : {}), ...mark,
    }, { quiet });
    if (admission) result.entry = admission.entry.id;
    const priority = admission?.entry.priority ?? o.priority ?? defaultPriority(o);
    if (admission?.action === "drop") {
      result.skipped = admission.entry.outcome === "duplicate" ? "duplicate" : admission.entry.outcome === "muted" ? "muted" : "digest";
      return result;
    }
    if (admission?.action === "hold" || (!admission && quiet)) {
      // Quiet hours: kept (the inbox already has it) and sent as part of one summary when they end.
      writeHeld([...readHeld(), { ...(o.title ? { title: o.title } : {}), text, ...(o.files?.length ? { files: o.files } : {}), at: new Date(now()).toISOString(), ...(admission ? { entry: admission.entry.id } : {}), ...mark }].slice(-MAX_HELD));
      result.delivered.push("held");
      return result;
    }
    const r = await sendThrough(text, { ...o, urgent: o.urgent || priority === "urgent", ...(admission ? { key: admission.entry.id } : {}) });
    result.delivered.push(...r.delivered.map((d) => d.name));
    result.failed.push(...r.failed);
    if (admission) {
      const outcome = courier!.settle(admission.entry.id, r);
      if (outcome === "pending") result.skipped = "retry";
    }
    return result;
  }

  return {
    deliver,
    async notify(text, o = {}) {
      let id = 0;
      try {
        id = opts.inbox.add({ kind: o.kind ?? "message", text, ...(o.title ? { title: o.title } : {}), ...(o.session ? { session: o.session } : {}), ...privateMark(o) }).id;
      } catch (e) {
        opts.logger.error("inbox_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
      const r = await deliver(text, o);
      opts.logger.info("notified", { id, channels: r.delivered });
      return { ...r, id, delivered: id ? ["inbox", ...r.delivered] : r.delivered };
    },
    async ask(req, context) {
      const c = ordered().find((x) => x.ask);
      if (!c?.ask) { req.unanswered = "silence"; return false; }
      req.context ??= context; // he is not in the conversation that asks: the question says what it is for
      try {
        return await c.ask(req, context);
      } catch (e) {
        opts.logger.warn("ask_failed", { channel: c.name, detail: opts.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300) });
        req.unanswered = "silence"; // the question never reached him
        return false;
      }
    },
    addChannel(c) {
      list = [...list.filter((x) => x.name !== c.name), c];
      return () => {
        list = list.filter((x) => x !== c);
      };
    },
    heldCount: () => readHeld().length,
    async flushHeld() {
      const items = readHeld();
      if (!items.length || opts.quiet?.isQuiet(now())) return 0;
      writeHeld([]);
      const files = [...new Set(items.flatMap((i) => i.files ?? []))].slice(0, 5);
      const one = items.length === 1 ? items[0]! : undefined;
      const text = one ? one.text : `While you were resting (${items.length} updates):\n` +
        items.slice(-8).map((i) => `- ${(i.title ?? i.text).replace(/\s+/g, " ").slice(0, 110)}`).join("\n") + (items.length > 8 ? `\n(and ${items.length - 8} earlier ones, in the IMPEX window)` : "");
      const sent = await deliver(text, { title: one?.title ?? "Overnight summary", category: "summary", key: `quiet-end:${items[0]!.at}:${items.length}`, ...(files.length ? { files } : {}), private: items.some((i) => i.private) });
      courier?.releaseHeld(items.flatMap((i) => (i.entry ? [i.entry] : [])), new Date(now()).toISOString());
      void sent;
      return items.length;
    },
    channels: () => ordered().map((c) => c.name),
    canAsk: () => list.some((c) => c.ask),
    ...(courier ? { courier } : {}),
    followUp: (text: string, repliedTo?: readonly string[]) => courier?.followUp(text, repliedTo),
  };
}
