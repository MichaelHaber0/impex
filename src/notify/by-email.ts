// What IMPEX may email its owner on its own (ADR-0481). He said "stop emailing me unless it's urgent" (2026-12-29): with no phone
// channel left, the mail channel had become the first one, and every result, question and restart notice went to his mailbox.
// Only what comes from IMPEX itself is meant: an answer to a mail he wrote, and a mail he orders, still go out.
import { jsonFile, objectOf } from "../shared/json-store.ts";

export type EmailMode = "urgent" | "all";

export interface ByEmail {
  mode(): EmailMode;
  /** His own words changed it. */
  set(mode: EmailMode): void;
  /** Called when IMPEX starts: from then on "only urgent" holds, and a repeating task ordered before then emails him nothing. */
  begin(): void;
  /** A repeating task that he ordered before he wanted only urgent mail: its reply reaches him in IMPEX, not in his mailbox. One he orders later may email him. */
  holds(job: { createdAt: string; repeat?: string; everyMs?: number; cron?: string; trigger?: unknown } | undefined): boolean;
}

export function createByEmail(o: { file: string; now?: () => number; warn?: (detail: string) => void }): ByEmail {
  const now = o.now ?? Date.now;
  const store = jsonFile<{ mode: EmailMode; since?: string }>(o.file, {
    holds: "what may be emailed to you", now, ...(o.warn ? { warn: o.warn } : {}),
    parse: (data) => {
      const d = objectOf(data);
      return { mode: d.mode === "all" ? "all" : "urgent", ...(typeof d.since === "string" && !Number.isNaN(Date.parse(d.since)) ? { since: d.since } : {}) };
    },
    empty: () => ({ mode: "urgent" }),
  });
  // A file that cannot be read or written never stops IMPEX or a message: the last known wish holds, "urgent" at first.
  let last: { mode: EmailMode; since?: string } = { mode: "urgent" };
  const why = (e: unknown) => o.warn?.(e instanceof Error ? e.message : String(e));
  const read = () => { try { last = store.read(); } catch (e) { why(e); } return last; };
  const mode = () => read().mode;
  const set = (m: EmailMode) => { const next = { mode: m, since: new Date(now()).toISOString() }; store.write(next); last = next; };
  return {
    mode, set,
    begin() { const s = read(); if (s.mode === "urgent" && !s.since) try { set("urgent"); } catch (e) { why(e); } },
    holds(job) {
      const s = read();
      if (!job || s.mode === "all") return false;
      const repeats = Boolean((job.repeat && job.repeat !== "none") || job.everyMs || job.cron || job.trigger);
      return repeats && (!s.since || Date.parse(job.createdAt) < Date.parse(s.since));
    },
  };
}
