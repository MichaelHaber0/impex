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

interface Shown { state: string; why?: string }
interface Keeper { now(): Promise<void>; stop(): void }
interface KeeperModule {
  createKeeper(o: {
    healthy: () => Promise<boolean>; start: () => EventEmitter; restarting?: () => boolean; why?: () => string;
    show?: (s: Shown) => void; wait: (fn: () => void, ms: number) => unknown; cancel: (t: unknown) => void;
  }): Keeper;
  openOutput(file: string, now?: Date): number | "ignore";
  lastWords(file: string): string;
  RETRY_MS: readonly number[];
}
const { createKeeper, openOutput, lastWords, RETRY_MS } = createRequire(import.meta.url)("../../src/desktop/electron/keeper.cjs") as KeeperModule;

/** A pretend PC: a clock that moves when told, one IMPEX that answers when `answers` says so, and the starts that were made. */
function pc(o: { restarting?: () => boolean } = {}) {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const starts: Array<{ at: number; child: EventEmitter }> = [];
  const shown: Array<Shown & { at: number }> = [];
  const world = { answers: false, why: "" };
  const keeper = createKeeper({
    healthy: async () => world.answers,
    start: () => { const child = new EventEmitter(); starts.push({ at: t, child }); return child; },
    why: () => world.why,
    show: (s) => void shown.push({ ...s, at: t }),
    ...(o.restarting ? { restarting: o.restarting } : {}),
    wait: (fn, ms) => { const timer = { at: t + ms, fn }; timers.push(timer); return timer; },
    cancel: (timer) => { const i = timers.indexOf(timer as { at: number; fn: () => void }); if (i >= 0) timers.splice(i, 1); },
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  return {
    world, starts, shown, keeper, settle,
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
    const before = p.starts.length;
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

test("one start at a time: a slow one is waited for, whatever the owner clicks", async () => {
  const p = pc();
  await p.keeper.now();
  await p.pass(4 * 60_000);
  await p.keeper.now();
  await p.keeper.now();
  assert.equal(p.starts.length, 1);
  assert.equal(p.last()?.state, "starting");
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

test("IMPEX that ended because it was asked to, or that another program had started, gets time to come back by itself first", async () => {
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
    await p.pass(120_000);
    assert.equal(p.starts.length, before, "a restart by its own helper is not disturbed");
    await p.pass(60_000);
    assert.equal(p.starts.length, before + 1, "nobody brought it back: the window does");
  }
});

test("nothing is started while the restart helper is at work", async () => {
  let helper = true;
  const p = pc({ restarting: () => helper });
  await p.keeper.now();
  await p.pass(10 * 60_000);
  assert.equal(p.starts.length, 0);
  helper = false;
  await p.pass(15_000);
  assert.equal(p.starts.length, 1);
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
  const file = path.join(dir, "data", "window-start.log");
  assert.equal(lastWords(file), "", "no file yet");
  const run = (text: string, at: string) => { const fd = openOutput(file, new Date(at)) as number; fs.writeSync(fd, text); fs.closeSync(fd); };
  run("FATAL ERROR: Reached heap limit\n", "2026-12-22T18:50:00Z");
  run("IMPEX is already running (pid 18864); use self_restart.\n  What to do: Use the IMPEX window that is already open.\n", "2026-12-22T23:19:00Z");
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /2026-12-22T18:50:00\.000Z[\s\S]*FATAL ERROR[\s\S]*2026-12-22T23:19:00\.000Z[\s\S]*already running/, "the run before is still there");
  assert.equal(lastWords(file), "IMPEX is already running (pid 18864); use self_restart.\nWhat to do: Use the IMPEX window that is already open.");
  run("x".repeat(2_000_000), "2026-12-23T00:00:00Z");
  run("hello\n", "2026-12-23T01:00:00Z");
  assert.ok(fs.statSync(file).size < 300_000, `${fs.statSync(file).size} bytes`);
  assert.equal(lastWords(file), "hello");
  assert.ok(lastWords(file).length <= 400);
});
