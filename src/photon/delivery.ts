// How a reply reaches iMessage (ADR-0145): rendered to plain text, written to the outbound ledger, then sent with the
// ledger's stable key. Parts whose outcome is unknown are resent later with the same key by `retryPending`; parts Photon
// accepted are looked up by `confirmRecent` to learn whether they were delivered. Nothing here re-runs a task.
import { randomUUID } from "node:crypto";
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
}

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

  return {
    /**
     * Sends one whole reply. Each call is its own origin: the ledger's own retries reuse the stored key, so a reply is
     * never sent twice; a reply the hub sends again is a new reply. Throws only when Photon refused a part.
     */
    async sendText(chat: string, text: string, opts: { origin?: string; replyTo?: string; exact?: boolean } = {}): Promise<DeliveryState[]> {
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
      // A native inline reply: the first part answers the message it was asked in.
      if (opts.replyTo && contents[0]) contents[0] = { ...contents[0], replyTo: opts.replyTo };
      // Every part is written before the first is sent, so /stop (cancelQueued) reaches the parts not yet sent.
      const keys = contents.map((content, i) => outbox.enqueue(chat, origin, i, content).key);
      const states: DeliveryState[] = [];
      for (const key of keys) states.push(await deliver(chat, key));
      return states;
    },

    /** An already-uploaded attachment or voice note, tracked like text. */
    async sendAttachment(chat: string, type: "attachment" | "voice", attachmentId: string, replyTo?: string, label?: string): Promise<DeliveryState> {
      return deliver(chat, outbox.enqueue(chat, "file:" + randomUUID(), 0, { type, attachmentId, ...(replyTo ? { replyTo } : {}) }, label).key);
    },

    /** Resends parts left queued, interrupted or unknown, with their stored keys. Returns how many were tried. */
    async retryPending(minAgeMs = 0): Promise<number> {
      const rows = outbox.retryable(minAgeMs);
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
    async confirmRecent(): Promise<number> {
      if (!deps.lookup) return 0;
      let changed = 0;
      for (const row of outbox.unconfirmed()) {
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
