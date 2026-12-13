// Outbound email idempotency across tasks and restarts (audit P8). The agent loop already refuses the same send twice
// inside one task (noReplay); this ledger remembers every email IMPEX sent, by a hash of its sending address, recipients,
// subject and text, so the same email is not sent again by a later task, a "continue" after a restart, a scheduled run
// or a retry. A send is written down as "sending" before it goes and "sent" when Gmail returns its receipt: a crash in
// between leaves "sending", which the SENT folder settles. Only hashes and times are stored, never addresses or text.
import { createHash } from "node:crypto";
import { jsonFile, objectOf } from "../shared/json-store.ts";

export interface LedgerEntry { key: string; state: "sending" | "sent"; at: string; id?: string }

export interface SentLedger {
  get(key: string): LedgerEntry | undefined;
  begin(key: string): void;
  sent(key: string, id: string): void;
  /** Nothing went out (Gmail refused it, or the SENT folder does not have it): forget the attempt. */
  drop(key: string): void;
}

/** How long an identical email counts as a repeat. */
export const DUPLICATE_WINDOW_MS = 7 * 86_400_000;
/** How long a "sending" attempt may stay missing from the SENT folder before it counts as never sent. */
export const UNCLEAR_FOR_MS = 10 * 60_000;

const addresses = (s: string) => (s.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/g) ?? []).sort();

/** The identity of an email: same sender, same recipients (in any order), same subject and same text. */
export function mailKey(m: { from: string; to: string; cc?: string; subject: string; body: string; thread?: string }): string {
  const norm = (s: string) => s.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  return createHash("sha256")
    .update(JSON.stringify([addresses(m.from), addresses(`${m.to},${m.cc ?? ""}`), norm(m.subject).toLowerCase(), norm(m.body), m.thread ?? ""]))
    .digest("hex");
}

export function createSentLedger(file: string, now: () => number = Date.now, warn?: (detail: string) => void): SentLedger {
  // The same store every other state file uses (S-09, E-460): written whole and flushed, the file it replaces kept as
  // .bak, a damaged file copied aside and the last good copy put back. Before E-460 a half-written or emptied file read as
  // "nothing was ever sent", so the next task, retry or restart sent the same email again. With no good copy left, what
  // this process already knew stays in memory and the next save writes it back.
  let known: LedgerEntry[] = [];
  const disk = jsonFile<{ entries: LedgerEntry[] }>(file, {
    holds: "sent-mail records", mode: 0o600, now, ...(warn ? { warn } : {}),
    parse: (data) => {
      const list = objectOf(data).entries;
      if (!Array.isArray(list)) throw new Error("no entries list");
      return { entries: list.filter((e): e is LedgerEntry => Boolean(e) && typeof (e as LedgerEntry).key === "string") };
    },
    empty: () => ({ entries: known }),
  });
  const load = (): LedgerEntry[] => {
    try {
      known = disk.read().entries;
    } catch (e) {
      // The file exists but could not be read this time (Windows: a scan or a sync client holds it): what was last known
      // is the best answer, and nothing is moved or overwritten from a blind read.
      warn?.(`email-sent.json could not be read this time (${e instanceof Error ? e.message : String(e)}); using what is in memory.`);
    }
    return known;
  };
  const save = (entries: LedgerEntry[]) => {
    known = entries.filter((e) => now() - Date.parse(e.at) < 4 * DUPLICATE_WINDOW_MS);
    disk.write({ entries: known });
  };
  const put = (entry: LedgerEntry | undefined, key: string) => {
    const entries = load().filter((e) => e.key !== key);
    save(entry ? [...entries, entry] : entries);
  };
  return {
    get: (key) => load().find((e) => e.key === key),
    begin: (key) => put({ key, state: "sending", at: new Date(now()).toISOString() }, key),
    sent: (key, id) => put({ key, state: "sent", at: new Date(now()).toISOString(), id }, key),
    drop: (key) => put(undefined, key),
  };
}
