// Scheduled tasks: objectives IMPEX runs on its own at a given time (data/schedule.json).
import fs from "node:fs";
import { withFileLock } from "../shared/file-lock.ts";
import { JsonFileUnreadable, jsonFile, listIn } from "../shared/json-store.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describeCron, nextCron } from "./cron.ts";
import { localZone, wallToInstant, zoneOffsetMin } from "./time.ts";
import { keptPrivate } from "../models/private-data.ts";
import type { LaterMail } from "../email/later.ts";
import type { FollowUpCheck } from "../email/followups.ts";
import type { BillCheck } from "../email/bills.ts";
import type { MeetingCheck } from "../tools/builtin/meeting-prep.ts";
import type { Trigger, TriggerState } from "./triggers.ts";

export const REPEATS = ["none", "hourly", "daily", "weekly"] as const;
export type Repeat = (typeof REPEATS)[number];
const STEP: Record<Exclude<Repeat, "none">, number> = { hourly: 3_600_000, daily: 86_400_000, weekly: 7 * 86_400_000 };

export interface Job {
  id: string;
  objective: string;
  /** A plain reminder: these words are sent as they are when the time comes, with no model run. */
  message?: string;
  /** An email that goes out at this time by code (E-2229). `message` then names it, so a version without this only reminds him of it. */
  mail?: LaterMail;
  /** A look by plain code, told only when it finds something (E-2230). `message` then names it, as for a mail. */
  check?: FollowUpCheck | MeetingCheck | BillCheck;
  repeat: Repeat;
  nextRunAt: string;
  chatId?: number; // where to deliver results (Telegram); default: the first allowed chat
  createdAt: string;
  /** Repeat every this many milliseconds instead of `repeat` (ADR-0020), e.g. a check every 15 minutes. */
  everyMs?: number;
  /** A watch: Michael is told only when the run has something new (the reply is not NO_UPDATE). */
  quiet?: boolean;
  /** A cron schedule (ADR-0049), in local time; it decides every run after the first. */
  cron?: string;
  /** What the last run reported (clipped), so a watch can tell what changed. */
  lastResult?: string;
  /** That run had read outside text, so its report may repeat some: a run that is shown it starts marked (E-1698). */
  lastOutside?: true;
  /** Run only when this fires (ADR-0066): checked by plain code on the schedule, no model call until it does. */
  trigger?: Trigger;
  triggerState?: TriggerState;
  /** How many times a one-off job has been started (E-33): a temporary failure keeps it for a later try. */
  attempts?: number;
  /** The conversation of a one-off's first try: a retry carries it on, so what it did is not done twice. */
  sessionId?: string;
  /** Its next turn was moved by hand: the time it had. The turn after it is counted from there, and that one is not made up for (ADR-0421). */
  movedFrom?: string;
  /** A repeating job that failed for a passing reason is tried again at this time, without moving its schedule (ADR-0243). */
  retryAt?: string;
  /**
   * The clock time a daily or weekly job is meant for, kept while the spring change had to move the run in `at` (2:30 does not exist
   * that night): without it 3:30 was taken for the time he chose, for good (E-2223, GitHub 326). It holds for that run alone.
   */
  meant?: { at: string; wall: string };
  /** When a run of it last broke off in the middle because its share of the free models was used up (E-2160). */
  brokeOffAt?: string;
  /** Only on the copies `due()` returns: the job is due for its retry, not for its next occurrence. */
  retryOnly?: boolean;
  /** Written while a task held Michael's business data: its runs, its reports and any list that shows it are private (S-02). */
  private?: true;
  /** The same for `lastResult`, which a watch compares its next run with. */
  resultPrivate?: true;
  /** Set up after outside text was read: its runs start marked, and only `said`, what Michael wrote himself then, counts as his words (E-1696, ADR-0377). */
  outside?: true;
  said?: string;
}

/**
 * The next run after `now` for a job last due at `at`; undefined for one-off jobs. Missed runs are skipped.
 * Daily and weekly repeats keep the same wall-clock time in Michael's zone across daylight saving (bug B-06:
 * fixed 24 h steps moved a 7:00 reminder to 6:00 or 8:00 for half the year); hourly and every-N-minutes repeats
 * are fixed steps.
 */
export function nextRun(at: number, repeat: Repeat, now: number, everyMs?: number, zone: string = localZone()): number | undefined {
  return nextTurn(at, repeat, now, everyMs, zone)?.at;
}

/** The next run, and the wall-clock time it is meant for (as if it were UTC) where the clocks jumped over that time. `meant`: the same of the run at `at`. */
function nextTurn(at: number, repeat: Repeat, now: number, everyMs?: number, zone: string = localZone(), meant?: number): { at: number; meant?: number } | undefined {
  const step = everyMs ?? (repeat === "none" ? undefined : STEP[repeat]);
  if (!step) return undefined;
  if (everyMs || repeat === "hourly") return { at: at + (Math.floor((now - at) / step) + 1) * step };
  const wall = meant ?? at + zoneOffsetMin(zone, at) * 60_000;
  const nth = (k: number) => wallToInstant(wall + k * step, zone);
  let k = Math.max(1, Math.floor((now - at) / step) + 1);
  while (nth(k) <= now) k++;
  while (k > 1 && nth(k - 1) > now) k--;
  const next = nth(k), target = wall + k * step;
  return { at: next, ...(next + zoneOffsetMin(zone, next) * 60_000 === target ? {} : { meant: target }) };
}

/** The shape of a job id (store-made or minted by the PC for the server, bug B-05). */
export const JOB_ID = /^j_[\w-]{1,40}$/;
export const newJobId = () => `j_${randomBytes(4).toString("hex")}`;

export interface Schedule {
  /** With `id` (minted by the caller), adding the same id again returns the job already there instead of a copy. */
  add(job: { id?: string; objective: string; message?: string; mail?: LaterMail; check?: FollowUpCheck | MeetingCheck | BillCheck; at: number; repeat: Repeat; chatId?: number; everyMs?: number; quiet?: boolean; cron?: string; trigger?: Trigger; private?: true; outside?: true; said?: string }): Job;
  list(): Job[];
  due(): Job[];
  /** Advance a repeating job, remove a one-off. With `dueAt` (the `nextRunAt` a pass saw), only that occurrence: false,
   * and nothing changes, when the job was cancelled or already advanced since (E-113). */
  complete(id: string, dueAt?: string): boolean;
  /** A one-off job about to run: count the try and move it `delayMs` on, so it is still here if the run fails or is cut
   * off, and `complete` (success or a final failure) removes it. Returns the number of tries so far; 0 when the job is
   * gone or, with `dueAt`, no longer at that occurrence. */
  defer(id: string, delayMs: number, sessionId?: string, dueAt?: string): number;
  cancel(id: string): boolean;
  /** Puts a job back as it was (undo, E-2232). */
  putBack(job: Job): void;
  /** A deferred one-off whose run was cut off by IMPEX shutting down: the try is given back and the job is due again
   * at once, keeping its conversation for the carry-on (E-114 review). */
  interrupted(id: string): void;
  /** Another time for a job (ADR-0421): of a repeating one only its next turn, or with `every` all of them. `cron` is that schedule with its new hour. */
  move(id: string, at: number, o?: { every?: boolean; cron?: string }): Job | undefined;
  /** Try a repeating job again at `at` (ADR-0243), keeping its next occurrence where it is. */
  retryLater(id: string, at: number): void;
  /** The retry a pass saw is taken by it: false when it was already taken or changed. */
  takeRetry(id: string, retryAt: string): boolean;
  /** Keep what a run reported, for the job's next run. A job that no longer exists is ignored. */
  setResult(id: string, text: string, marks?: { private?: boolean; outside?: boolean }): void;
  /** What a trigger saw on its last check. */
  setTriggerState(id: string, state: TriggerState): void;
  /** A run broke off in the middle, its share of the free models used up (E-2160): true the first time, when he is to be told. */
  brokeOff(id: string): boolean;
  /** Take in jobs made elsewhere (the PC's, moved to the server), keeping their ids; a job already here is not
   * added twice, so sending the same jobs again is safe. Returns the ids now held. */
  importJobs(jobs: Job[]): string[];
}

const MAX_RESULT = 600;

export function createSchedule(file: string, now: () => number = Date.now, warn?: (detail: string) => void): Schedule {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let jobs: Job[] = [];
  let seen = ""; // mtime and size of the file as last read or written
  const stamp = () => {
    try {
      const st = fs.statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "";
    }
  };
  // Written whole and flushed, the replaced file kept as .bak. Only a file that is really damaged is set aside (audit
  // B-25), and the last good copy is put back in its place (S-09, src/shared/json-store.ts).
  const disk = jsonFile<{ jobs: Job[] }>(file, {
    holds: "reminders", indent: 2, now, ...(warn ? { warn } : {}),
    parse: (data) => {
      return { jobs: listIn<Job>(data, "jobs").filter((j) => j && typeof j.objective === "string" && !Number.isNaN(Date.parse(j.nextRunAt))) };
    },
    // A damaged file with no good copy left keeps the jobs in memory (as before), which the next save writes back.
    empty: () => ({ jobs }),
  });
  // Another IMPEX process may have written the file since (2026-11-25: two copies ran and one wiped the
  // other's reminders), so every change starts from what is on disk, and reads pick up a changed file.
  const load = () => {
    try {
      // A missing file leaves the jobs in memory as they are (as before): only a save makes the file.
      if (fs.existsSync(file)) jobs = disk.read().jobs;
    } catch (e) {
      // A read that failed for another reason (the file locked by a sync client for a moment) must not move a good
      // file away: the jobs in memory stay as they are.
      const why = e instanceof JsonFileUnreadable && e.cause instanceof Error ? e.cause.message : e instanceof Error ? e.message : String(e);
      warn?.(`schedule.json could not be read this time (${why}); using what is in memory.`);
    }
    seen = stamp();
  };
  const refresh = () => {
    if (stamp() !== seen) load();
  };
  load();
  const save = () => {
    disk.write({ jobs });
    seen = stamp();
  };

  const store: Schedule = {
    add({ id, objective, message, mail, check, at, repeat, chatId, everyMs, quiet, cron, trigger, private: priv, outside, said }) {
      load();
      if (id !== undefined && !JOB_ID.test(id)) throw new Error(`Not a job id: ${id}`);
      const already = id === undefined ? undefined : jobs.find((j) => j.id === id);
      if (already) return { ...already };
      const job: Job = {
        id: id ?? newJobId(),
        objective,
        ...(message ? { message } : {}),
        ...(mail ? { mail } : {}),
        ...(check ? { check } : {}),
        repeat,
        nextRunAt: new Date(at).toISOString(),
        ...(chatId !== undefined ? { chatId } : {}),
        ...(everyMs ? { everyMs } : {}),
        ...(quiet ? { quiet: true } : {}),
        ...(cron ? { cron } : {}),
        ...(trigger ? { trigger } : {}),
        ...(priv ? { private: true } : keptPrivate(message ?? objective)),
        ...(outside ? { outside, said: said ?? "" } : {}),
        createdAt: new Date(now()).toISOString(),
      };
      jobs.push(job);
      save();
      return job;
    },
    list: () => {
      refresh();
      return [...jobs].sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt));
    },
    due: () => {
      refresh();
      // copies: a pass keeps the occurrence it saw (E-113). A failed repeating job's retry is due too, without its schedule moving (ADR-0243).
      return jobs.filter((j) => Date.parse(j.nextRunAt) <= now() || (j.retryAt !== undefined && Date.parse(j.retryAt) <= now()))
        .map((j) => ({ ...j, ...(Date.parse(j.nextRunAt) > now() ? { retryOnly: true } : {}) }));
    },
    complete(id, dueAt) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job || (dueAt !== undefined && job.nextRunAt !== dueAt)) return false;
      delete job.retryAt; // its next occurrence takes over from a pending retry
      const was = job.movedFrom ?? job.nextRunAt, after = Math.max(now(), job.movedFrom ? Date.parse(was) : 0);
      const meant = job.meant?.at === was ? Date.parse(job.meant.wall) : undefined; // moved for good since: the new time is the one he wants
      const next = job.cron ? { at: nextCron(job.cron, Math.max(after, Date.parse(job.nextRunAt))) } : nextTurn(Date.parse(was), job.repeat, after, job.everyMs, undefined, meant);
      delete job.meant;
      delete job.movedFrom;
      if (next === undefined) jobs = jobs.filter((j) => j.id !== id);
      else {
        job.nextRunAt = new Date(next.at).toISOString();
        if ("meant" in next && next.meant !== undefined) job.meant = { at: job.nextRunAt, wall: new Date(next.meant).toISOString() };
      }
      save();
      return true;
    },
    defer(id, delayMs, sessionId, dueAt) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job || (dueAt !== undefined && job.nextRunAt !== dueAt)) return 0;
      job.attempts = (job.attempts ?? 0) + 1;
      if (sessionId) job.sessionId = sessionId;
      job.nextRunAt = new Date(now() + delayMs).toISOString();
      save();
      return job.attempts;
    },
    move(id, at, { every, cron } = {}) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return undefined;
      const repeats = job.repeat !== "none" || Boolean(job.everyMs) || Boolean(job.cron);
      if (repeats && !every) job.movedFrom ??= job.nextRunAt;
      else { delete job.movedFrom; if (cron) job.cron = cron; }
      job.nextRunAt = new Date(at).toISOString();
      delete job.retryAt;
      delete job.attempts;
      save();
      return { ...job };
    },
    retryLater(id, at) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      job.retryAt = new Date(at).toISOString();
      save();
    },
    takeRetry(id, retryAt) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job || job.retryAt !== retryAt) return false;
      delete job.retryAt;
      save();
      return true;
    },
    interrupted(id) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      if (job.attempts && job.attempts > 1) job.attempts--;
      else delete job.attempts;
      job.nextRunAt = new Date(now()).toISOString();
      save();
    },
    putBack(job) {
      load();
      jobs = jobs.some((j) => j.id === job.id) ? jobs.map((j) => (j.id === job.id ? job : j)) : [...jobs, job];
      save();
    },
    cancel(id) {
      load();
      const before = jobs.length;
      jobs = jobs.filter((j) => j.id !== id);
      if (jobs.length === before) return false;
      save();
      return true;
    },
    setTriggerState(id, state) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      job.triggerState = state;
      save();
    },
    brokeOff(id) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return false;
      const first = job.brokeOffAt === undefined;
      job.brokeOffAt = new Date(now()).toISOString();
      save();
      return first;
    },
    importJobs(incoming) {
      load();
      const have = new Set(jobs.map((j) => j.id));
      const ok = incoming.filter((j) => j && typeof j.id === "string" && JOB_ID.test(j.id) && typeof j.objective === "string" && !Number.isNaN(Date.parse(j.nextRunAt)));
      const fresh = ok.filter((j) => !have.has(j.id));
      if (fresh.length) {
        jobs.push(...fresh.map((j) => ({ ...j })));
        save();
      }
      return ok.map((j) => j.id);
    },
    setResult(id, text, marks = {}) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      job.lastResult = text.replace(/\s+/g, " ").trim().slice(0, MAX_RESULT);
      if (marks.private) job.resultPrivate = true;
      else delete job.resultPrivate;
      if (marks.outside) job.lastOutside = true;
      else delete job.lastOutside;
      save();
    },
  };
  // Every change is a read, a change and a write, and no other process comes in between (E-2241).
  const alone = <A extends unknown[], R>(change: (...a: A) => R) => (...a: A): R => withFileLock(file, () => change(...a));
  return {
    ...store, add: alone(store.add), complete: alone(store.complete), defer: alone(store.defer), move: alone(store.move), cancel: alone(store.cancel), interrupted: alone(store.interrupted), retryLater: alone(store.retryLater),
    takeRetry: alone(store.takeRetry), setResult: alone(store.setResult), setTriggerState: alone(store.setTriggerState), brokeOff: alone(store.brokeOff), importJobs: alone(store.importJobs), putBack: alone(store.putBack),
  };
}

/** The occurrence of a repeating job after `at`; undefined for a one-off. */
const following = (job: Pick<Job, "repeat" | "everyMs" | "cron">, at: number): number | undefined =>
  job.cron ? nextCron(job.cron, at) : nextRun(at, job.repeat, at, job.everyMs);

/**
 * A job with four turns a day or more, the last of them less than a day after the first: it leaves a share of each free
 * model's day to Michael's own messages (E-2155: one used up the day of every Groq model).
 */
export function repeatsOften(job: Pick<Job, "repeat" | "everyMs" | "cron">, now: number): boolean {
  const turns: number[] = [];
  for (let at: number | undefined = now; turns.length < 4; turns.push(at)) if ((at = following(job, at)) === undefined) return false;
  return turns[3]! - turns[0]! < 24 * 3_600_000;
}

/** How a job repeats, in words. */
export function describeRepeat(job: Pick<Job, "repeat" | "everyMs" | "cron">): string {
  if (job.cron) return describeCron(job.cron);
  if (job.everyMs) {
    const min = Math.round(job.everyMs / 60_000);
    return min % 1440 === 0 ? `every ${min / 1440} day${min === 1440 ? "" : "s"}` : min % 60 === 0 ? `every ${min / 60} hour${min === 60 ? "" : "s"}` : `every ${min} minutes`;
  }
  return job.repeat === "none" ? "once" : job.repeat;
}
