// The restart helper (ADR-0029). Started, detached, by an IMPEX that is about to restart itself: waits for
// that process to end, starts the program again, and checks that it answers on its port. If the new code
// does not start, the source files of the open change set are put back and the program is started again.
// Deliberately tiny and dependent on almost nothing, so a broken change cannot break the way back.
//
// 2026-12-02: a restart left IMPEX down for 7 minutes (the old process ended at 03:02, nothing started until the desktop
// app's own check at 03:09). The helper started the program once, with its output thrown away, and gave up when that one
// start failed for a reason that had nothing to do with the code (the old process or its lock still there, the port
// still held): no retry, and no record of why. Now every start is retried with growing waits, the old process is made
// sure to be gone before each, a copy that is already answering (the desktop app started one) is accepted instead of
// starting a second, the program's own output and every step go to data/relaunch-last.log, and the outcome is written
// into the restart marker so the next start tells Michael when it took retries or did not come back by itself.
//
// 2026-12-23 (E-1720): a good change was undone after four starts that a taken port or a wrong setting had turned away. Such a start
// ends with an exit code of its own, and the change stays.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { restoreSet } from "../self/journal.ts";
import { stillRunning } from "../shared/running.ts";
import { TURNED_AWAY_CODE } from "../shared/stopping.ts";
import type { RestartJob, UpdateMarker } from "../self/restart.ts";

export interface Started { exitCode: number | null; pid?: number | undefined }

export interface RelaunchDeps {
  alive(pid: number): boolean;
  /** Whether the program under this number is not the old IMPEX: it began after the restart was asked for (E-1551). */
  reused(pid: number): boolean;
  kill(pid: number): void;
  sleep(ms: number): Promise<void>;
  /** Start the program; its output goes to the log. */
  start(): Started;
  /** Does something answer /health on the port (before `withinMs`, or at once)? Stops early when `child` has exited. */
  answers(withinMs: number, child?: Started): Promise<boolean>;
  restore(): string[];
  log(line: string): void;
  /** Merge the outcome into the restart marker. */
  mark(patch: Partial<UpdateMarker>): void;
}

/** Waits between start attempts: a port or lock the old process held is usually free again within seconds. */
export const RETRY_WAITS_MS = [3_000, 10_000, 30_000];
export const ANSWER_WITHIN_MS = 90_000;

async function gone(pid: number, d: RelaunchDeps): Promise<void> {
  for (let i = 0; i < 60 && d.alive(pid); i++) await d.sleep(500);
  if (!d.alive(pid)) return;
  if (d.reused(pid)) return d.log(`process ${pid} is another program by now; the old one is gone`);
  d.log(`old process ${pid} still running after 30 s: stopping it`);
  try { d.kill(pid); } catch { /* already gone */ }
  for (let i = 0; i < 20 && d.alive(pid); i++) await d.sleep(500);
  if (d.alive(pid)) d.log(`old process ${pid} is still running; starting anyway`);
  await d.sleep(1_500);
}

/** Start until it answers: the first try and RETRY_WAITS_MS more. "turned away": every one of them, for a reason outside the code. */
async function startUntilUp(d: RelaunchDeps, label: string, tries: { n: number }): Promise<"up" | "down" | "turned away"> {
  let turnedAway = true;
  for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
    if (attempt > 0) await d.sleep(RETRY_WAITS_MS[attempt - 1]!);
    // Someone else (the desktop app's check, Michael) may have started it meanwhile: never a second copy.
    if (await d.answers(0)) {
      d.log(`${label}: IMPEX already answers on its port; not starting another copy`);
      return "up";
    }
    tries.n += 1;
    const child = d.start();
    d.log(`${label}: start ${attempt + 1} (pid ${child.pid ?? "?"})`);
    if (await d.answers(ANSWER_WITHIN_MS, child)) {
      d.log(`${label}: up after start ${attempt + 1}`);
      return "up";
    }
    d.log(`${label}: start ${attempt + 1} did not answer${child.exitCode !== null ? ` (it exited with code ${child.exitCode})` : ""}`);
    turnedAway &&= child.exitCode === TURNED_AWAY_CODE;
    try { if (child.exitCode === null && child.pid) d.kill(child.pid); } catch { /* it had stopped by itself */ }
    await d.sleep(1_000);
  }
  return turnedAway ? "turned away" : "down";
}

/** The whole restart. Never throws. Its last line is the outcome: the desktop window waits for it (keeper.cjs). */
export async function relaunch(job: Pick<RestartJob, "pid">, d: RelaunchDeps): Promise<"up" | "rolled-back" | "failed"> {
  const outcome = await restart(job, d);
  d.log(`restart over: ${outcome}`);
  return outcome;
}

async function restart(job: Pick<RestartJob, "pid">, d: RelaunchDeps): Promise<"up" | "rolled-back" | "failed"> {
  d.log(`restart of pid ${job.pid} begins`);
  await gone(job.pid, d);
  const tries = { n: 0 };
  const came = await startUntilUp(d, "new code", tries);
  if (came === "up") {
    if (tries.n > 1) d.mark({ relaunchTries: tries.n });
    return "up";
  }
  if (came === "turned away") d.log("every start was turned away for a reason outside the code: the change stays");
  const restored = came === "turned away" ? [] : d.restore();
  if (restored.length > 0) {
    d.log(`new code did not start: put back ${restored.length} file(s)`);
    d.mark({ rolledBack: true, restored });
    const ok = (await startUntilUp(d, "previous code", tries)) === "up";
    if (!ok) d.mark({ relaunchFailed: true, relaunchTries: tries.n });
    return ok ? "rolled-back" : "failed";
  }
  d.log(`gave up after ${tries.n} starts; the program's own output is above`);
  d.mark({ relaunchFailed: true, relaunchTries: tries.n });
  return "failed";
}

export const RELAUNCH_LOG = "relaunch-last.log";

/** The real helper's means: processes, the port, the undo journal, data/relaunch-last.log and the marker. */
export function realDeps(job: RestartJob): RelaunchDeps {
  const logFile = path.join(job.dataDir, RELAUNCH_LOG);
  try { fs.mkdirSync(job.dataDir, { recursive: true }); fs.writeFileSync(logFile, ""); } catch { /* the log never stops a restart */ }
  const log = (line: string) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* idem */ } };
  return {
    alive(pid) {
      try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
    },
    reused: (pid) => job.at !== undefined && !stillRunning(pid, Date.parse(job.at)),
    kill: (pid) => void process.kill(pid),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    start() {
      let out: number | "ignore" = "ignore";
      try { out = fs.openSync(logFile, "a"); } catch { /* no log: still start */ }
      const child = spawn(process.execPath, [job.entry, ...job.args], {
        cwd: job.root, detached: true, stdio: ["ignore", out, out], windowsHide: true,
        env: { ...job.env, IMPEX_NO_WINDOW: "1" }, // the chat window is already open and reconnects
      });
      child.on("error", (e) => log(`start failed: ${e.message}`));
      child.unref();
      if (typeof out === "number") try { fs.closeSync(out); } catch { /* the child has its own copy */ }
      return child;
    },
    async answers(withinMs, child) {
      const end = Date.now() + withinMs;
      for (;;) {
        try {
          if ((await fetch(`http://127.0.0.1:${job.port}/health`, { signal: AbortSignal.timeout(1_500) })).ok) return true;
        } catch { /* not up yet */ }
        if (child && child.exitCode !== null) return false; // it stopped: no point in waiting
        if (Date.now() >= end) return false;
        await new Promise((r) => setTimeout(r, 700));
      }
    },
    restore() {
      const restored = restoreSet(job.root, job.currentSet);
      if (restored.length) fs.rmSync(job.currentSet, { recursive: true, force: true });
      return restored;
    },
    log,
    mark(patch) {
      const file = path.join(job.dataDir, "self-update.json");
      let marker: UpdateMarker = { note: "", at: new Date().toISOString() };
      try { marker = JSON.parse(fs.readFileSync(file, "utf8")) as UpdateMarker; } catch { /* no marker: write a fresh one */ }
      try { fs.writeFileSync(file, JSON.stringify({ ...marker, ...patch }, null, 1), "utf8"); } catch { /* idem */ }
    },
  };
}

const raw = process.env.IMPEX_RELAUNCH;
if (raw) {
  const job = JSON.parse(raw) as RestartJob;
  await relaunch(job, realDeps(job));
}
