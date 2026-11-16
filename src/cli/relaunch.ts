// The restart helper (ADR-0029). Started, detached, by an IMPEX that is about to restart itself: waits for
// that process to end, starts the program again, and checks that it answers on its port. If the new code
// does not start, the source files of the open change set are put back and the program is started again.
// Deliberately tiny and dependent on almost nothing, so a broken change cannot break the way back.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { restoreSet } from "../self/journal.ts";
import type { RestartJob, UpdateMarker } from "../self/restart.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function answers(port: number, withinMs: number, child: { exitCode: number | null }): Promise<boolean> {
  const end = Date.now() + withinMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_500) })).ok) return true;
    } catch {
      // not up yet
    }
    if (child.exitCode !== null) return false; // it stopped: no point in waiting
    await sleep(700);
  }
  return false;
}

function start(job: RestartJob) {
  const child = spawn(process.execPath, [job.entry, ...job.args], {
    cwd: job.root, detached: true, stdio: "ignore", windowsHide: true,
    env: { ...job.env, IMPEX_NO_WINDOW: "1" }, // the chat window is already open and reconnects
  });
  child.on("error", () => {});
  child.unref();
  return child;
}

const raw = process.env.IMPEX_RELAUNCH;
if (raw) {
  const job = JSON.parse(raw) as RestartJob;
  for (let i = 0; i < 60 && alive(job.pid); i++) await sleep(500);
  if (alive(job.pid)) {
    try {
      process.kill(job.pid);
    } catch {
      // already gone
    }
    await sleep(1_500);
  }
  let child = start(job);
  if (!(await answers(job.port, 90_000, child))) {
    try {
      if (child.pid) process.kill(child.pid);
    } catch {
      // it had stopped by itself
    }
    await sleep(1_000);
    const restored = restoreSet(job.root, job.currentSet);
    if (restored.length > 0) {
      fs.rmSync(job.currentSet, { recursive: true, force: true });
      const file = path.join(job.dataDir, "self-update.json");
      let marker: UpdateMarker = { note: "", at: new Date().toISOString() };
      try {
        marker = JSON.parse(fs.readFileSync(file, "utf8")) as UpdateMarker;
      } catch {
        // no marker: write a fresh one
      }
      fs.writeFileSync(file, JSON.stringify({ ...marker, rolledBack: true, restored }, null, 1), "utf8");
      child = start(job);
      await answers(job.port, 90_000, child);
    }
  }
}
