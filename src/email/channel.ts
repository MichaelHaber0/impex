// Email interface: Michael emails IMPEX and gets the answer by reply (READ.md §8, ADR-0010).
// - IMPEX's address is a plus-address of the Gmail account (michael+impex@gmail.com): same inbox, no new account.
// - The sender must be allowlisted AND authentic: sent by the account itself (Gmail's SENT label), or carrying
//   Gmail's own DMARC pass (the topmost Authentication-Results). A From header alone is trivially forged.
// - One conversation per email thread (data/email.json); replies go in-thread from "IMPEX <account>", with
//   Reply-To set to IMPEX's address so answering the reply continues the conversation.
// - Approvals: IMPEX asks in the thread ("Reply yes or no") and waits up to 10 minutes for the next authentic
//   message there; only a clear yes approves.
import fs from "node:fs";
import path from "node:path";
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import { isEmailAddress } from "../shared/address.ts";
import { approvalQuestion, isYes } from "../shared/approval.ts";
import type { GmailClient, Mail } from "./gmail.ts";

export interface EmailChannelOptions {
  gmail: GmailClient;
  account: string; // the Gmail account's own address
  address: string; // IMPEX's address (where Michael writes)
  allow: ReadonlySet<string>; // lowercased sender addresses
  signal: AbortSignal;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>; // tests: advance a fake clock
}

export interface EmailChannel {
  /** Check for new mail once; returns how many messages were answered. */
  pollOnce(): Promise<number>;
  /** Poll until the signal aborts. A rejected Gmail sign-in stops the loop (retrying won't help). */
  run(everyMs?: number): Promise<void>;
  /** Email Michael (the account) from IMPEX. With `sessionId`, his reply in that thread continues that conversation. */
  notify(subject: string, body: string, sessionId?: string): Promise<void>;
  /** Ask Michael for approval in a fresh email; true only for a clear yes in that thread within 10 minutes. */
  ask(subject: string, req: ApprovalRequest): Promise<boolean>;
}

const LOOKBACK_MS = 2 * 24 * 3600_000; // never reach further back than this
const OVERLAP_MS = 10 * 60_000; // re-scan a little before the last poll (delivery delays)
const MAX_PROCESSED = 1000;
const APPROVAL_TIMEOUT_MS = 10 * 60_000;
const APPROVAL_POLL_MS = 20_000;

export function impexAddress(account: string): string {
  const at = account.lastIndexOf("@");
  return `${account.slice(0, at).replace(/\+.*$/, "")}+impex${account.slice(at)}`;
}

export function senderAddress(from: string): string {
  const addr = (from.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? from.trim()).toLowerCase();
  return isEmailAddress(addr) ? addr : "";
}

export function isAuthentic(mail: Mail): boolean {
  if (mail.labels.includes("SENT")) return true; // the account sent it itself
  const ar = mail.authResults ?? "";
  return /^\s*mx\.google\.com\b/i.test(ar) && /\bdmarc=pass\b/i.test(ar);
}

/** The new part of a reply: drops "> " lines and everything from the "On … wrote:" line on. */
export function stripQuoted(text: string): string {
  const lines = text.split("\n");
  const wrote = /^On\b.{0,300}\bwrote:\s*$/;
  const cut = lines.findIndex((l, i) =>
    wrote.test(l.trim()) || (/^On\b/.test(l.trim()) && wrote.test(`${l.trim()} ${(lines[i + 1] ?? "").trim()}`)) ||
    /^-{2,}\s*Original Message\s*-{2,}$/i.test(l.trim()));
  return (cut >= 0 ? lines.slice(0, cut) : lines).filter((l) => !/^\s*>/.test(l)).join("\n").trim();
}

interface State {
  threads: Record<string, string>; // Gmail thread id -> session id
  processed: string[]; // message ids already looked at (answered or ignored)
  since?: number; // last successful poll (ms)
}

function loadState(file: string, warn: (detail: string) => void): State {
  if (!fs.existsSync(file)) return { threads: {}, processed: [] };
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<State>;
    if (s && typeof s.threads === "object" && Array.isArray(s.processed)) {
      return { threads: { ...s.threads }, processed: s.processed.filter((x) => typeof x === "string"), ...(typeof s.since === "number" ? { since: s.since } : {}) };
    }
  } catch {
    // fall through
  }
  warn(`${file} is unreadable; starting fresh.`);
  return { threads: {}, processed: [] };
}

export function createEmailChannel(app: App, opts: EmailChannelOptions): EmailChannel {
  const now = opts.now ?? Date.now;
  const file = path.join(app.config.dataDir, "email.json");
  const state = loadState(file, (detail) => app.logger.warn("email_state_reset", { detail }));
  const processed = new Set(state.processed);
  const startedAt = now();
  const save = () => {
    try {
      state.processed = [...processed].slice(-MAX_PROCESSED);
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
      fs.renameSync(tmp, file);
    } catch (e) {
      app.logger.error("email_state_save_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
  };

  const pause = opts.sleep ?? ((ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        opts.signal.removeEventListener("abort", done);
        resolve();
      }
      opts.signal.addEventListener("abort", done, { once: true });
    }));

  /** Mail to IMPEX's address since `from` (ms) that hasn't been looked at, oldest first. */
  async function unseen(from: number): Promise<string[]> {
    const found = await opts.gmail.search(`to:${opts.address} after:${Math.floor(from / 1000)}`, 20, opts.signal);
    return [...found].reverse().map((m) => m.id).filter((id) => !processed.has(id));
  }

  /** Read one message and mark it seen. Returns it with its sender only if that sender may command IMPEX. */
  async function take(id: string): Promise<{ mail: Mail; sender: string } | undefined> {
    const mail = await opts.gmail.read(id, opts.signal); // a failure here is retried next poll
    processed.add(id); // before acting: a crash mid-task must not run it again
    save();
    const sender = senderAddress(mail.from);
    const reason = !opts.allow.has(sender) ? "sender not allowed" : !isAuthentic(mail) ? "sender not authenticated" : undefined;
    if (reason) {
      app.logger.warn("email_ignored", { id: mail.id, reason });
      return undefined;
    }
    return { mail, sender };
  }

  async function replyTo(mail: Mail, sender: string, body: string): Promise<void> {
    const subject = mail.subject.trim() || "IMPEX";
    await opts.gmail.send({
      from: `IMPEX <${opts.account}>`, replyToAddress: opts.address, to: sender,
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, body,
      replyTo: { threadId: mail.threadId, ...(mail.messageId ? { messageId: mail.messageId } : {}), ...(mail.references ? { references: mail.references } : {}) },
    }, opts.signal);
  }

  /** Ask in the thread and wait for Michael's next authentic message there: only a clear yes approves. */
  async function askApproval(mail: Mail, sender: string, req: ApprovalRequest): Promise<boolean> {
    const asked = now();
    await replyTo(mail, sender, approvalQuestion(req));
    return awaitAnswer(mail.threadId, asked);
  }

  /** A new email from IMPEX to the account (not a reply). Returns its thread id. */
  async function sendFresh(subject: string, body: string): Promise<string> {
    const r = await opts.gmail.send({ from: `IMPEX <${opts.account}>`, replyToAddress: opts.address, to: opts.account, subject, body }, opts.signal);
    return r.threadId;
  }

  async function awaitAnswer(threadId: string, asked: number): Promise<boolean> {
    while (!opts.signal.aborted && now() - asked < APPROVAL_TIMEOUT_MS) {
      await pause(APPROVAL_POLL_MS);
      let ids: string[];
      try {
        ids = await unseen(asked - OVERLAP_MS);
      } catch (e) {
        app.logger.warn("email_poll_failed", { detail: app.logger.redact(e instanceof Error ? e.message : String(e)) });
        continue;
      }
      for (const id of ids) {
        const got = await take(id).catch(() => undefined);
        if (!got || got.mail.threadId !== threadId) {
          if (got) processed.delete(id); // another thread: leave it for the main loop
          continue;
        }
        await opts.gmail.markRead(got.mail.id, opts.signal);
        return isYes(stripQuoted(got.mail.text).split("\n")[0] ?? "");
      }
    }
    return false;
  }

  async function answer(mail: Mail, sender: string): Promise<void> {
    const known = state.threads[mail.threadId];
    const existing = known ? app.sessions.load(known) : undefined;
    const session = existing ?? app.orchestrator.createSession();
    if (!existing) {
      state.threads[mail.threadId] = session.id;
      save();
    }
    const parts = [
      !existing && mail.subject ? `Subject: ${mail.subject}` : "",
      stripQuoted(mail.text),
      mail.attachments.length ? `(Attachments not read: ${mail.attachments.join(", ")})` : "",
    ].filter(Boolean);
    let reply: string;
    try {
      const r = await app.orchestrator.handle(session, parts.join("\n\n") || "(empty email)", {
        signal: opts.signal, approve: (req) => askApproval(mail, sender, req),
      });
      reply = [r.text, r.notices.map((n) => `! ${n}`).join("\n")].filter(Boolean).join("\n\n") || "(no reply)";
    } catch (e) {
      reply = app.logger.redact(formatError(e));
    }
    await replyTo(mail, sender, reply);
    await opts.gmail.markRead(mail.id, opts.signal);
  }

  async function pollOnce(): Promise<number> {
    const pollStart = now();
    let answered = 0;
    for (const id of await unseen(Math.max(state.since ?? startedAt, pollStart - LOOKBACK_MS) - OVERLAP_MS)) {
      if (opts.signal.aborted) break;
      if (processed.has(id)) continue; // taken meanwhile (e.g. as an approval reply)
      const got = await take(id);
      if (!got) continue;
      await answer(got.mail, got.sender);
      answered += 1;
    }
    state.since = pollStart;
    save();
    return answered;
  }

  return {
    pollOnce,
    async notify(subject, body, sessionId) {
      const threadId = await sendFresh(subject, body);
      if (sessionId) {
        state.threads[threadId] = sessionId;
        save();
      }
    },
    async ask(subject, req) {
      const asked = now();
      return awaitAnswer(await sendFresh(subject, approvalQuestion(req)), asked);
    },
    async run(everyMs = 60_000) {
      while (!opts.signal.aborted) {
        try {
          await pollOnce();
        } catch (e) {
          if (opts.signal.aborted) break;
          const msg = app.logger.redact(e instanceof Error ? e.message : String(e));
          if (/sign-in failed/i.test(msg)) throw new Error(msg);
          app.logger.warn("email_poll_failed", { detail: msg });
        }
        await pause(everyMs);
      }
    },
  };
}
