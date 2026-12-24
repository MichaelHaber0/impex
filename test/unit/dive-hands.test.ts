// The line between IMPEX and its Windows helper (ADR-0393), with a stand-in for the helper. The real one is tried on GitHub's Windows
// (scripts/dive-hands-check.ts).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { handsCommand, HandsError, startHands, type HandsEvent } from "../../src/dive/hands.ts";

function start(answer: (m: Record<string, unknown>) => object | undefined) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, kill() { return true; } });
  const asked: Array<Record<string, unknown>> = [];
  child.stdin.setEncoding("utf8").on("data", (d: string) => {
    for (const line of d.split("\n").filter(Boolean)) {
      const m = JSON.parse(line) as Record<string, unknown>;
      asked.push(m);
      const a = answer(m);
      if (a) child.stdout.write(`${JSON.stringify({ id: m.id, ...a })}\n`);
    }
  });
  const events: HandsEvent[] = [];
  const hands = startHands({ onEvent: (e) => events.push(e), spawn: () => child as unknown as ChildProcess });
  return { hands, child, asked, events };
}

test("requests find their answers, problems keep their reason, events are passed on", async () => {
  const { hands, child, asked, events } = start((m) => m.op === "click" ? { ok: false, error: "The user took over.", code: "taken" }
    : m.op === "at" ? { ok: true, name: "Save", type: "Button", around: ["Toolbar"], x: 5, y: 6, w: 40, h: 20, app: "NOTEPAD", title: "Notes", elevated: true }
      : m.op === "stop" || m.op === "watch" ? undefined : { ok: true, typed: 3, items: [{ name: "Save", type: "Button", x: 1, y: 2, on: true }], app: "notepad", title: "Notes" });
  await hands.arm({ own: [42], speed: "fast" });
  assert.deepEqual(asked[0], { id: 1, op: "arm", own: [42], speed: "fast" });
  assert.deepEqual(await hands.at({ x: 1, y: 2 }, "Save button"), { name: "Save", type: "Button", around: ["Toolbar"], x: 5, y: 6, w: 40, h: 20, front: { app: "notepad", title: "Notes", elevated: true } });
  await assert.rejects(hands.click({ x: 1, y: 2 }, "left", 1), (e) => e instanceof HandsError && e.code === "taken");
  assert.equal(await hands.type("abc", "shift"), 3);
  assert.equal((await hands.controls({ x: 0, y: 0, w: 10, h: 10 })).items.length, 1);
  child.stdout.write('{"ev":"ready"}\nnoise from PowerShell\n{"ev":"ta');
  child.stdout.write('ken"}\n{"ev":"idle"}\n{"ev":"stop"}\n');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, [{ ev: "taken" }, { ev: "idle" }, { ev: "stop" }]);
  hands.stop();
  hands.watch(false);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked.slice(-2).map((m) => [m.id, m.op]), [[0, "stop"], [0, "watch"]]);
  hands.close();
});

test("the first request may take as long as Windows needs to build the helper; later ones are given up sooner", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hands } = start((m) => (m.op === "arm" ? { ok: true } : undefined));
  let first = "", later = "";
  hands.front().catch((e: Error) => (first = e.message));
  t.mock.timers.tick(44_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(first, "");
  t.mock.timers.tick(1_000);
  await new Promise((r) => setImmediate(r));
  assert.match(first, /did not answer in time/);
  hands.front().catch((e: Error) => (later = e.message));
  t.mock.timers.tick(20_000);
  await new Promise((r) => setImmediate(r));
  assert.match(later, /did not answer in time/);
  hands.close();
});

test("when the helper dies, everything waiting is told why, and later calls too", async () => {
  const { hands, child, events } = start(() => undefined);
  const waiting = hands.front();
  child.stderr.write("Add-Type : blocked by policy");
  await new Promise((r) => setImmediate(r));
  child.emit("exit", 1);
  await assert.rejects(waiting, /helper ended \(1\)\. Add-Type : blocked by policy/);
  await assert.rejects(hands.front(), (e) => e instanceof HandsError && e.code === "gone");
  assert.equal(events.length, 1);
  hands.stop(); // no throw on a dead helper
  hands.close();
});

test("it is started with Windows' own PowerShell, with the path quoted", () => {
  const [program, args] = handsCommand("C:\\It's here\\Hands.cs");
  assert.equal(program, "powershell.exe");
  assert.match(args.at(-1)!, /ReadAllText\('C:\\It''s here\\Hands\.cs'\)/);
});
