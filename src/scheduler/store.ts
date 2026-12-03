// Scheduled tasks: objectives IMPEX runs on its own at a given time (data/schedule.json).
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describeCron, nextCron } from "./cron.ts";
import { localZone, wallToInstant, zoneOffsetMin } from "./time.ts";
import type { Trigger, TriggerState } from "./triggers.ts";

export const REPEATS = ["none", "hourly", "daily", "weekly"] as const;
export type Repeat = (typeof REPEATS)[number];
const STEP: Record<Exclude<Repeat, "none">, number> = { hourly: 3_600_000, daily: 86_400_000, weekly: 7 * 86_400_000 };

export interface Job {
  id: string;
  objective: string;
  /** A plain reminder: these words are sent as they are when the time comes, with no model run. */
  message?: string;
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
  /** Run only when this fires (ADR-0066): checked by plain code on the schedule, no model call until it does. */
  trigger?: Trigger;
  triggerState?: TriggerState;
  /** How many times a one-off job has been started (E-33): a temporary failure keeps it for a later try. */
  attempts?: number;
  /** The conversation of a one-off's first try: a retry carries it on, so what it did is not done twice. */
  sessionId?: string;
}

/**
 * The next run after `now` for a job last due at `at`; undefined for one-off jobs. Missed runs are skipped.
 * Daily and weekly repeats keep the same wall-clock time in Michael's zone across daylight saving (bug B-06:
 * fixed 24 h steps moved a 7:00 reminder to 6:00 or 8:00 for half the year); hourly and every-N-minutes repeats
 * are fixed steps.
 */
export function nextRun(at: number, repeat: Repeat, now: number, everyMs?: number, zone: string = localZone()): number | undefined {
  const step = everyMs ?? (repeat === "none" ? undefined : STEP[repeat]);
  if (!step) return undefined;
  if (everyMs || repeat === "hourly") return at + (Math.floor((now - at) / step) + 1) * step;
  const wall = at + zoneOffsetMin(zone, at) * 60_000;
  const nth = (k: number) => wallToInstant(wall + k * step, zone);
  let k = Math.max(1, Math.floor((now - at) / step) + 1);
  while (nth(k) <= now) k++;
  while (k > 1 && nth(k - 1) > now) k--;
  return nth(k);
}

/** The shape of a job id (store-made or minted by the PC for the server, bug B-05). */
export const JOB_ID = /^j_[\w-]{1,40}$/;
export const newJobId = () => `j_${randomBytes(4).toString("hex")}`;

export interface Schedule {
  /** With `id` (minted by the caller), adding the same id again returns the job already there instead of a copy. */
  add(job: { id?: string; objective: string; message?: string; at: number; repeat: Repeat; chatId?: number; everyMs?: number; quiet?: boolean; cron?: string; trigger?: Trigger }): Job;
  list(): Job[];
  due(): Job[];
  complete(id: string): void;
  /** A one-off job about to run: count the try and move it `delayMs` on, so it is still here if the run fails or is cut
   * off, and `complete` (success or a final failure) removes it. Returns the number of tries so far. */
  defer(id: string, delayMs: number, sessionId?: string): number;
  cancel(id: string): boolean;
  /** Keep what a run reported, for the job's next run. A job that no longer exists is ignored. */
  setResult(id: string, text: string): void;
  /** What a trigger saw on its last check. */
  setTriggerState(id: string, state: TriggerState): void;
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
  // Another IMPEX process may have written the file since (2026-11-25: two copies ran and one wiped the
  // other's reminders), so every change starts from what is on disk, and reads pick up a changed file.
  const load = () => {
    try {
      if (fs.existsSync(file)) {
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as { jobs?: Job[] };
        jobs = Array.isArray(data.jobs) ? data.jobs.filter((j) => j && typeof j.objective === "string" && !Number.isNaN(Date.parse(j.nextRunAt))) : [];
      }
    } catch (e) {
      // Only a file that is really damaged is set aside (audit B-25). A read that failed for another reason (the file
      // locked by a sync client for a moment) must not move a good file away: the jobs in memory stay as they are.
      if (e instanceof SyntaxError) {
        const aside = `${file}.corrupt-${now()}`;
        try { renameRetry(file, aside); } catch { /* left where it is */ }
        warn?.(`schedule.json was unreadable and was moved to ${aside}; reminders in it are not running until they are put back.`);
      } else warn?.(`schedule.json could not be read this time (${e instanceof Error ? e.message : String(e)}); using what is in memory.`);
    }
    seen = stamp();
  };
  const refresh = () => {
    if (stamp() !== seen) load();
  };
  load();
  const save = () => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ jobs }, null, 2));
    renameRetry(tmp, file);
    seen = stamp();
  };

  return {
    add({ id, objective, message, at, repeat, chatId, everyMs, quiet, cron, trigger }) {
      load();
      if (id !== undefined && !JOB_ID.test(id)) throw new Error(`Not a job id: ${id}`);
      const already = id === undefined ? undefined : jobs.find((j) => j.id === id);
      if (already) return { ...already };
      const job: Job = {
        id: id ?? newJobId(),
        objective,
        ...(message ? { message } : {}),
        repeat,
        nextRunAt: new Date(at).toISOString(),
        ...(chatId !== undefined ? { chatId } : {}),
        ...(everyMs ? { everyMs } : {}),
        ...(quiet ? { quiet: true } : {}),
        ...(cron ? { cron } : {}),
        ...(trigger ? { trigger } : {}),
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
      return jobs.filter((j) => Date.parse(j.nextRunAt) <= now());
    },
    complete(id) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      const next = job.cron ? nextCron(job.cron, Math.max(now(), Date.parse(job.nextRunAt))) : nextRun(Date.parse(job.nextRunAt), job.repeat, now(), job.everyMs);
      if (next === undefined) jobs = jobs.filter((j) => j.id !== id);
      else job.nextRunAt = new Date(next).toISOString();
      save();
    },
    defer(id, delayMs, sessionId) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return 0;
      job.attempts = (job.attempts ?? 0) + 1;
      if (sessionId) job.sessionId = sessionId;
      job.nextRunAt = new Date(now() + delayMs).toISOString();
      save();
      return job.attempts;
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
    setResult(id, text) {
      load();
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      job.lastResult = text.replace(/\s+/g, " ").trim().slice(0, MAX_RESULT);
      save();
    },
  };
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
