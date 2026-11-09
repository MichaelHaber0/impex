// Scheduled tasks: objectives IMPEX runs on its own at a given time (data/schedule.json).
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

export const REPEATS = ["none", "hourly", "daily", "weekly"] as const;
export type Repeat = (typeof REPEATS)[number];
const STEP: Record<Exclude<Repeat, "none">, number> = { hourly: 3_600_000, daily: 86_400_000, weekly: 7 * 86_400_000 };

export interface Job {
  id: string;
  objective: string;
  repeat: Repeat;
  nextRunAt: string;
  chatId?: number; // where to deliver results (Telegram); default: the first allowed chat
  createdAt: string;
}

/** The next run after `now` for a job last due at `at`; undefined for one-off jobs. Missed runs are skipped. */
export function nextRun(at: number, repeat: Repeat, now: number): number | undefined {
  if (repeat === "none") return undefined;
  const step = STEP[repeat];
  return at + (Math.floor((now - at) / step) + 1) * step;
}

export interface Schedule {
  add(job: { objective: string; at: number; repeat: Repeat; chatId?: number }): Job;
  list(): Job[];
  due(): Job[];
  complete(id: string): void;
  cancel(id: string): boolean;
}

export function createSchedule(file: string, now: () => number = Date.now): Schedule {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let jobs: Job[] = [];
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8")) as { jobs?: Job[] };
      if (Array.isArray(data.jobs)) jobs = data.jobs.filter((j) => j && typeof j.objective === "string" && !Number.isNaN(Date.parse(j.nextRunAt)));
    }
  } catch {
    fs.renameSync(file, `${file}.corrupt-${now()}`);
  }
  const save = () => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ jobs }, null, 2));
    fs.renameSync(tmp, file);
  };

  return {
    add({ objective, at, repeat, chatId }) {
      const job: Job = {
        id: `j_${randomBytes(4).toString("hex")}`,
        objective,
        repeat,
        nextRunAt: new Date(at).toISOString(),
        ...(chatId !== undefined ? { chatId } : {}),
        createdAt: new Date(now()).toISOString(),
      };
      jobs.push(job);
      save();
      return job;
    },
    list: () => [...jobs].sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt)),
    due: () => jobs.filter((j) => Date.parse(j.nextRunAt) <= now()),
    complete(id) {
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      const next = nextRun(Date.parse(job.nextRunAt), job.repeat, now());
      if (next === undefined) jobs = jobs.filter((j) => j.id !== id);
      else job.nextRunAt = new Date(next).toISOString();
      save();
    },
    cancel(id) {
      const before = jobs.length;
      jobs = jobs.filter((j) => j.id !== id);
      if (jobs.length === before) return false;
      save();
      return true;
    },
  };
}
