// Memory of a small service (E-2244): is there room for a program beside it, and the settings with which memory comes back at once.
import { accessSync, constants, readFileSync } from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";

const MB = 1024 * 1024;
/** What this process itself takes on while the program runs: up to 12 MB in a tenth of a second (measured 2026-12-27, 25 people). */
const GROWTH = 12 * MB;
/** A service that may use less than this in all is a small one. */
const SMALL = 300 * MB;

/** V8 looks for what is no longer used when it likes, not when others need the room. A small collection takes 1 ms, a whole one 25. */
export const tidyUp = (() => {
  let gc: ((o?: { type: "minor" }) => void) | undefined;
  return (whole = false): void => {
    if (!gc) { v8.setFlagsFromString("--expose-gc"); gc = vm.runInNewContext("gc") as NonNullable<typeof gc>; v8.setFlagsFromString("--no-expose-gc"); }
    if (whole) gc(); else gc({ type: "minor" });
  };
})();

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
