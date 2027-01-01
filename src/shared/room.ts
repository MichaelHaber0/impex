// Memory of a small service (E-2244): is there room for a program beside it, and the settings with which memory comes back at once.
import { accessSync, constants, readFileSync } from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";

const MB = 1024 * 1024;
/** What this process itself takes on while the program runs: up to 12 MB in a tenth of a second (measured 2026-12-27, 25 people). */
const GROWTH = 12 * MB;
/** A service that may use less than this in all is a small one. */
const SMALL = 300 * MB;

/**
 * V8 looks for what is no longer used when it likes, not when others need the room. A small collection takes 1 ms, a whole one 25.
 * "back": the whole one, and the room for new things is made small again (0.12 s). V8 never does that by itself: after a start, or one
 * job, its 128 MB stayed with the process for as long as it ran (E-2983).
 */
export const tidyUp = (() => {
  let gc: ((o?: { type: "minor" | "major", flavor?: "last-resort" }) => void) | undefined;
  return (whole: boolean | "back" = false): void => {
    if (!gc) { v8.setFlagsFromString("--expose-gc"); gc = vm.runInNewContext("gc") as NonNullable<typeof gc>; v8.setFlagsFromString("--no-expose-gc"); }
    if (whole === "back") gc({ type: "major", flavor: "last-resort" }); else if (whole) gc(); else gc({ type: "minor" });
  };
})();

/** The room V8 holds for new things, in bytes. It grows to 128 MB under work on a computer with much memory and is not given back. */
export const youngRoom = (): number => v8.getHeapSpaceStatistics().find((s) => s.space_name === "new_space")?.space_size ?? 0;

/** From this much on the room for new things is worth giving back. */
const YOUNG_WORTH = 8 * MB;

/** A process that used more than this share of the time since the last look is at work, whether or not a job is counted. */
const WORKING = 0.05;
const worked = (): number => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

/**
 * Memory goes back to the computer when IMPEX has nothing to do (E-2983): measured on a start with 16 GB, 318 MB became 180, and the
 * same again after a job. Looked at twice a minute; done only after `quietMs` without work, so no job waits for it. Work is a job that
 * `busy` knows, and anything else that takes more than a twentieth of a processor (a download, a film being cut): `cpu` is the
 * milliseconds worked. A quiet Dive session or call takes less (2 %, review of PR 527) and is not seen: one collection can fall into
 * it after a busy spell, 0.1 s with 60 MB in use, 0.8 s with 300 MB. Sound comes that much later, nothing is lost.
 */
export function givesBackWhenIdle(o: { busy: () => boolean; everyMs?: number; quietMs?: number; young?: () => number; tidy?: () => void; now?: () => number; cpu?: () => number }): { look(): boolean; stop(): void } {
  const now = o.now ?? Date.now, young = o.young ?? youngRoom, tidy = o.tidy ?? (() => tidyUp("back")), quietMs = o.quietMs ?? 30_000, cpu = o.cpu ?? worked;
  let quietSince = now(), lookedAt = now(), workedThen = cpu();
  const look = (): boolean => {
    const t = now(), c = cpu(), working = t > lookedAt && (c - workedThen) / (t - lookedAt) > WORKING;
    lookedAt = t; workedThen = c;
    if (o.busy() || working) { quietSince = t; return false; }
    if (t - quietSince < quietMs || young() < YOUNG_WORTH) return false;
    try { tidy(); } catch { return false; } // never in the way
    return true;
  };
  const timer = setInterval(look, o.everyMs ?? 30_000);
  timer.unref();
  return { look, stop: () => clearInterval(timer) };
}

/** What this process wrote. The pages of files (Node itself) do not count: they are given back when others need the room. */
export function ownMemory(): number {
  try { return Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync("/proc/self/status", "utf8"))![1]) * 1024; } catch { return process.memoryUsage().rss; }
}

/** Whether a program that uses `bytes` fits beside this process within `may`. What is no longer used is cleared away before the answer is no. */
export function roomBeside(bytes: number, may: number, own: () => number = ownMemory, tidy: () => void = () => tidyUp(true)): boolean {
  if (freeBeside(may, own) >= bytes) return true;
  tidy();
  return freeBeside(may, own) >= bytes;
}
/** What a program beside this process may take within `may`. */
export const freeBeside = (may: number, own: () => number = ownMemory): number => may - own() - GROWTH;

/**
 * V8 turns a large word pattern into its own short code first and works that over: one pattern that looks for promised reminders took
 * 21 MB and 0.13 s for it, at the first text after a start, more than was free while a voice note was open. Translated at once
 * into machine code it takes no measurable memory and 0.01 s (E-2244). Only on the command line: switched while Node runs
 * (`v8.setFlagsFromString`), the next use of a pattern that had been used once ended the process (segmentation fault, 80 of 80).
 */
export const SMALL_FLAGS: readonly string[] = ["--no-regexp-tier-up"];

/**
 * How the C library has to run in a service with little memory. Without them it keeps what the program has given back, and a few
 * files fill the service (E-1502). 65536: the pieces a download arrives in have that size and went into the part it keeps (E-2244).
 * The same values stand in deploy/impex-public-memory.conf.
 */
export const MEMORY_SETTINGS: Readonly<Record<string, string>> = { MALLOC_ARENA_MAX: "2", MALLOC_TRIM_THRESHOLD_: "131072", MALLOC_MMAP_THRESHOLD_: "65536" };

/** How a small service should have been started; undefined when it was, or has memory enough. */
export function smallServiceStart(env: Record<string, string | undefined>, flags: readonly string[] = process.execArgv, may = process.constrainedMemory()): { env: Record<string, string>; flags: string[] } | undefined {
  if (!(may > 0 && may < SMALL)) return undefined;
  const missing = SMALL_FLAGS.filter((f) => !flags.includes(f));
  if (!missing.length && Object.entries(MEMORY_SETTINGS).every(([k, v]) => env[k] === v)) return undefined;
  return { env: { ...Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined)), ...MEMORY_SETTINGS }, flags: [...flags, ...missing] };
}

/**
 * Both are read once, when a process begins: so this one begins again, as the same process (the same number, so systemd sees no
 * restart), before it has opened anything. Where Node cannot do that, or its own file is gone, it goes on and says so.
 */
export function withMemorySettings(env: Record<string, string | undefined>, warn: (text: string) => void): void {
  const next = process.platform === "linux" ? smallServiceStart(env) : undefined;
  if (!next) return;
  // The access check: Node ends itself, without an error to catch, where the program file cannot be run.
  try { accessSync(process.execPath, constants.X_OK); process.execve!(process.execPath, [process.execPath, ...next.flags, ...process.argv.slice(1)], next.env); }
  catch (e) { warn(`This service has little memory and could not start itself with the settings for that (${(e as Error).message}): a few files at once can end it. Install deploy/impex-public-memory.conf for its unit.`); }
}
