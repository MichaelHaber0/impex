// The notifier (ADR-0020): how IMPEX reaches Michael on its own initiative. One call puts the message in the
// desktop inbox (always) and sends it through whatever is set up: the first configured channel that accepts it (Telegram, SMS, or email) and the local desktop notification.
// Interfaces register their channel when they start; nothing here knows how any of them works.
import type { ApprovalRequest } from "../brain/agent.ts";
import type { Logger } from "../shared/logger.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { Inbox, InboxKind } from "./inbox.ts";
import type { Quiet } from "./quiet.ts";

export interface Channel {
  name: string;
  /** Lower goes first. Telegram 10, SMS 30, email 40, chat window 90. */
  priority: number;
  /** "push" reaches Michael's phone or mailbox: one is enough. "local" is this PC: always told. */
  kind: "push" | "local";
  send(text: string, opts: { title?: string; files?: string[] }): Promise<void>;
  /** Ask Michael yes or no here. Only a clear yes approves. */
  ask?(req: ApprovalRequest, context: string): Promise<boolean>;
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
}

export interface NotifyResult {
  /** Inbox id (0 when only delivered, not stored). */
  id: number;
  delivered: string[];
  failed: Array<{ channel: string; error: string }>;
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
}

interface Held { title?: string; text: string; files?: string[]; at: string }
const MAX_HELD = 40;

export function createNotifier(opts: { inbox: Inbox; logger: Logger; quiet?: Quiet; heldFile?: string; now?: () => number }): Notifier {
  let list: Channel[] = [];
  const now = opts.now ?? Date.now;
  const heldStore = opts.heldFile ? jsonFile<{ items: Held[] }>(opts.heldFile, {
    parse: (data) => { const d = objectOf(data).items; return { items: Array.isArray(d) ? d.filter((x): x is Held => !!x && typeof x.text === "string").slice(-MAX_HELD) : [] }; },
    empty: () => ({ items: [] }), holds: "held notifications",
  }) : undefined;
  let heldMemory: Held[] = [];
  const readHeld = () => heldStore?.read().items ?? heldMemory;
  const writeHeld = (items: Held[]) => { if (heldStore) { try { heldStore.write({ items }); } catch { /* the inbox has every one of them */ } } else heldMemory = items; };
  const ordered = () => [...list].sort((a, b) => a.priority - b.priority);

  async function deliver(text: string, o: NotifyOptions = {}): Promise<NotifyResult> {
    const result: NotifyResult = { id: 0, delivered: [], failed: [] };
    if (o.deferrable && !o.urgent && opts.quiet?.isQuiet(now())) {
      // Quiet hours: kept (the inbox already has it) and sent as part of one summary when they end.
      writeHeld([...readHeld(), { ...(o.title ? { title: o.title } : {}), text, ...(o.files?.length ? { files: o.files } : {}), at: new Date(now()).toISOString() }].slice(-MAX_HELD));
      result.delivered.push("held");
      return result;
    }
    let pushed = false;
    for (const c of ordered()) {
      if (o.skipChannels?.includes(c.name)) continue;
      if (c.kind === "push" && pushed && !o.urgent) continue;
      try {
        await c.send(text, { ...(o.title ? { title: o.title } : {}), ...(o.files?.length ? { files: o.files } : {}) });
        result.delivered.push(c.name);
        if (c.kind === "push") pushed = true;
      } catch (e) {
        const error = opts.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
        result.failed.push({ channel: c.name, error });
        opts.logger.warn("notify_failed", { channel: c.name, detail: error });
      }
    }
    return result;
  }

  return {
    deliver,
    async notify(text, o = {}) {
      let id = 0;
      try {
        id = opts.inbox.add({ kind: o.kind ?? "message", text, ...(o.title ? { title: o.title } : {}), ...(o.session ? { session: o.session } : {}) }).id;
      } catch (e) {
        opts.logger.error("inbox_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
      const r = await deliver(text, o);
      opts.logger.info("notified", { id, channels: r.delivered });
      return { ...r, id, delivered: id ? ["inbox", ...r.delivered] : r.delivered };
    },
    async ask(req, context) {
      const c = ordered().find((x) => x.ask);
      if (!c?.ask) return false;
      try {
        return await c.ask(req, context);
      } catch (e) {
        opts.logger.warn("ask_failed", { channel: c.name, detail: opts.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300) });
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
      await deliver(text, { title: one?.title ?? "Overnight summary", ...(files.length ? { files } : {}) });
      return items.length;
    },
    channels: () => ordered().map((c) => c.name),
    canAsk: () => list.some((c) => c.ask),
  };
}
