// The window keeps IMPEX running (ADR-0381, E-1553). 2026-12-22 on the owner's PC: one refused start and the window said
// "Reopen IMPEX to retry startup" for good; earlier that day IMPEX was gone for four hours and nothing started it again.
// Real module, pretend clock and programs. The real Electron window was run by hand (docs/decisions/0381).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { relaunch, type RelaunchDeps } from "../../src/cli/relaunch.ts";

interface Shown { state: string; why?: string }
interface Keeper { now(): Promise<unknown>; stop(): void }
interface KeeperModule {
  createKeeper(o: {
    healthy: () => Promise<boolean>; start: () => EventEmitter; restarting?: () => boolean; why?: () => string;
    show?: (s: Shown) => void; tell?: (why: string) => void; wait: (fn: () => void, ms: number) => unknown; cancel: (t: unknown) => void;
  }): Keeper;
  createOutput(file: string): { open(now?: Date): number | "ignore"; lastWords(): string };
  helperAtWork(file: string, now?: number): boolean;
  RETRY_MS: readonly number[];
}
const { createKeeper, createOutput, helperAtWork, RETRY_MS } = createRequire(import.meta.url)("../../src/desktop/electron/keeper.cjs") as KeeperModule;

/** A pretend PC: a clock that moves when told, one IMPEX that answers when `answers` says so, and the starts that were made. */
function pc(o: { restarting?: () => boolean } = {}) {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const starts: Array<{ at: number; child: EventEmitter }> = [];
  const shown: Array<Shown & { at: number }> = [];
  const told: string[] = [];
  const world = { answers: false, why: "" };
  const keeper = createKeeper({
    healthy: async () => world.answers,
    start: () => { const child = new EventEmitter(); starts.push({ at: t, child }); return child; },
    why: () => world.why,
    show: (s) => void shown.push({ ...s, at: t }),
    tell: (why) => void told.push(why),
    ...(o.restarting ? { restarting: o.restarting } : {}),
    wait: (fn, ms) => { const timer = { at: t + ms, fn }; timers.push(timer); return timer; },
    cancel: (timer) => { const i = timers.indexOf(timer as { at: number; fn: () => void }); if (i >= 0) timers.splice(i, 1); },
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  return {
    world, starts, shown, told, keeper, settle,
    /** Let `ms` pass, timer by timer. */
    async pass(ms: number) {
      const end = t + ms;
      await settle();
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        t = next.at;
        next.fn();
        await settle();
      }
      t = end;
    },
    /** The newest start ends. */
    async ends(code: number | null) { starts.at(-1)!.child.emit("exit", code); await settle(); },
    last: () => shown.at(-1),
  };
}

test("a start that is refused is tried again by itself, after growing waits, and the window says why", async () => {
  const p = pc();
  await p.keeper.now();
  assert.equal(p.starts.length, 1, "the window starts IMPEX when nothing answers");
  assert.equal(p.last()?.state, "starting");
  p.world.why = "IMPEX is already running (pid 18864)";
  await p.ends(1);
  assert.deepEqual({ state: p.last()?.state, why: p.last()?.why }, { state: "failed", why: "IMPEX is already running (pid 18864)" });
  for (const ms of RETRY_MS) {
    const before: number = p.starts.length;
    await p.pass(ms - 100);
    assert.equal(p.starts.length, before, `not before ${ms} ms`);
    await p.pass(200);
    assert.equal(p.starts.length, before + 1, `again after ${ms} ms`);
    await p.ends(1);
  }
  const n = p.starts.length;
  await p.pass(RETRY_MS.at(-1)! + 100);
  assert.equal(p.starts.length, n + 1, "and on, at the longest wait, never giving up");
  p.world.answers = true;
  await p.pass(1_000);
  assert.equal(p.last()?.state, "up");
});

test("the owner is told once per outage, after three failures in a row, also when the window is hidden", async () => {
  const p = pc();
  await p.keeper.now();
  p.world.why = "The disk is full.";
  await p.ends(1);
  await p.pass(RETRY_MS[0]! + 100);
  await p.ends(1);
  assert.deepEqual(p.told, [], "twice may pass by itself");
  for (let i = 1; i < 12; i++) { await p.pass(61_000); await p.ends(1); }
  assert.deepEqual(p.told, ["The disk is full."]);
  await p.pass(61_000);
  p.world.answers = true;
  await p.pass(6 * 60_000);
  p.world.answers = false;
  p.world.why = "the next outage";
  await p.ends(1);
  for (let i = 0; i < 3; i++) { await p.pass(61_000); await p.ends(1); }
  assert.deepEqual(p.told, ["The disk is full.", "the next outage"]);
});

test("one start at a time: a slow one is waited for, whatever the owner clicks, and the window says that it takes long", async () => {
  const p = pc();
  await p.keeper.now();
  await p.pass(60_000);
  assert.equal(p.last()?.state, "starting", "a start takes up to half a minute on the owner's PC");
  await p.pass(3 * 60_000);
  assert.equal(p.last()?.state, "slow");
  await p.keeper.now();
  await p.keeper.now();
  assert.equal(p.starts.length, 1);
  p.world.answers = true;
  await p.pass(1_000);
  assert.equal(p.last()?.state, "up");
});

test("IMPEX is only shown, not started, when it runs already", async () => {
  const p = pc();
  p.world.answers = true;
  await p.keeper.now();
  await p.pass(60_000);
  assert.equal(p.starts.length, 0);
  assert.equal(p.last()?.state, "up");
});

test("IMPEX that broke while running is started again within seconds", async () => {
  const p = pc();
  await p.keeper.now();
  p.world.answers = true;
  await p.pass(30_000);
  p.world.answers = false;
  await p.ends(1);
  await p.pass(10_000);
  assert.equal(p.starts.length, 2);
  p.world.answers = true;
  await p.pass(1_000);
  p.world.answers = false;
  await p.ends(null); // killed by a signal
  await p.pass(10_000);
  assert.equal(p.starts.length, 3);
});

test("IMPEX that breaks again and again soon after its start is started at growing waits; a long run clears that", async () => {
  const p = pc();
  await p.keeper.now();
  for (const ms of [...RETRY_MS, RETRY_MS.at(-1)!]) {
    p.world.answers = true;
    await p.pass(20_000);
    p.world.answers = false;
    const before = p.starts.length;
    await p.ends(1);
    await p.pass(ms - 100);
    assert.equal(p.starts.length, before, `not before ${ms} ms`);
    await p.pass(200);
    assert.equal(p.starts.length, before + 1, `after ${ms} ms`);
  }
  p.world.answers = true;
  await p.pass(6 * 60_000);
  p.world.answers = false;
  const before = p.starts.length;
  await p.ends(1);
  await p.pass(RETRY_MS[0]! + 100);
  assert.equal(p.starts.length, before + 1, "it had run well for minutes: at once again");
});

test("IMPEX that ended because it was asked to, or that another program had started, gets a minute to come back by itself", async () => {
  for (const mine of [true, false]) {
    const p = pc();
    p.world.answers = !mine;
    await p.keeper.now();
    p.world.answers = true;
    await p.pass(30_000);
    const before = p.starts.length;
    assert.equal(before, mine ? 1 : 0);
    p.world.answers = false;
    if (mine) await p.ends(0);
    await p.pass(45_000);
    assert.equal(p.starts.length, before, "a restart that is about to begin is not disturbed");
    await p.pass(45_000);
    assert.equal(p.starts.length, before + 1, "nobody brought it back: the window does");
  }
});

test("a short silence of an IMPEX that another program started is no reason to start one", async () => {
  const p = pc();
  p.world.answers = true;
  await p.keeper.now();
  for (let i = 0; i < 20; i++) {
    p.world.answers = false;
    await p.pass(30_000);
    p.world.answers = true;
    await p.pass(30_000);
  }
  assert.equal(p.starts.length, 0);
});

test("nothing is started while the restart helper is at work, however long it takes", async () => {
  let helper = true;
  const p = pc({ restarting: () => helper });
  await p.keeper.now();
  await p.pass(10 * 60_000);
  assert.equal(p.starts.length, 0);
  helper = false;
  await p.pass(15_000);
  assert.equal(p.starts.length, 1);
});

test("the helper is at work from its first line to its last, as the real helper writes them", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-helper-log-")), "relaunch-last.log");
  assert.equal(helperAtWork(file), false, "no restart yet");
  const seen: boolean[] = [];
  const d: RelaunchDeps = {
    alive: () => false, reused: () => false, kill: () => {}, sleep: async () => {}, restore: () => [], mark: () => {},
    start: () => { fs.appendFileSync(file, "MCP: browser (32 tools)\nIMPEX is running: restart over: is what it might print\n"); return { exitCode: null, pid: 7 }; },
    answers: async (withinMs) => withinMs > 0,
    log: (l) => { fs.appendFileSync(file, `${new Date().toISOString()} ${l}\n`); seen.push(helperAtWork(file)); },
  };
  assert.equal(await relaunch({ pid: 1 }, d), "up");
  assert.ok(seen.length >= 3, `${seen.length} lines`);
  assert.deepEqual([seen.slice(0, -1).every(Boolean), seen.at(-1)], [true, false], fs.readFileSync(file, "utf8"));
  // A helper that was itself killed says nothing more: after two quiet minutes the window goes on without it.
  fs.writeFileSync(file, `${new Date().toISOString()} restart of pid 1 begins\n`);
  assert.equal(helperAtWork(file), true);
  assert.equal(helperAtWork(file, Date.now() + 121_000), false);
});

test("a click on the icon tries at once instead of waiting out the pause", async () => {
  const p = pc();
  await p.keeper.now();
  for (let i = 0; i < RETRY_MS.length; i++) { await p.ends(1); await p.pass(RETRY_MS[i]! + 100); }
  await p.ends(1);
  const n = p.starts.length;
  await p.keeper.now();
  assert.equal(p.starts.length, n + 1);
});

test("after Quit nothing is started any more", async () => {
  const p = pc();
  await p.keeper.now();
  p.keeper.stop();
  await p.ends(1);
  await p.pass(10 * 60_000);
  assert.equal(p.starts.length, 1);
});

test("a start that cannot even be made (no such program) counts as one that failed", async () => {
  const p = pc();
  await p.keeper.now();
  p.starts[0]!.child.emit("error", new Error("spawn node ENOENT"));
  await p.settle();
  assert.equal(p.last()?.state, "failed");
  await p.pass(RETRY_MS[0]! + 100);
  assert.equal(p.starts.length, 2);
});

test("what IMPEX prints is kept, run after run, in a file that stays small; its last words are the newest run's", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-window-"));
  const file = path.join(dir, "IMPEX", "impex-output.log");
  const out = createOutput(file);
  assert.equal(out.lastWords(), "", "no file yet");
  const run = (text: string, at: string) => { const fd = out.open(new Date(at)) as number; fs.writeSync(fd, text); fs.closeSync(fd); };
  run("FATAL ERROR: Reached heap limit\n", "2026-12-22T18:50:00Z");
  run("\nIMPEX is already running (pid 18864); use self_restart.\n  What to do: Use the IMPEX window that is already open.\n", "2026-12-22T23:19:00Z");
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /2026-12-22T18:50:00\.000Z[\s\S]*FATAL ERROR[\s\S]*2026-12-22T23:19:00\.000Z[\s\S]*already running/, "the run before is still there");
  assert.equal(out.lastWords(), "IMPEX is already running (pid 18864); use self_restart.\nWhat to do: Use the IMPEX window that is already open.");
  run("", "2026-12-22T23:20:00Z");
  assert.equal(out.lastWords(), "", "a run that said nothing does not borrow the words of the one before");
  run("x".repeat(2_000_000), "2026-12-23T00:00:00Z");
  assert.ok(out.lastWords().length <= 400);
  run("hello\n", "2026-12-23T01:00:00Z");
  assert.ok(fs.statSync(file).size < 300_000, `${fs.statSync(file).size} bytes`);
  assert.equal(out.lastWords(), "hello");
});

test("the last words say what went wrong, not the lines around it", () => {
  const out = createOutput(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-window-")), "impex-output.log"));
  const says = (text: string) => { const fd = out.open() as number; fs.writeSync(fd, text); fs.closeSync(fd); return out.lastWords(); };
  // What IMPEX and Node really printed in these cases (container, 2026-12-22).
  assert.equal(says([
    "! No free model key yet: IMPEX runs on open endpoints that need no sign-up.", "MCP: browser (32 tools)", "",
    "IMPEX could not start because its port is already in use. Most likely another IMPEX is already running.",
    "  What to do: Look for the IMPEX window or the system tray icon and use that one.",
    "  (Technical detail: listen EADDRINUSE: address already in use 127.0.0.1:7791)", "",
  ].join("\n")).split("\n")[0], "IMPEX could not start because its port is already in use. Most likely another IMPEX is already running.");
  assert.equal(says([
    "IMPEX is running: HTTP API on http://127.0.0.1:7791. Ctrl+C to stop.", "TypeError: x is not a function",
    "    at breakSomething (file:///C:/impex-core/src/photon/channel.ts:212:9)", "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
    "IMPEX stopped: an error nobody caught (unhandledRejection).", "",
  ].join("\n")), "TypeError: x is not a function");
  assert.equal(says([
    "", "<--- Last few GCs --->", "", "[4210:0x3f871000]       51 ms: Mark-Compact 13.7 (27.6) -> 13.6 (30.6) MB", "",
    "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory", "----- Native stack trace -----", "", " 1: 0x9434f0  [node]", " 2: 0x75f7fa node::OOMErrorHandler(char const*, v8::OOMDetails const&) [node]", "",
  ].join("\r\n")), "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory");
  assert.equal(says([
    "file:///C:/impex-core/src/cli/app.ts:5", 'import { guarded } from "../self/guard.ts";', "         ^^^^^^^",
    "SyntaxError: The requested module '../self/guard.ts' does not provide an export named 'guarded'", "    at ModuleJob._instantiate (node:internal/modules/esm/module_job:180:21)", "", "Node.js v24.24.0", "",
  ].join("\n")), "SyntaxError: The requested module '../self/guard.ts' does not provide an export named 'guarded'");
});

test("a file that cannot be written never stops the start, and says so instead of quoting an older run", { skip: process.platform === "win32" && "no /dev/full" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-window-"));
  const folder = createOutput(dir); // a folder where the file should be
  assert.equal(folder.open(), "ignore");
  assert.match(folder.lastWords(), /cannot be written/);
  if (process.platform !== "linux") return;
  const full = createOutput("/dev/full");
  const fd = full.open();
  assert.equal(full.lastWords(), "The disk is full. Free some space.");
  if (typeof fd === "number") fs.closeSync(fd);
});
