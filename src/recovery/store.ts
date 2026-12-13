// Self-healing state (ADR-0243): how many times in a row something failed and why, what was decided, and what each
// failure taught. Written to disk before the retry is scheduled, so a kill in the middle of a recovery resumes it
// instead of starting over or looping: the attempt count survives.
//
// The loop is bounded: a temporary failure is waited out up to MAX_TRIES times with growing pauses, then reported once
// with the exact blocker; a permanent one is reported at once. After a report nothing retries until the next scheduled
// occurrence, so a broken job is never a tight loop and Michael is told once, not every cycle.
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { classifyFailure, type Failure } from "./classify.ts";

/** Pauses before the 2nd, 3rd, 4th and 5th try of something that failed for a passing reason. */
export const RETRY_MIN = [5, 15, 60, 240];
export const MAX_TRIES = RETRY_MIN.length + 1;

export interface Streak {
  subject: string;
  what: string;
  failures: number;
  firstAt: string;
  lastAt: string;
  kind: Failure["kind"];
  blocker: string;
  /** Michael was told about this streak. */
  reported: boolean;
}

export interface Lesson {
  at: string;
  subject: string;
  what: string;
  kind: Failure["kind"];
  /** What failed and why, how it was corrected (or that it was not), and what changes next time. */
  cause: string;
  outcome: "recovered" | "gave_up";
  tries: number;
  change: string;
}

interface Doc { streaks: Record<string, Streak>; lessons: Lesson[] }
const MAX_LESSONS = 60;

export type Decision =
  | { action: "retry"; attempt: number; max: number; retryInMs: number; failure: Failure }
  | { action: "report"; attempt: number; max: number; failure: Failure; text: string };

export interface Recovery {
  /** A failure of `subject` ("job:j1", "goal:g1"): retry later, or report. Written to disk before returning. */
  fail(subject: string, e: unknown, what: string): Decision;
  /** `subject` worked. `recovered`: it had failed before and Michael was told, so a "back to normal" notice is due. */
  ok(subject: string): { recovered: boolean; failures: number; what?: string };
  streak(subject: string): Streak | undefined;
  streaks(): Streak[];
  lessons(limit?: number): Lesson[];
  /** A lesson from a failure handled elsewhere (a goal that stopped). */
  learn(subject: string, what: string, e: unknown, outcome: Lesson["outcome"], tries: number): Lesson;
  lines(): string[];
}

const when = (min: number) => (min >= 60 ? `${Math.round(min / 60)} h` : `${min} min`);

export function createRecovery(o: { dataDir: string; now?: () => number; warn?: (detail: string) => void }): Recovery {
  const now = o.now ?? Date.now;
  const stamp = () => new Date(now()).toISOString();
  const disk = jsonFile<Doc>(path.join(o.dataDir, "recovery.json"), {
    indent: 2, now, holds: "recovery attempts and lessons", ...(o.warn ? { warn: o.warn } : {}),
    parse: (data) => {
      const doc = objectOf(data);
      const streaks = doc.streaks && typeof doc.streaks === "object" && !Array.isArray(doc.streaks) ? (doc.streaks as Record<string, Streak>) : {};
      const lessons = Array.isArray(doc.lessons) ? (doc.lessons as Lesson[]).filter((l) => l && typeof l.subject === "string") : [];
      return { streaks, lessons };
    },
    empty: () => ({ streaks: {}, lessons: [] }),
  });
  const lesson = (doc: Doc, l: Omit<Lesson, "at">): Lesson => {
    const full = { at: stamp(), ...l };
    doc.lessons.push(full);
    doc.lessons = doc.lessons.slice(-MAX_LESSONS);
    return full;
  };

  const self: Recovery = {
    fail(subject, e, what) {
      const failure = classifyFailure(e);
      const doc = disk.read();
      const prior = doc.streaks[subject];
      const failures = (prior?.failures ?? 0) + 1;
      const streak: Streak = { subject, what: what.slice(0, 120), failures, firstAt: prior?.firstAt ?? stamp(), lastAt: stamp(), kind: failure.kind, blocker: failure.blocker, reported: prior?.reported ?? false };
      const retry = failure.temporary && failure.strategy === "wait" && failures < MAX_TRIES;
      if (retry) {
        doc.streaks[subject] = streak;
        disk.write(doc);
        return { action: "retry", attempt: failures, max: MAX_TRIES, retryInMs: RETRY_MIN[failures - 1]! * 60_000, failure };
      }
      // Reported once per streak: a job that keeps failing is not announced every cycle.
      const first = !streak.reported;
      streak.reported = true;
      doc.streaks[subject] = streak;
      if (first) lesson(doc, { subject, what: streak.what, kind: failure.kind, cause: failure.cause, outcome: "gave_up", tries: failures, change: failure.change });
      disk.write(doc);
      const tried = failures > 1 ? ` after ${failures} tries over ${when(Math.max(1, Math.round((now() - Date.parse(streak.firstAt)) / 60_000)))}` : "";
      const text = `${streak.what} failed${tried}: ${failure.cause}. Exact error: ${failure.blocker}. ${failure.change.charAt(0).toUpperCase()}${failure.change.slice(1)}.${failure.temporary ? " It will try again at its next scheduled time." : ""}`;
      return first ? { action: "report", attempt: failures, max: MAX_TRIES, failure, text } : { action: "report", attempt: failures, max: MAX_TRIES, failure, text: "" };
    },
    ok(subject) {
      const doc = disk.read();
      const s = doc.streaks[subject];
      if (!s) return { recovered: false, failures: 0 };
      delete doc.streaks[subject];
      if (s.reported) lesson(doc, { subject, what: s.what, kind: s.kind, cause: s.blocker, outcome: "recovered", tries: s.failures, change: "none needed: it works again" });
      disk.write(doc);
      return { recovered: s.reported, failures: s.failures, what: s.what };
    },
    streak: (subject) => disk.read().streaks[subject],
    streaks: () => Object.values(disk.read().streaks),
    lessons: (limit = 10) => disk.read().lessons.slice(-limit),
    learn(subject, what, e, outcome, tries) {
      const failure = classifyFailure(e);
      const doc = disk.read();
      const l = lesson(doc, { subject, what: what.slice(0, 120), kind: failure.kind, cause: `${failure.cause} (${failure.blocker.slice(0, 120)})`, outcome, tries, change: failure.change });
      disk.write(doc);
      return l;
    },
    lines() {
      const open = self.streaks().filter((s) => s.failures > 0);
      return open.map((s) => `${s.what}: failed ${s.failures}x (${s.kind})${s.reported ? ", told" : ", retrying"}`);
    },
  };
  return self;
}
