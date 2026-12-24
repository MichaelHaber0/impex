// Watchdog for the executive controller (owner rule 2026-12-04: nothing should be completely idle). The daemon records
// when each run started and finished and when it plans to wake (`loop.json`); the watchdog, a separate short-lived
// process started by the scheduler, judges those facts and recovers a controller that is dead, hung or silent.
//   not_running  no live process holds the lock (crashed, killed, PC restarted)            -> start one
//   stalled      a run that took longer than its step allows, or a sleep that never ended  -> kill it, start one
//   silent       alive and looping, but no work moved for a long time and nothing explains it -> restart (and say so)
//   held         the owner stopped or paused it: never touched, never restarted
//   healthy      everything else, including legitimate waiting (usage limit rest, back-off, cool-down)
// Recovery is bounded (a few restarts per window, then it stops and tells the owner once) and never changes the queue,
// the owner's controls or any repository.
import fs from "node:fs";
import path from "node:path";
import type { Limits } from "./controller.ts";
import { makeMessage } from "./protocol.ts";
import type { Store } from "./store.ts";
import { stillRunning } from "../shared/running.ts";

export interface LoopInfo {
  /** Set while controller.run is in progress; cleared when it returns. */
  runningSince?: string;
  finishedAt?: string;
  /** Last outcome kind ("cycle_done", "waiting", "failed", ...). */
  outcome?: string;
  /** When the daemon plans to look again after a sleep. */
  wakeAt?: string;
}

export function readLoop(store: Store): LoopInfo | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(store.dir, "loop.json"), "utf8")) as LoopInfo;
  } catch {
    return undefined;
  }
}

export function writeLoop(store: Store, info: LoopInfo): void {
  const f = path.join(store.dir, "loop.json");
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info));
  fs.renameSync(tmp, f);
}

export interface WatchdogOptions {
  /** Extra quiet time tolerated beyond a step's own time limit (minutes). */
  marginMin: number;
  /** Alive and looping but no work moved for this long (minutes) with no reason: silent. */
  silentMin: number;
  /** A lock heartbeat older than this means the process is frozen or gone (minutes). */
  heartbeatMin: number;
}
export const DEFAULT_WATCHDOG: WatchdogOptions = { marginMin: 10, silentMin: 240, heartbeatMin: 15 };

export type Verdict = "healthy" | "held" | "not_running" | "stalled" | "silent";
export interface Assessment {
  verdict: Verdict;
  action: "none" | "start" | "restart";
  reasons: string[];
  pid?: number;
}

const MIN = 60_000;

/** What the controller's own files say, judged at `now`. Pure apart from reading the store and one liveness probe. */
export function assess(store: Store, now: Date, limits: Limits, opts: WatchdogOptions = DEFAULT_WATCHDOG, alive: (pid: number, since?: number) => boolean = stillRunning): Assessment {
  const t = now.getTime();
  const control = store.control();
  if (control.mode !== "run" && control.by !== "controller") {
    return { verdict: "held", action: "none", reasons: [`${control.mode} by ${control.by}${control.reason ? `: ${control.reason}` : ""}`] };
  }
  const lock = store.lockInfo();
  if (!lock || !alive(lock.pid)) return { verdict: "not_running", action: "start", reasons: [lock ? `process ${lock.pid} is gone` : "no controller holds the lock"] };
  const base = { pid: lock.pid };
  const beat = t - Date.parse(lock.heartbeat);
  if (beat > opts.heartbeatMin * MIN) {
    // A program that began after the last beat got the dead controller's number: it is never stopped (E-1551).
    if (!alive(lock.pid, Date.parse(lock.heartbeat))) return { verdict: "not_running", action: "start", reasons: [`process ${lock.pid} is another program by now`] };
    return { verdict: "stalled", action: "restart", ...base, reasons: [`process ${lock.pid} has not beaten for ${Math.round(beat / MIN)} min (limit ${opts.heartbeatMin})`] };
  }
  const state = store.loadState(now);
  const loop = readLoop(store);
  const margin = opts.marginMin * MIN;
  if (loop?.runningSince && !loop.finishedAt) {
    // A run is in progress. Each step has its own limit; the clock restarts whenever a step saves its checkpoint.
    const lastMsg = store.messages(1)[0]?.at;
    const progress = Math.max(Date.parse(loop.runningSince), Date.parse(state.updatedAt), lastMsg ? Date.parse(lastMsg) : 0);
    const stepLimit = { idle: limits.timeoutMs.gpt, decide: limits.timeoutMs.gpt, implement: limits.timeoutMs.claude, verify: 2 * limits.timeoutMs.codex, audit: limits.timeoutMs.codex }[state.step];
    const quiet = t - progress;
    if (quiet > stepLimit + margin) {
      return { verdict: "stalled", action: "restart", ...base, reasons: [`step "${state.step}" made no progress for ${Math.round(quiet / MIN)} min (its limit is ${Math.round(stepLimit / MIN)} + ${opts.marginMin})`] };
    }
    return { verdict: "healthy", action: "none", ...base, reasons: [`running step "${state.step}", quiet ${Math.round(quiet / MIN)} min`] };
  }
  if (loop?.wakeAt && t > Date.parse(loop.wakeAt) + margin) {
    return { verdict: "stalled", action: "restart", ...base, reasons: [`the loop was due to wake at ${loop.wakeAt} and has not (${Math.round((t - Date.parse(loop.wakeAt)) / MIN)} min late)`] };
  }
  // Looping normally. Silent means: no step started for a long time with no reason that explains it.
  const resting = Object.values(state.rests).some((r) => Date.parse(r.until) > t);
  if (resting || loop?.outcome === "waiting") return { verdict: "healthy", action: "none", ...base, reasons: ["waiting for a usage limit or allowance to lift"] };
  if (state.failures.consecutive > 0 || control.mode !== "run") return { verdict: "healthy", action: "none", ...base, reasons: ["backing off after a failure or cooling down"] };
  // Work moved = a queue item changed status, or a restart gave the controller a fresh chance (so it is not restarted in a loop).
  const lastRestart = readBook(store).restarts.map((r) => Date.parse(r));
  const lastWork = Math.max(0, ...store.loadQueue().items.flatMap((i) => i.history.map((h) => Date.parse(h.at))), ...lastRestart);
  const quiet = t - lastWork;
  if (quiet > opts.silentMin * MIN) {
    return { verdict: "silent", action: "restart", ...base, reasons: [`alive and looping, but nothing moved for ${Math.round(quiet / MIN)} min with no limit, rest or failure to explain it`] };
  }
  return { verdict: "healthy", action: "none", ...base, reasons: [`last movement ${Math.round(quiet / MIN)} min ago`] };
}

function readBook(store: Store): { restarts: string[]; gaveUp?: string } {
  try {
    return JSON.parse(fs.readFileSync(path.join(store.dir, "watchdog.json"), "utf8"));
  } catch {
    return { restarts: [] };
  }
}

export interface RecoverDeps {
  kill: (pid: number) => Promise<void>;
  /** Starts the daemon detached; resolves once it was launched (not once it is healthy). */
  start: () => Promise<void>;
  now: Date;
  /** Restarts allowed per window before the watchdog gives up and tells the owner once. */
  maxRestarts?: number;
  windowMin?: number;
}

/** Applies an assessment: bounded restarts, recorded in `watchdog.json`, told to the owner in the controller's own log. */
export async function recover(store: Store, a: Assessment, deps: RecoverDeps): Promise<{ done: boolean; note: string }> {
  if (a.action === "none") return { done: false, note: "nothing to do" };
  const file = path.join(store.dir, "watchdog.json");
  const book = readBook(store);
  const windowMs = (deps.windowMin ?? 360) * MIN;
  const recent = book.restarts.filter((r) => deps.now.getTime() - Date.parse(r) < windowMs);
  const max = deps.maxRestarts ?? 4;
  const save = () => fs.writeFileSync(file, JSON.stringify({ ...book, restarts: recent }));
  if (recent.length >= max) {
    if (!book.gaveUp || deps.now.getTime() - Date.parse(book.gaveUp) > windowMs) {
      book.gaveUp = deps.now.toISOString();
      store.log(makeMessage({ from: "controller", to: "owner", type: "OWNER_ACTION_REQUIRED", priority: "P1", objective: "Watchdog stopped restarting the controller", context: `${recent.length} restarts in ${deps.windowMin ?? 360} min (${a.verdict}: ${a.reasons.join("; ")}). Something restarts it into the same fault; look at daemon.log.`.slice(0, 2000), status: "new" }, deps.now));
    }
    save();
    return { done: false, note: `restart limit reached (${recent.length} in the window)` };
  }
  if (a.action === "restart" && a.pid) {
    await deps.kill(a.pid);
    store.releaseLock(a.pid);
  }
  await deps.start();
  recent.push(deps.now.toISOString());
  save();
  store.log(makeMessage({ from: "controller", to: "owner", type: "OWNER_ACTION_REQUIRED", priority: "P3", objective: `Watchdog ${a.action === "start" ? "started" : "restarted"} the controller (${a.verdict})`, context: `${a.reasons.join("; ")}. Nothing is needed from the owner.`.slice(0, 2000), status: "done" }, deps.now));
  return { done: true, note: `${a.action}: ${a.reasons.join("; ")}` };
}
