// One schedule, on the always-on server (2026-11-26). Michael: "scheduled tasks can be run while pc is not on".
// The server's IMPEX owns data/schedule.json and runs it. On the PC, the schedule tools and the Scheduled panel
// read and write the server's schedule over the same SSH link that memory sync and websites use (IMPEX_SYNC_HOST,
// IMPEX_SYNC_KEY): `node src/cli/schedules.ts` on the server takes one JSON command on stdin. When the server cannot
// be reached, the PC keeps the job itself and moves it to the server once it can (the same job id both sides, so a
// retry never makes a copy, and the move happens in the scheduler's own loop, so a job is never run on both).
import { spawn } from "node:child_process";
import type { Tool, ToolContext } from "../tools/registry.ts";
import type { Logger } from "../shared/logger.ts";
import { JOB_ID, newJobId, type Job, type Schedule } from "./store.ts";
import { inTaskScope, keptPrivate, showsKept } from "../models/private-data.ts";
import { meantBy } from "../shared/which-one.ts";
import { reminderWords } from "./words.ts";
import { scheduleTools } from "./tools.ts";
import { RESCHEDULE, type Came } from "./reschedule.ts";
import type { FolderPlaces } from "./folder-watch.ts";

export type Where = "server" | "pc";
export type ScheduleCommand =
  | { op: "list" }
  /** `id`: for schedule_task, the job id the PC minted, so a retried or timed-out command never makes a copy (B-05). */
  | { op: "tool"; name: string; input: unknown; id?: string; private?: true } // `private`: the task on the PC held business data (S-02)
  | { op: "import"; jobs: Job[] };
export type ScheduleAnswer = { ok: true; text?: string; jobs: Job[]; ids?: string[] } | { ok: false; error: string };

const TOOL_NAMES = ["schedule_task", "list_schedules", "cancel_schedule", RESCHEDULE];

/** Carry out one command against a schedule: what `src/cli/schedules.ts` does on the server. */
export async function handleScheduleCommand(schedule: Schedule, cmd: ScheduleCommand, now: () => number = Date.now, came?: () => readonly Came[]): Promise<ScheduleAnswer> {
  try {
    if (cmd.op === "list") return { ok: true, jobs: schedule.list() };
    if (cmd.op === "import") {
      if (!Array.isArray(cmd.jobs)) throw new Error("import needs jobs");
      const ids = schedule.importJobs(cmd.jobs);
      return { ok: true, ids, jobs: schedule.list() };
    }
    if (cmd.op === "tool") {
      if (!TOOL_NAMES.includes(cmd.name)) throw new Error(`Unknown schedule tool: ${cmd.name}`);
      if (cmd.id !== undefined && (typeof cmd.id !== "string" || !JOB_ID.test(cmd.id))) throw new Error("Not a job id.");
      const tool = scheduleTools(cmd.id ? withId(schedule, cmd.id) : schedule, came).find((t) => t.name === cmd.name)!;
      const parsed = tool.input.safeParse(cmd.input ?? {});
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
      const out = await inTaskScope(cmd.private === true, () => tool.run(parsed.data, { signal: new AbortController().signal, now, fetch: globalThis.fetch }));
      return { ok: true, text: typeof out === "string" ? out : out.text, jobs: schedule.list() };
    }
    throw new Error("Unknown command.");
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The schedule, but a job added through it gets the given id (and adding it twice returns the first). */
export function withId(schedule: Schedule, id: string): Schedule {
  return { ...schedule, add: (job) => schedule.add({ ...job, id }) };
}

/** The server could not be reached (as opposed to the server refusing a bad request). */
export class Unreachable extends Error {}

/** Send one command to the server's schedule; the default runs it over SSH. */
export type ScheduleTransport = (cmd: ScheduleCommand) => Promise<ScheduleAnswer>;

export function sshTransport(t: { host: string; keyFile: string; remoteDir: string }, timeoutMs = 30_000): ScheduleTransport {
  // remoteDir is the server's data folder (~/impex/data); the program lives one folder up.
  const root = t.remoteDir.replace(/\/+$/, "").replace(/\/data$/, "") || "/home/ubuntu/impex";
  return (cmd) => new Promise<ScheduleAnswer>((resolve, reject) => {
    const child = spawn("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", t.host, `cd '${root}' && node src/cli/schedules.ts`], { windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill(); reject(new Unreachable("The server took too long to answer.")); }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(new Unreachable(e.message)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = out.trim().split("\n").pop() ?? "";
      try {
        resolve(JSON.parse(line) as ScheduleAnswer);
      } catch {
        reject(new Unreachable((err || `ssh exit ${code}`).trim().slice(0, 300)));
      }
    });
    child.stdin.end(JSON.stringify(cmd));
  });
}

export interface ScheduleItem extends Job { where: Where }

/** Where the schedule lives for the tools and the panel: the server (with the PC as fallback) or this IMPEX itself. */
export interface ScheduleService {
  /** true on the PC when the server holds the schedule. */
  readonly remote: boolean;
  /** Run schedule_task, list_schedules or cancel_schedule where the schedule lives. */
  tool(name: string, input: unknown, ctx: ToolContext): Promise<string>;
  /** Every job, and whether the server answered. */
  jobs(): Promise<{ jobs: ScheduleItem[]; server: "ok" | "unreachable" | "here" }>;
  /** On the PC: move jobs kept here to the server. Returns how many moved. */
  migrate(): Promise<number>;
}

/** This IMPEX holds the schedule (the server, or a PC without a server). */
export function localScheduleService(schedule: Schedule, came?: () => readonly Came[], places?: FolderPlaces): ScheduleService {
  const tools = scheduleTools(schedule, came, places);
  return {
    remote: false,
    async tool(name, input, ctx) {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error(`Unknown schedule tool: ${name}`);
      const out = await tool.run(tool.input.parse(input ?? {}), ctx);
      return typeof out === "string" ? out : out.text;
    },
    async jobs() { return { jobs: schedule.list().map((j) => ({ ...j, where: "server" as Where })), server: "here" }; },
    async migrate() { return 0; },
  };
}

export interface RemoteOptions {
  local: Schedule;
  send: ScheduleTransport;
  logger?: Logger;
  /** Jobs that stay on the PC (they act on the PC itself, or belong to a PC-only workflow). */
  keepLocal?: (job: Job) => boolean;
  /** IMPEX's own folders on this PC, which are never watched. */
  places?: FolderPlaces;
  now?: () => number;
  /** Wait this long after the server could not be reached before trying to move jobs again. */
  retryMs?: number;
}

/** A self-improvement routine changes the code of the IMPEX it runs on: the PC's stays on the PC. */
export const PC_ONLY = /self[- ]?improv|improve (yourself|itself)|own (source )?code/i;

export function remoteScheduleService(o: RemoteOptions): ScheduleService {
  const now = o.now ?? Date.now;
  const localTools = localScheduleService(o.local, undefined, o.places);
  const keep = (j: Job) => j.trigger?.kind === "folder" || PC_ONLY.test(j.objective) || (o.keepLocal?.(j) ?? false);
  let downUntil = 0;
  const call = async (cmd: ScheduleCommand): Promise<ScheduleAnswer & { ok: true }> => {
    const r = await o.send(cmd);
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  const migrate = async (): Promise<number> => {
    if (now() < downUntil) return 0;
    const moving = o.local.list().filter((j) => !keep(j));
    if (!moving.length) return 0;
    try {
      const r = await call({ op: "import", jobs: moving });
      const held = new Set(r.ids ?? []);
      let moved = 0;
      for (const j of moving) if (held.has(j.id) && o.local.cancel(j.id)) moved++;
      if (moved) o.logger?.info("schedule_moved_to_server", { moved });
      return moved;
    } catch (e) {
      downUntil = now() + (o.retryMs ?? 120_000);
      o.logger?.warn("schedule_move_failed", { detail: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
      return 0;
    }
  };
  return {
    remote: true,
    async tool(name, input, ctx) {
      // A job still kept on the PC is cancelled here.
      if (name === "cancel_schedule") {
        const id = (input as { id?: unknown } | undefined)?.id;
        if (typeof id === "string" && o.local.list().some((j) => j.id === id)) return localTools.tool(name, input, ctx);
      }
      // So is one moved that the PC still keeps; what has come is in the server's inbox, where it went off.
      if (name === RESCHEDULE) {
        const which = (input as { which?: unknown } | undefined)?.which, here = o.local.list();
        if (typeof which === "string" && (here.some((j) => j.id === which) || meantBy(which, here, (j) => reminderWords(j) ?? j.objective).length)) return localTools.tool(name, input, ctx);
      }
      // A folder of this PC is watched here: the server cannot see it.
      if (name === "schedule_task" && (input as { trigger?: { kind?: unknown } } | undefined)?.trigger?.kind === "folder") return `${await localTools.tool(name, input, ctx)} (Watched by this PC, so only while it is on; what came while it was off is found at the next start.)`;
      // The PC names a new job itself (bug B-05): if the server saved it but its answer was slow or lost, the PC's
      // fallback copy has the same id, and moving it to the server later finds it already there.
      const id = name === "schedule_task" || name === RESCHEDULE ? newJobId() : undefined;
      const asked = input as { message?: unknown; objective?: unknown } | undefined;
      try {
        // Set up after outside text: the server's script knows no mark beside the tool's own input, but it takes a whole job
        // over with everything it holds. So the job is written here, with the server's list in view, and moved (E-1696).
        if (id && ctx.tainted && name === "schedule_task") {
          const there = (await call({ op: "list" })).jobs;
          const both: Schedule = { ...withId(o.local, id), list: () => [...there, ...o.local.list()] };
          const text = await localScheduleService(both).tool(name, input, ctx);
          if (!o.local.list().some((j) => j.id === id)) return text; // the same one is already there
          await migrate();
          return `${text} (${o.local.list().some((j) => j.id === id) ? "This PC keeps it for now and moves it to the IMPEX server when it can; until then it runs only while the PC is on." : "Kept on the IMPEX server, so it runs even while the PC is off."})`;
        }
        const r = await call({ op: "tool", name, input, ...(id ? { id } : {}), ...keptPrivate(String(asked?.message ?? asked?.objective ?? "")) });
        const here = o.local.list();
        if (name === "list_schedules") showsKept(...r.jobs, ...here);
        else if (/^Already /.test(r.text ?? "")) showsKept(...r.jobs.filter((j) => r.text!.includes(`[${j.id}]`)));
        if (name === "list_schedules" && here.length) {
          return `${r.text ?? ""}\nOn this PC (${here.length}): ${here.map((j) => `[${j.id}] ${j.objective.slice(0, 80)}`).join("; ")}`;
        }
        return name === "schedule_task" ? `${r.text ?? ""} (Kept on the IMPEX server, so it runs even while the PC is off.)` : (r.text ?? "");
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
        o.logger?.warn("schedule_server_unreachable", { detail: e.message.slice(0, 200) });
        const text = await (id ? localScheduleService(withId(o.local, id)) : localTools).tool(name, input, ctx);
        return name === "schedule_task"
          ? `${text} (The IMPEX server could not be reached, so this PC keeps it for now and moves it to the server when it can; until then it runs only while the PC is on.)`
          : `${text} (The IMPEX server could not be reached: this is only what the PC holds.)`;
      }
    },
    async jobs() {
      const here = o.local.list().map((j) => ({ ...j, where: "pc" as Where }));
      try {
        const r = await call({ op: "list" });
        const ids = new Set(here.map((j) => j.id));
        const all = [...r.jobs.filter((j) => !ids.has(j.id)).map((j) => ({ ...j, where: "server" as Where })), ...here];
        return { jobs: all.sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt)), server: "ok" };
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
        return { jobs: here, server: "unreachable" };
      }
    },
    migrate,
  };
}

/** The schedule tools, carried out wherever the service keeps the schedule. Same names, inputs and descriptions. */
export function serviceScheduleTools(local: Schedule, service: ScheduleService): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  return scheduleTools(local).map((t) => ({ ...t, run: (input: unknown, ctx: ToolContext) => service.tool(t.name, input, ctx) }));
}
