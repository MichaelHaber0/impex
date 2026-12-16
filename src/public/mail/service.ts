// The mail service of the public platform (ADR-0171): the store, the sender with its hard caps, notifications for
// important mail and the daily digest. One instance per process. It never takes an account from a message: callers
// pass the account from the session (tools) or from the recipient lookup (inbound).
import { createHash } from "node:crypto";
import type { Accounts } from "../accounts.ts";
import { safeFileName } from "./send-limits.ts";
import { newIdempotencyKey, SendGuard, type MailSender, type SendCaps, type SendResult } from "./outbound.ts";
import type { PhotonBroker } from "./photon.ts";
import { MailStore, type Mailbox, type MailMessage } from "./store.ts";

export interface MailServiceOptions {
  store: MailStore;
  accounts: Pick<Accounts, "take" | "refund" | "blind">;
  /** Absent: reading and drafting work, sending says plainly that outbound mail is not set up. */
  sender?: MailSender;
  /** Photon (ADR-0178): delivery results are looked up here when an event was missed. */
  photon?: PhotonBroker;
  caps?: Partial<SendCaps>;
  /** When given, only accounts it accepts may send (the owner tests live sending before it opens to everyone); the rest keep drafts. */
  sendAccounts?: (account: string) => boolean;
  /** The channel's own-chat send (the iMessage line's `deliver`). It is never given a recipient and never writes into the conversation. */
  deliver?: (account: string, text: string) => Promise<boolean>;
  now?: () => number;
  log?: (message: string) => void;
}

/** Words that make an unknown sender's mail worth a message; deterministic, never a model's opinion about untrusted text. */
const IMPORTANT = /\b(urgent|asap|action required|deadline|due (?:today|tomorrow|soon)|payment (?:due|failed|declined)|invoice|overdue|security alert|suspicious (?:sign|activity)|password reset|verification code|interview|appointment|your (?:order|flight|booking|reservation)|court|subpoena|tax)\b/i;

/** One line of attacker-controlled text made safe to put in a notification: no control characters, bounded, no links. */
export function oneLine(s: string, max = 70): string {
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\bhttps?:\/\/\S+/gi, "[link]").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export type SendOutcome =
  | { ok: true; id: string; provider: string; to: string[] }
  | { ok: false; state: "refused" | "rejected" | "unavailable" | "unknown"; reason: string };

export class MailService {
  readonly store: MailStore;
  readonly guard: SendGuard;
  private readonly accounts: MailServiceOptions["accounts"];
  private sender: MailSender | undefined;
  private readonly photon: PhotonBroker | undefined;
  private readonly sendAccounts: ((account: string) => boolean) | undefined;
  deliver: MailServiceOptions["deliver"];
  private readonly now: () => number;
  private readonly log: (m: string) => void;
  private lastPurge = 0;

  constructor(o: MailServiceOptions) {
    this.store = o.store; this.accounts = o.accounts; this.sender = o.sender; this.photon = o.photon; this.sendAccounts = o.sendAccounts; this.deliver = o.deliver;
    this.now = o.now ?? Date.now; this.log = o.log ?? (() => {});
    this.guard = new SendGuard(o.accounts, o.caps, this.now);
  }

  setSender(sender: MailSender | undefined) { this.sender = sender; }

  box(account: string): Mailbox { return this.store.box(account); }

  async outboundReady(): Promise<boolean> {
    try { return Boolean(this.sender && await this.sender.available()); } catch { return false; }
  }

  // ---- Inbound follow-up: decide whether this message deserves a notification ----

  /** Called once per stored message (after the commit). `bulk` is true for list and automated mail. */
  onStored(account: string, id: string, folder: string, info: { bulk: boolean }) {
    if (folder !== "inbox") return;
    const box = this.box(account);
    const { notify } = box.settings();
    if (notify === "off") return;
    const msg = box.get(id);
    if (!msg) return;
    const important = notify === "all" || this.important(box, msg, info.bulk);
    if (important) this.store.notify(account, id, this.now());
  }

  important(box: Mailbox, msg: MailMessage, bulk: boolean): boolean {
    if (msg.flag) return false;
    const from = msg.from?.address;
    if (from && box.hasMailed(from)) return true; // someone the user has written to
    if (bulk) return false;
    return IMPORTANT.test(msg.subject);
  }

  // ---- Sending ----

  /**
   * Sends the draft through the provider, after the guard's hard caps. The caller (the send tool) has already checked that the
   * user approved this exact draft. A draft is sent at most once: a state of sending, sent or unknown blocks another try.
   */
  async send(account: string, draftId: string): Promise<SendOutcome> {
    const box = this.box(account);
    const draft = box.get(draftId);
    if (!draft || draft.folder !== "drafts" || draft.direction !== "out") return { ok: false, state: "refused", reason: "That draft is not available to send." };
    const prior = box.sendState(draftId);
    if (prior === "sent") return { ok: false, state: "refused", reason: "That message was already sent." };
    if (prior === "sending" || prior === "unknown") return { ok: false, state: "refused", reason: "An earlier attempt to send this message has an unclear result, so IMPEX will not send it again. Check the recipient or write a new message." };
    const files = box.draftFiles(draftId).map((f) => ({ ...f, name: safeFileName(f.name) }));
    const mail = { to: draft.to.map((a) => a.address), files };
    const problem = this.guard.check(mail);
    if (problem) return { ok: false, state: "refused", reason: problem };
    if (this.sendAccounts && !this.sendAccounts(account)) return { ok: false, state: "unavailable", reason: "Sending email is not open for this account yet; the draft is saved and nothing was sent." };
    if (!this.sender || !(await this.outboundReady())) return { ok: false, state: "unavailable", reason: "Sending email is not set up yet on this server; the draft is saved and nothing was sent." };
    // A reply to mail that came through Photon is answered in the same Photon conversation (looked up in OUR database by the draft's In-Reply-To).
    const thread = draft.body.inReplyTo ? this.store.photonByMessageId(account, draft.body.inReplyTo) : undefined;
    const reserved = this.guard.reserve(account, mail.to.length);
    if (!reserved.ok) return { ok: false, state: "refused", reason: reserved.reason };
    const at = this.now();
    const sendId = box.startSend(draftId, at);
    let result: SendResult;
    try {
      result = await this.sender.send({
        from: box.address(), to: mail.to, subject: draft.subject, text: draft.body.text, ...(draft.body.messageId ? { messageId: draft.body.messageId } : {}),
        ...(draft.body.inReplyTo ? { inReplyTo: draft.body.inReplyTo } : {}), ...(draft.body.references.length ? { references: draft.body.references } : {}),
        files, ...(thread?.space ? { thread: { space: thread.space, parent: thread.photonId } } : {}), idempotencyKey: `impex-${createHash("sha256").update(draftId).digest("hex").slice(0, 32)}`, user: this.accounts.blind(`mail-user:${account}`),
      });
    } catch { result = { status: "unknown", reason: "The mail service failed while sending; the message may or may not have gone out." }; }
    if (result.status === "sent") {
      box.finishSend(sendId, draftId, result.provider, result.id, mail.to, this.now());
      if (result.provider === "photon") this.store.photonLink(account, result.id, draftId, result.space, this.now());
      return { ok: true, id: result.id, provider: result.provider, to: mail.to };
    }
    box.failSend(sendId, result.status, result.reason, this.now());
    // Certain not to have sent: give the caps back. An unclear result keeps them (it may have been sent).
    if (result.status === "rejected" || result.status === "unavailable") this.guard.release(account, reserved.units, at);
    return { ok: false, state: result.status, reason: result.reason };
  }

  /** A fresh key for tests and callers that need one; drafts derive theirs from the draft id. */
  static key() { return newIdempotencyKey(); }

  // ---- Delivery follow-up (Photon, ADR-0178) ----

  /** Asks Photon about sent mail with no result yet (a lost event), then tells owners about failures. `tell` false only records. */
  private async followDeliveries(now: number, tell = true) {
    if (this.photon) {
      for (const s of this.store.unsettledSends(now - 120_000)) {
        const got = await this.photon.message(s.providerId);
        if (!got) continue;
        const state = got.status === "delivered" ? "delivered" : got.status === "failed" ? "failed" : got.status === "accepted" ? "partial" : undefined;
        if (state) this.store.recordDelivery(s.providerId, state, got.failureCode ?? got.status, got.confirmedRecipients, now);
      }
    }
    if (!tell || !this.deliver) return;
    for (const n of this.store.deliveryNotices()) {
      if (!this.store.claimDeliveryNotice(n.providerId)) continue;
      const box = this.box(n.account);
      if (n.state === "delivered" && box.settings().notify !== "all") continue;
      const msg = box.get(n.message);
      if (!msg) continue;
      const to = msg.to.map((a) => oneLine(a.address, 60)).slice(0, 3).join(", ") || "the recipient";
      const text = n.state === "delivered" ? `Your email “${oneLine(msg.subject || "(no subject)", 50)}” to ${to} was delivered.`
        : n.state === "partial" ? `Your email “${oneLine(msg.subject || "(no subject)", 50)}” to ${to} reached only ${n.confirmed ?? "some"} of its recipients; the rest failed.`
        : `Your email “${oneLine(msg.subject || "(no subject)", 50)}” to ${to} could NOT be delivered. Ask me to look at it.`;
      try { await this.deliver(n.account, text); } catch { this.log("A delivery notice could not be sent."); }
    }
  }

  // ---- Periodic work: notifications, digests, trash ----

  /** Sends pending notifications and due digests, and empties old trash. Safe to call often; each message is announced at most once. */
  async tick(): Promise<{ notices: number; digests: number }> {
    const now = this.now();
    let notices = 0, digests = 0;
    if (now - this.lastPurge > 86_400_000) { this.lastPurge = now; try { this.store.purge(now); } catch { this.log("Mail clean-up failed."); } }
    if (!this.deliver) { await this.followDeliveries(now, false); return { notices, digests }; }
    this.store.releaseStaleNotices(now);
    for (const n of this.store.pendingNotices()) {
      if (!this.store.claimNotice(n.account, n.message)) continue;
      const msg = this.box(n.account).get(n.message);
      if (!msg || msg.folder !== "inbox") { this.store.finishNotice(n.account, n.message, true); continue; }
      let ok = false;
      try { ok = await this.deliver(n.account, `New email from ${oneLine(msg.from?.name || msg.from?.address || "someone", 40)}: “${oneLine(msg.subject || "(no subject)")}”. Ask me to read it.`); } catch { ok = false; }
      this.store.finishNotice(n.account, n.message, ok);
      if (ok) notices++;
    }
    await this.followDeliveries(now);
    for (const account of this.store.digestsDue(now)) {
      const box = this.box(account);
      const unread = box.list({ folder: "inbox", unread: true, limit: 50 });
      if (!this.store.claimDigest(account, now)) continue;
      if (!unread.length) continue;
      const who = [...new Set(unread.map((m) => oneLine(m.from?.name || m.from?.address || "someone", 24)))].slice(0, 4).join(", ");
      let ok = false;
      try { ok = await this.deliver(account, `You have ${unread.length} unread email${unread.length === 1 ? "" : "s"}, from ${who}${unread.length > 4 ? " and others" : ""}. Ask me to summarize them.`); } catch { ok = false; }
      if (ok) digests++;
    }
    return { notices, digests };
  }
}
