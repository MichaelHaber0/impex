// How a reply reaches iMessage (ADR-0145): rendered to plain text, written to the outbound ledger, then sent with the
// ledger's stable key. Parts whose outcome is unknown are resent later with the same key by `retryPending`; parts Photon
// accepted are looked up by `confirmRecent` to learn whether they were delivered. Nothing here re-runs a task.
import { randomUUID } from "node:crypto";
import { hideCode } from "../iphone/jobs.ts";
import { renderReply } from "./render.ts";
import { stateFor, type DeliveryState, type OutboundContent, type OutboxRow, type PhotonOutbox, type SubmitResult } from "./outbox.ts";
import { localZone } from "../shared/local-time.ts";

export interface PhotonDeliveryDeps {
  outbox: PhotonOutbox;
  /** One Photon send for a chat, with the ledger's Idempotency-Key. */
  submit: (chat: string, content: OutboundContent, idempotencyKey: string) => Promise<SubmitResult>;
  /** Uploads a file IMPEX wrote and returns Photon's attachment id. */
  uploadText: (chat: string, name: string, text: string) => Promise<string>;
  /** Photon's current state of a sent message (getMessage). */
  lookup?: (chat: string, providerId: string) => Promise<SubmitResult>;
  /**
   * Asks Photon to take a message back; throws with Photon's `status` when it refuses. The look-up says when it is gone. With it, a
   * text that nobody confirms is sent once more (`takeBackLost`); absent: no text ever is.
   */
  takeBack?: (chat: string, providerId: string) => Promise<void>;
  /** When the person last wrote in this chat. */
  wroteAt?: (chat: string) => number | undefined;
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
/** A text is taken back between these two ages: nearly every confirmation comes within half a minute, and Photon can take a text back for two. */
const LOST_AFTER_MS = 60_000, TAKE_BACK_WITHIN_MS = 110_000;
/** The answers with which Photon refuses to take a text back. After any other error it may have done it. */
const REFUSED = new Set<unknown>([400, 401, 403, 404, 409, 410, 422]);
/** Photon's own word that it has no such message. A 404 from something in front of Photon does not carry it and says nothing. */
const noSuchMessage = (error: unknown) => (error as { body?: { code?: unknown } | null } | null)?.body?.code === "MESSAGE_NOT_FOUND";

/** How every delivery notice begins (its title, which the channel sends before the text). Such a part is never reported itself: a stuck notice makes no other notice. */
const NOTICE = "iMessage delivery:";
/** `failed`: at least one text is known not to have arrived. `elsewhere`: the line may not work, so not by a text on it. */
export interface DeliveryNotice { title: string; text: string; failed: boolean; elsewhere: boolean }
type Unsure = OutboxRow & { preview: string };
const HOUR = 60 * 60_000, DAY = 24 * HOUR;
/** This many texts are named in one notice; the rest is a number. */
const NAMED = 5;

/** The words of a notice. Without a confirmation nobody knows whether a text arrived, so that is what it says. `deadSince`: nothing arrived since then. */
function notice(rows: readonly Unsure[], deadSince: number | undefined, now: number): Omit<DeliveryNotice, "elsewhere"> {
  const time = (at: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: localZone(), ...o }).format(at);
  const day = (at: number) => time(at, { dateStyle: "short" });
  const when = (at: number) => time(at, { hour: "numeric", minute: "2-digit", ...(day(at) === day(now) ? {} : { weekday: "short" }) });
  const list = (some: readonly Unsure[]) => [
    ...some.slice(0, NAMED).map((r) => `- ${when(r.createdAt)}: "${r.preview.length > 100 ? r.preview.slice(0, 99) + "…" : r.preview}"${r.state === "failed" && r.failure ? ` (${r.failure.replaceAll("_", " ")})` : ""}`),
    ...(some.length > NAMED ? [`and ${some.length - NAMED} more`] : []),
  ].join("\n");
  const texts = (some: readonly Unsure[]) => some.length === 1 ? "1 text" : `${some.length} texts`;
  const these = (some: readonly Unsure[]) => some.length === 1 ? "this text" : "these texts";
  const failed = rows.filter((r) => r.state === "failed"), open = rows.filter((r) => r.state !== "failed");
  return {
    title: `${NOTICE} ${[...(failed.length ? [`${texts(failed)} failed`] : []), ...(open.length ? [`${texts(open)} not confirmed`] : [])].join(", ")}`,
    text: [
      ...(failed.length ? [`T${these(failed).slice(1)} did not reach you:\n${list(failed)}`] : []),
      ...(open.length ? [`${deadSince === undefined ? "" : `iMessage may be down: nothing I texted since ${when(deadSince)} was confirmed as delivered. `}I don't know if ${these(open)} reached you:\n${list(open)}`] : []),
      `Ask me again for anything that is missing.${open.length ? ` Don't want these notices? Say "no iMessage delivery notices".` : ""}`,
    ].join("\n"),
    failed: failed.length > 0,
  };
}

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

  // When each open part was last asked about. In memory: after a restart every open part is asked about once.
  const asked = new Map<string, number>();
  let silent = false;
  // Texts Photon was asked to take back without a clear answer; asked once more while there is time. Unset until the first round, which
  // starts with those an earlier run had noted: it may have been stopped before Photon heard of it.
  let unclear: Set<string> | undefined;
  /** Asks Photon what became of these parts and writes down what is new; a text that is taken back by now goes out again. Returns how many had news. */
  async function ask(rows: readonly OutboxRow[]): Promise<number> {
    let news = 0;
    const gone: OutboxRow[] = [];
    for (const row of deps.lookup ? rows : []) {
      asked.set(row.key, outbox.now());
      try {
        const result = await deps.lookup!(row.chat, row.providerId!);
        const state = stateFor(result), failure = result.failureCode ?? result.acceptanceCode;
        silent = false;
        // Also when he read or answered it at the last moment: it is gone from his chat now, so it has to come again.
        if (result.deleted && row.again === "asked") { gone.push(row); news++; continue; }
        if ((state === "unknown" || state === row.state) && (!failure || failure === row.failure)) continue;
        outbox.mark(row.key, state, failure ? { failure } : {}); // "unknown" never undoes "dispatched": only its reason is kept
        news++;
      } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 404) { // Photon no longer has this one: after it was asked to take it back, that means gone, too
          if (row.again === "asked" && noSuchMessage(error)) { gone.push(row); news++; }
          continue;
        }
        // Photon does not answer, and waiting for that takes 20 seconds a question: the rest is asked in the next round.
        if (!silent) deps.warn("photon_lookup_failed", typeof status === "number" ? { status } : {});
        silent = true;
        break;
      }
    }
    for (const row of gone.sort((a, b) => a.createdAt - b.createdAt || a.part - b.part)) {
      const second = outbox.secondCopy(row.key);
      if (second) deps.warn("photon_sent_again", { state: await outbox.deliver(second.key, (c, k) => deps.submit(row.chat, c, k)) });
    }
    return news;
  }

  return {
    /**
     * Sends one whole reply. Each call is its own origin: the ledger's own retries reuse the stored key, so a reply is
     * never sent twice; a reply the hub sends again is a new reply. Throws only when Photon refused a part.
     * `queued` runs in the same transaction that writes the parts (ordered lines with their own connection): what the
     * reply answers is then done exactly when the reply is safely written, whatever is killed when. `unnoted`: no note of
     * what it says is kept (it names what the person had deleted).
     */
    async sendText(chat: string, text: string, opts: { origin?: string; replyTo?: string; exact?: boolean; unnoted?: boolean; queued?: () => void } = {}): Promise<DeliveryState[]> {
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
        // What a shortcut on the phone reads never goes out twice (the job would run twice), and what names something deleted is not kept for it.
        const again = Boolean(deps.takeBack) && !opts.exact && !opts.unnoted;
        return contents.map((content, i) => outbox.enqueue(chat, origin, i, content, opts.unnoted ? false : undefined, again && content.type === "text").key);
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
     * Tells the owner about texts that may not have reached the phone (E-356, E-1305): each text once, and never by sending it
     * again. One that failed is told at once. One that was never confirmed is told after an hour, once a later text did arrive (until
     * then the phone may just be off), and such a notice comes at most once a day; with other channels (`elsewhere`) also when none of
     * at least two replies has arrived for six hours. The notice asks for those channels unless a later text did arrive on the line,
     * because one more text might get stuck as well. Returns how many texts were told.
     */
    async noticeUndelivered(tell: (notice: DeliveryNotice) => Promise<unknown>, elsewhere = false): Promise<{ failed: number; unconfirmed: number }> {
      const now = outbox.now(), none = { failed: 0, unconfirmed: 0 };
      const rows = outbox.undelivered(HOUR, 3 * DAY).filter((r) => !r.preview.startsWith(NOTICE));
      if (!rows.length) return none;
      const { told, arrived } = outbox.marks();
      const since = rows.filter((r) => r.createdAt > arrived);
      const dead = elsewhere && new Set(since.map((r) => r.origin)).size > 1 && now - since[0]!.createdAt >= 6 * HOUR ? since[0]!.createdAt : undefined;
      const due = rows.filter((r) => r.state === "failed" || dead !== undefined || r.createdAt < arrived);
      const failed = due.filter((r) => r.state === "failed").length;
      if (!due.length || now - told < (failed ? HOUR : DAY)) return none;
      // One last look. With news the next round decides again, on what is known then.
      if (await ask(due.filter((r) => r.state === "dispatched" || r.state === "accepted"))) return none;
      try { await tell({ ...notice(due, dead, now), elsewhere: elsewhere && due.some((r) => r.createdAt > arrived) }); }
      catch { deps.warn("photon_undelivered_notice_failed"); return none; } // not marked: tried again in the next round
      for (const row of due) outbox.markTold(row.key);
      deps.warn("photon_undelivered", { parts: due.length, failed });
      return { failed, unconfirmed: due.length - failed };
    },

    /**
     * A text that nobody confirms within a minute may be lost (E-1305: the owner looked for one and it was not on his phone). Photon
     * is asked to take it back; when `confirmRecent` then sees that it is gone, the same text goes out once more, so nobody has it
     * twice. A text that cannot be taken back stays, and he is told about it (`noticeUndelivered`), as about a second copy that is
     * not confirmed. Call this before `confirmRecent`.
     */
    async takeBackLost(): Promise<void> {
      if (!deps.takeBack) return;
      outbox.keepOld(TAKE_BACK_WITHIN_MS);
      const retry = unclear ?? new Set(outbox.unconfirmed().flatMap((r) => r.again === "asked" ? r.key : []));
      unclear = new Set();
      const rows = [...[...retry].flatMap((key) => outbox.get(key) ?? []), ...outbox.lost(LOST_AFTER_MS)].sort((a, b) => a.createdAt - b.createdAt || a.part - b.part);
      const late = (row: OutboxRow) => outbox.now() - row.createdAt >= TAKE_BACK_WITHIN_MS;
      for (const row of rows) {
        if (late(row)) continue;
        await ask([row]); // one last look, for each on its own: when Photon is slow, looking at all of them first would use up the time
        // He wrote after it: he has seen it and may have answered, or he asks again himself.
        if ((deps.wroteAt?.(row.chat) ?? 0) > row.createdAt) continue;
        if (late(row) || !outbox.takeBack(row.key)) continue;
        try { await deps.takeBack(row.chat, row.providerId!); }
        catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          deps.warn("photon_take_back_failed", typeof status === "number" ? { status } : {});
          // Refused: it stays, unless an earlier request may have been done. Without a clear answer it may be gone, which the next look-ups show.
          if (!REFUSED.has(status)) unclear.add(row.key);
          else if (!retry.has(row.key)) outbox.keepFirst(row.key);
        }
      }
    },

    /**
     * Asks Photon about the parts it took and has not confirmed, until it gives its last word (E-1305): every 30 seconds at
     * first, then ever more rarely (a part is due again after a third of the time since Photon's last news about it), which
     * is about 30 questions in the 30 days the ledger keeps it. `limit`: at most this many now, the newest first; the rest in
     * the next rounds.
     */
    async confirmRecent(limit = 60): Promise<number> {
      const rows = outbox.unconfirmed(), at = outbox.now();
      const open = new Set(rows.map((r) => r.key));
      for (const key of asked.keys()) if (!open.has(key)) asked.delete(key);
      return ask(rows.filter((r) => at - (asked.get(r.key) ?? -Infinity) >= (at - r.updatedAt) / 3).slice(0, limit));
    },
  };
}
