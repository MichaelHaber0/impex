// How a reply reaches iMessage (ADR-0145): rendered to plain text, written to the outbound ledger, then sent with the
// ledger's stable key. Parts whose outcome is unknown are resent later with the same key by `retryPending`; parts Photon
// accepted are looked up by `confirmRecent` to learn whether they were delivered. Nothing here re-runs a task.
import { randomUUID } from "node:crypto";
import { hideCode } from "../iphone/jobs.ts";
import { renderReply } from "./render.ts";
import type { DeliveryState, OutboundContent, PhotonOutbox, SubmitResult } from "./outbox.ts";

export interface PhotonDeliveryDeps {
  outbox: PhotonOutbox;
  /** One Photon send for a chat, with the ledger's Idempotency-Key. */
  submit: (chat: string, content: OutboundContent, idempotencyKey: string) => Promise<SubmitResult>;
  /** Uploads a file IMPEX wrote and returns Photon's attachment id. */
  uploadText: (chat: string, name: string, text: string) => Promise<string>;
  /** Photon's current state of a sent message (getMessage). */
  lookup?: (chat: string, providerId: string) => Promise<SubmitResult>;
  warn: (event: string, data?: Record<string, unknown>) => void;
  /**
   * The public line's way of sending (E-1168): each conversation's parts go out one after another in the order they were
   * written, and a part whose outcome is unknown is tried again within seconds, before the parts after it. `retryAt` is
   * the wait after the 1st, 2nd, ... attempt (the last one repeats); `holdMs` is how long a stuck part may hold back the
   * later ones. Absent (the owner's line): parts are sent as they come and `retryPending` picks up the rest.
   */
  ordered?: { retryMs?: readonly number[]; holdMs?: number };
}

/** Waits after each attempt whose outcome is unknown: quick at first (one lost request), then slower (Photon is down). */
const RETRY_MS = [1_000, 3_000, 8_000, 15_000, 30_000, 60_000, 120_000, 300_000] as const;
/** A wait this short is sat out by the sender itself; a longer one is left to the next `retryPending`. */
const WAIT_HERE_MS = 10_000;

/** The first words of a delivery notice: such a part is never reported itself (a notice that is stuck must not make another notice). */
export const UNDELIVERED_NOTICE = "iMessage delivery problem:";

export function createPhotonDelivery(deps: PhotonDeliveryDeps) {
  const { outbox } = deps;
  async function deliver(chat: string, key: string): Promise<DeliveryState> {
    // A part cancelled by /stop while earlier parts were sending is settled as "cancelled" and not sent.
    const state = await outbox.deliver(key, (c, k) => deps.submit(chat, c, k));
    if (state === "unknown") deps.warn("photon_send_unknown");
    if (state === "failed") throw new Error("iMessage did not accept the message.");
    return state;
  }

  // Ordered sending: one sender per chat; a second call joins the one that is running.
  const retryMs = deps.ordered?.retryMs ?? RETRY_MS, holdMs = deps.ordered?.holdMs ?? 120_000;
  const wait = (attempts: number) => attempts === 0 ? 0 : retryMs[Math.min(attempts, retryMs.length) - 1]!;
  const sending = new Map<string, { done: Promise<void>; again: boolean }>();
  function flush(chat: string): Promise<void> {
    const active = sending.get(chat);
    if (active) { active.again = true; return active.done; } // parts written just now are seen before it ends
    const mine = { done: Promise.resolve(), again: false };
    sending.set(chat, mine);
    mine.done = (async () => {
      try { do { mine.again = false; await sendInOrder(chat); } while (mine.again); }
      finally { sending.delete(chat); }
    })();
    return mine.done;
  }
  async function sendInOrder(chat: string): Promise<void> {
    let due: string | undefined; // the part whose wait was just sat out
    for (;;) {
      const at = outbox.now();
      let next: string | undefined, sleep: { key: string; ms: number } | undefined;
      for (const row of outbox.pending(chat)) {
        const left = row.key === due ? 0 : row.updatedAt + wait(row.attempts) - at;
        if (row.attempts === 0 || left <= 0) { next = row.key; break; }
        if (at - row.createdAt >= holdMs) continue; // stuck for too long: the parts after it no longer wait
        sleep = { key: row.key, ms: left };
        break;
      }
      due = undefined;
      if (next) {
        if (await outbox.deliver(next, (c, k) => deps.submit(chat, c, k)) === "unknown") deps.warn("photon_send_unknown");
        continue;
      }
      if (!sleep || sleep.ms > WAIT_HERE_MS) return;
      await new Promise((resolve) => setTimeout(resolve, sleep.ms).unref?.());
      due = sleep.key;
    }
  }
  /** Sends the chat's parts and reports these ones; throws, like `deliver`, when Photon refused one of them. */
  async function flushFor(chat: string, keys: readonly string[]): Promise<DeliveryState[]> {
    await flush(chat);
    const states = keys.map((key) => outbox.get(key)?.state ?? "cancelled"); // gone: the account was deleted meanwhile
    if (states.includes("failed")) throw new Error("iMessage did not accept the message.");
    return states;
  }

  return {
    /**
     * Sends one whole reply. Each call is its own origin: the ledger's own retries reuse the stored key, so a reply is
     * never sent twice; a reply the hub sends again is a new reply. Throws only when Photon refused a part.
     * `queued` runs in the same transaction that writes the parts (ordered lines with their own connection): what the
     * reply answers is then done exactly when the reply is safely written, whatever is killed when.
     */
    async sendText(chat: string, text: string, opts: { origin?: string; replyTo?: string; exact?: boolean; queued?: () => void } = {}): Promise<DeliveryState[]> {
      const origin = opts.origin ?? "reply:" + randomUUID();
      // `exact`: lines a shortcut on the phone reads (ADR-0316); nothing in them is Markdown.
      let rendered: ReturnType<typeof renderReply> = opts.exact ? { messages: [text] } : renderReply(text);
      const contents: OutboundContent[] = [];
      if (rendered.file) {
        // Upload first: the opening says the full reply is attached, so it is only sent once the file exists.
        try {
          const attachmentId = await deps.uploadText(chat, rendered.file.name, rendered.file.text);
          contents.push(...rendered.messages.map((m) => ({ type: "text", format: "plain", text: m }) as const), { type: "attachment", attachmentId });
        } catch {
          deps.warn("photon_upload_failed");
          rendered = renderReply(text, { maxMessages: Number.MAX_SAFE_INTEGER });
        }
      }
      if (!contents.length) contents.push(...rendered.messages.map((m) => ({ type: "text", format: "plain", text: m }) as const));
      // Words that would start a shortcut on the phone go out only in `exact` texts, never in a reply a model wrote (E-1507).
      if (!opts.exact) for (const c of contents) if (c.type === "text") c.text = hideCode(c.text);
      // A native inline reply: the first part answers the message it was asked in.
      if (opts.replyTo && contents[0]) contents[0] = { ...contents[0], replyTo: opts.replyTo };
      // Every part is written before the first is sent, so /stop (cancelQueued) reaches the parts not yet sent.
      const keys = outbox.together(() => {
        opts.queued?.();
        return contents.map((content, i) => outbox.enqueue(chat, origin, i, content).key);
      });
      if (deps.ordered) return flushFor(chat, keys);
      const states: DeliveryState[] = [];
      for (const key of keys) states.push(await deliver(chat, key));
      return states;
    },

    /** An already-uploaded attachment or voice note, tracked like text. */
    async sendAttachment(chat: string, type: "attachment" | "voice", attachmentId: string, replyTo?: string, label?: string): Promise<DeliveryState> {
      const { key } = outbox.enqueue(chat, "file:" + randomUUID(), 0, { type, attachmentId, ...(replyTo ? { replyTo } : {}) }, label);
      return deps.ordered ? (await flushFor(chat, [key]))[0]! : deliver(chat, key);
    },

    /** Resends parts left queued, interrupted or unknown, with their stored keys. Returns how many were tried. */
    async retryPending(minAgeMs = 0): Promise<number> {
      const rows = outbox.retryable(minAgeMs);
      if (deps.ordered) {
        // Each chat in its own order, a few chats at a time.
        const chats = [...new Set(rows.map((r) => r.chat))].filter((c) => !sending.has(c));
        await Promise.all(Array.from({ length: 8 }, async () => { for (let c = chats.shift(); c !== undefined; c = chats.shift()) await flush(c); }));
        return rows.length;
      }
      for (const row of rows) {
        try { await outbox.deliver(row.key, (c, key) => deps.submit(row.chat, c, key)); }
        catch { deps.warn("photon_retry_failed"); }
      }
      return rows.length;
    },

    /**
     * E-356: tells the owner, once, about replies Photon took (202 "dispatched") that still have not reached the phone
     * after `afterMs`, or that it later reported failed. The notice goes through `notify` (the owner's other channels,
     * the dashboard), never as a resend: the reply is not sent again, and a notice about a notice is never made.
     * Returns how many parts were reported.
     */
    async noticeUndelivered(notify: (text: string) => Promise<void>, afterMs = 10 * 60_000): Promise<number> {
      const rows = outbox.undelivered(afterMs).filter((r) => !r.preview.startsWith(UNDELIVERED_NOTICE));
      for (const row of outbox.undelivered(afterMs).filter((r) => r.preview.startsWith(UNDELIVERED_NOTICE))) outbox.markTold(row.key);
      const fresh: typeof rows = [];
      for (const row of rows) {
        // One last look: Photon may have delivered it since the last confirm.
        if (deps.lookup && (row.state === "dispatched" || row.state === "accepted")) {
          try {
            const result = await deps.lookup(row.chat, row.providerId!);
            if (result.status === "delivered" || result.status === "failed") outbox.mark(row.key, result.status, result.failureCode ? { failure: result.failureCode } : {});
            if (result.status === "delivered") { outbox.markTold(row.key); continue; }
          } catch { /* still unconfirmed: report it */ }
        }
        fresh.push(row);
      }
      if (!fresh.length) return 0;
      const first = fresh[0]!.preview.slice(0, 60);
      const lines = fresh.length === 1 ? `one reply ("${first}") was handed to Photon but never reached the phone`
        : `${fresh.length} replies (the first: "${first}") were handed to Photon but never reached the phone`;
      try { await notify(`${UNDELIVERED_NOTICE} ${lines}. IMPEX did not resend it; ask again if you still need it.`); }
      catch { deps.warn("photon_undelivered_notice_failed"); return 0; } // not marked: tried again on the next tick
      for (const row of fresh) outbox.markTold(row.key);
      deps.warn("photon_undelivered", { parts: fresh.length });
      return fresh.length;
    },

    /** Asks Photon about recently accepted parts once; records delivered or failed when Photon reports it. */
    async confirmRecent(limit?: number): Promise<number> {
      if (!deps.lookup) return 0;
      let changed = 0;
      for (const row of outbox.unconfirmed(undefined, limit)) {
        try {
          const result = await deps.lookup(row.chat, row.providerId!);
          if (result.status === "delivered" || result.status === "failed") {
            outbox.mark(row.key, result.status, result.failureCode ? { failure: result.failureCode } : {});
            changed++;
          }
        } catch { /* Looking up is optional; the part keeps its last known state. */ }
      }
      return changed;
    },
  };
}
