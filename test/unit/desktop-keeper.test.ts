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
interface Keeper { now(): Promise<unknown>; again(): Promise<boolean>; stop(): void }
interface KeeperModule {
  createKeeper(o: {
    healthy: () => Promise<boolean>; start: () => EventEmitter; restarting?: () => boolean; why?: () => string; runs?: () => boolean;
    show?: (s: Shown) => void; tell?: (why: string) => void; wait: (fn: () => void, ms: number) => unknown; cancel: (t: unknown) => void; clock?: () => number;
  }): Keeper;
  createOutput(file: string): { open(now?: Date): number | "ignore"; lastWords(): string; runs(): boolean };
  helperAtWork(file: string, now?: number): boolean;
  nodeProgram(named: string | undefined, there?: (file: string) => boolean): string;
  RETRY_MS: readonly number[];
}
const { createKeeper, createOutput, helperAtWork, nodeProgram, RETRY_MS } = createRequire(import.meta.url)("../../src/desktop/electron/keeper.cjs") as KeeperModule;

/**
 * A pretend PC: a clock that moves when told, one IMPEX that answers when `answers` says so, and the starts that were made.
 * `asking`: how long the window waits for an answer before it takes that for a no.
 */
function pc(o: { restarting?: () => boolean; asking?: number } = {}) {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const starts: Array<{ at: number; child: EventEmitter & { kill(signal: string): boolean }; killed?: string }> = [];
  const shown: Array<Shown & { at: number }> = [];
  const told: string[] = [];
  const world = { answers: false, why: "", runs: false };
  const keeper = createKeeper({
    healthy: () => (o.asking && !world.answers ? new Promise((done) => void timers.push({ at: t + o.asking!, fn: () => done(false) })) : Promise.resolve(world.answers)),
    start: () => {
      const child = Object.assign(new EventEmitter(), { kill: (signal: string) => { mine.killed = signal; queueMicrotask(() => child.emit("exit", null, signal)); return true; } });
      const mine: (typeof starts)[number] = { at: t, child };
      starts.push(mine);
      return child;
    },
    why: () => world.why,
    runs: () => world.runs,
    clock: () => t,
    show: (s) => void shown.push({ ...s, at: t }),
    tell: (why) => void told.push(why),
    ...(o.restarting ? { restarting: o.restarting } : {}),
    wait: (fn, ms) => { const timer = { at: t + ms, fn }; timers.push(timer); return timer; },
    cancel: (timer) => { const i = timers.indexOf(timer as { at: number; fn: () => void }); if (i >= 0) timers.splice(i, 1); },
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  return {
    world, starts, shown, told, keeper, settle, now: () => t,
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
    /** The PC sleeps: the clock goes on, nothing else does. */
    sleeps(ms: number) { t += ms; for (const timer of timers) timer.at += ms; },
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

test("E-1710: a start that ends while the window is still asking is followed by the whole wait, not by the next start at once", async () => {
  const p = pc({ asking: 1_500 }); // the port takes the question and says nothing: what an IMPEX that hangs does
  void p.keeper.now();
  await p.pass(1_600);
  for (const ms of [...RETRY_MS, RETRY_MS.at(-1)!]) {
    const n = p.starts.length;
    await p.pass(1_000); // the window asks from half a second after the start on
    await p.ends(1);
    await p.pass(ms - 100);
    assert.equal(p.starts.length, n, `not before ${ms} ms`);
    await p.pass(1_800);
    assert.equal(p.starts.length, n + 1, `again after ${ms} ms and one more question`);
  }
  await p.pass(1_000);
  await p.ends(1);
  const n = p.starts.length;
  void p.keeper.now(); // the owner clicks the icon while that question is still open
  await p.pass(2_500);
  assert.equal(p.starts.length, n + 1, "a click does not wait a minute");
  await p.pass(1_000);
  void p.keeper.now();
  await p.pass(30_000);
  assert.equal(p.starts.length, n + 1, "and never makes two of them");
});

test("E-1719: a start that never answers is ended after five minutes and tried again, each time with more patience; the owner hears of it", async () => {
  for (const asking of [undefined, 1_500]) { // nothing at the port at all, or something that takes the question and never answers it
    const p = pc(asking ? { asking } : {});
    void p.keeper.now();
    await p.pass(1_600);
    for (const minutes of [5, 10, 15]) {
      const n = p.starts.length;
      await p.pass(p.starts.at(-1)!.at + minutes * 60_000 - 3_000 - p.now());
      assert.deepEqual([p.starts.length, p.starts.at(-1)!.killed], [n, undefined], `not before ${minutes} minutes`);
      await p.pass(6_000);
      assert.equal(p.starts[n - 1]!.killed, "SIGKILL");
      assert.match(p.shown.findLast((s) => s.state === "failed")?.why ?? "", new RegExp(`did not answer for ${minutes} minutes`));
      await p.pass(20_000);
      assert.equal(p.starts.length, n + 1, "and started again");
    }
    assert.equal(p.told.length, 1);
    assert.match(p.told[0]!, /did not answer for 15 minutes/);
    p.world.answers = true;
    await p.pass(2_000);
    assert.equal(p.last()?.state, "up");
  }
});

test("E-1719: an IMPEX that says itself that it runs is not ended because this window cannot reach it", async () => {
  const p = pc();
  p.world.runs = true;
  await p.keeper.now();
  await p.pass(3 * 3_600_000);
  assert.deepEqual([p.starts.length, p.starts[0]!.killed], [1, undefined], "it may be working for the phone");
  assert.equal(p.last()?.state, "slow");
  assert.match(p.last()?.why ?? "", /runs/);
});

test("E-1719: an IMPEX that has stopped answering for a quarter of an hour is ended and started again; a PC that slept is no silence", async () => {
  const p = pc();
  await p.keeper.now();
  p.world.answers = true;
  await p.pass(60_000);
  p.world.answers = false;
  await p.pass(14 * 60_000);
  assert.equal(p.starts[0]!.killed, undefined, "it may be busy with one long piece of work");
  p.world.answers = true;
  await p.pass(20_000);
  p.world.answers = false;
  await p.pass(60_000);
  p.sleeps(8 * 3_600_000);
  await p.pass(5 * 60_000);
  assert.equal(p.starts[0]!.killed, undefined, "one answer in between, and a night asleep");
  await p.pass(10 * 60_000);
  assert.equal(p.starts[0]!.killed, "SIGKILL");
  assert.match(p.shown.findLast((s) => s.state === "down")?.why ?? "", /did not answer for 15 minutes/);
  await p.pass(5_000);
  assert.equal(p.starts.length, 2);
});

test("E-1725: a restart that IMPEX itself does not take: the window ends the one it started, and never one it did not start", async () => {
  const p = pc();
  await p.keeper.now();
  p.world.answers = true;
  await p.pass(60_000);
  p.world.answers = false; // it hangs
  assert.equal(await p.keeper.again(), true);
  await p.pass(3_000);
  assert.deepEqual([p.starts[0]!.killed, p.starts.length], ["SIGKILL", 2]);

  const gone = pc();
  gone.world.answers = true;
  await gone.keeper.now();
  gone.world.answers = false; // another program had started it, and it is gone
  assert.equal(await gone.keeper.again(), true);
  assert.equal(gone.starts.length, 1, "started at once");

  const other = pc();
  other.world.answers = true;
  await other.keeper.now();
  assert.equal(await other.keeper.again(), false, "it answers, and is not this window's to end");
  assert.equal(other.starts.length, 0);
});

test("E-1741: one that hangs and is restarted by hand is followed by the next at once, however often IMPEX failed before", async () => {
  for (const asking of [undefined, 1_500]) {
    const p = pc(asking ? { asking } : {});
    void p.keeper.now();
    await p.pass(1_600);
    for (const ms of RETRY_MS) { await p.ends(1); await p.pass(ms + 1_600); } // a wrong setting, put right after five starts
    p.world.answers = true;
    await p.pass(30_000);
    const n = p.starts.length;
    p.world.answers = false; // it hangs
    await p.pass(15_000);
    assert.equal(await p.keeper.again(), true);
    await p.settle();
    assert.deepEqual([p.starts[n - 1]!.killed, p.starts.length], ["SIGKILL", n + 1], "the owner sits in front of the screen: no pause of a minute");
    assert.equal(p.last()?.state, "starting");
    await p.pass(1_000);
    p.world.answers = true;
    await p.pass(5_000);
    assert.deepEqual([p.last()?.state, p.starts.length], ["up", n + 1], "one of them");
  }
  const p = pc();
  await p.keeper.now();
  for (let i = 0; i < 5; i++) { p.world.answers = true; await p.pass(60_000); p.world.answers = false; await p.keeper.again(); await p.settle(); }
  assert.deepEqual([p.starts.length, p.told], [6, []], "a restart that was asked for is no failure to tell the owner about");
});

test("E-1742: a question that is still open when the pause ends does not end the watch", async () => {
  const p = pc({ asking: 3_000 }); // two ports that take the question and say nothing: the old one, and the one .env names now
  void p.keeper.now();
  await p.pass(3_600);
  const n = p.starts.length;
  await p.ends(1); // asked at that moment; the answer is still out when the first pause (2 s) is over
  await p.pass(RETRY_MS[0]! + 5_000);
  assert.equal(p.starts.length, n + 1);
});

test("E-1724: the owner is told when IMPEX breaks again and again with minutes of running in between, at most every six hours", async () => {
  const p = pc();
  await p.keeper.now();
  const breaksAfter = async (ms: number) => { p.world.answers = true; await p.pass(ms); p.world.answers = false; await p.ends(1); await p.pass(5_000); };
  p.world.why = "TypeError: x is not a function";
  await breaksAfter(6 * 60_000);
  await breaksAfter(6 * 60_000);
  assert.deepEqual(p.told, [], "twice");
  await breaksAfter(6 * 60_000);
  assert.deepEqual(p.told, ["TypeError: x is not a function"], "three times within the hour");
  for (let i = 0; i < 50; i++) await breaksAfter(6 * 60_000);
  assert.equal(p.told.length, 1, "five hours later");
  for (let i = 0; i < 50; i++) await breaksAfter(6 * 60_000);
  assert.equal(p.told.length, 2);
  const rarely = pc();
  await rarely.keeper.now();
  for (let i = 0; i < 10; i++) { rarely.world.answers = true; await rarely.pass(40 * 60_000); rarely.world.answers = false; await rarely.ends(1); await rarely.pass(5_000); }
  assert.deepEqual(rarely.told, [], "it comes back by itself each time");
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

test("a start that cannot even be made (no such program) counts as one that failed, and the window says so (E-1714)", async () => {
  const p = pc();
  await p.keeper.now();
  p.starts[0]!.child.emit("error", new Error("spawn C:\\gone\\node.exe ENOENT"));
  await p.settle();
  assert.equal(p.last()?.state, "failed");
  assert.match(p.last()?.why ?? "", /C:\\gone\\node\.exe/, "nothing was printed: the reason is the error itself");
  await p.pass(RETRY_MS[0]! + 100);
  assert.equal(p.starts.length, 2);
  p.world.why = "The disk is full.";
  await p.ends(1);
  assert.equal(p.last()?.why, "The disk is full.", "what IMPEX says itself counts more, and the old reason is gone");
  const shown: Shown[] = [];
  const thrown = createKeeper({ healthy: async () => false, start: () => { throw new Error("spawn EPERM"); }, show: (s) => void shown.push(s), wait: () => 0, cancel: () => {} });
  await thrown.now();
  assert.match(shown.at(-1)?.why ?? "", /spawn EPERM/);
});

test("E-1717: whatever goes wrong while the window shows or tells something, IMPEX is still started", async () => {
  const timers: Array<() => void> = [];
  const children: EventEmitter[] = [];
  const keeper = createKeeper({
    healthy: async () => false, start: () => { const c = new EventEmitter(); children.push(c); return c; },
    show: () => { throw new Error("Object has been destroyed"); }, tell: () => { throw new Error("no notifications here"); },
    wait: (fn) => timers.push(fn), cancel: () => {},
  });
  await keeper.now();
  for (let i = 1; i <= 5; i++) {
    assert.equal(children.length, i);
    children.at(-1)!.emit("exit", 1);
    timers.at(-1)!();
    await new Promise((r) => setImmediate(r));
  }
});

test("E-1714: IMPEX is started with the Node program the shortcut names while it is there, else with the installed one", () => {
  const gone = () => false;
  const there = () => true;
  const file = path.resolve("node-24.12.0", "node.exe");
  assert.equal(nodeProgram(file, there), file);
  assert.equal(nodeProgram(file, gone), "node", "an update of Node removed it");
  assert.equal(nodeProgram("node", gone), "node");
  assert.equal(nodeProgram("node24", gone), "node24", "a name is looked up by the system");
  assert.equal(nodeProgram(undefined, there), "node");
  assert.equal(nodeProgram(process.execPath), process.execPath);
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

test("E-1726: after a kill the window gives no line of an IMPEX that ran well as the reason", () => {
  const out = createOutput(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-window-")), "impex-output.log"));
  const says = (text: string) => { const fd = out.open() as number; fs.writeSync(fd, text); fs.closeSync(fd); return [out.lastWords(), out.runs()]; };
  const up = "MCP: browser (32 tools)\nIMPEX is running: HTTP API on http://127.0.0.1:7791; background goals. Ctrl+C to stop.\nHTTP API: the chat website is at http://127.0.0.1:7791/.\n";
  assert.deepEqual(says("! No free model key yet: IMPEX runs on open endpoints.\nMCP: browser (32 tools)\n"), ["", false], "ended while it started: a remark is no reason");
  assert.deepEqual(says(up), ["", true], "ended from outside");
  assert.deepEqual(says(`${up}\n! No free model key yet: IMPEX runs on open endpoints.\n`), ["", true]);
  assert.deepEqual(says(`${up}TypeError: x is not a function\n    at a (file:///C:/impex-core/src/app.ts:2:9)\nIMPEX stopped: an error nobody caught (unhandledRejection).\n`), ["TypeError: x is not a function", true]);
  assert.deepEqual(says(`${up}TypeError: long ago\n${"! something happened\n".repeat(1_000)}`), ["", true], "an error it lived with");
  assert.deepEqual(says(`${up}${"x".repeat(300_000)}\n`), ["", true], "a long run whose beginning is out of sight");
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
