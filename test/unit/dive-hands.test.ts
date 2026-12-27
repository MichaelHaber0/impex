// The line between IMPEX and its Windows helper (ADR-0393), with a stand-in for the helper. The real one is tried on GitHub's Windows
// (scripts/dive-hands-check.ts).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { handsCommand, HandsError, startHands, was, type HandsEvent } from "../../src/dive/hands.ts";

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
    : m.op === "at" ? { ok: true, name: "Save", type: "Button", around: ["Toolbar"], x: 5, y: 6, high: 20, value: "v", win: 77, app: "NOTEPAD", title: "Notes", elevated: true }
      : m.op === "stop" || m.op === "watch" ? undefined : { ok: true, typed: 3, items: [{ name: "Save", type: "Button", x: 1, y: 2, on: true }], app: "notepad", title: "Notes" });
  await hands.arm({ own: [42], speed: "fast" });
  assert.deepEqual(asked[0], { id: 1, op: "arm", own: [42], speed: "fast" });
  assert.deepEqual(await hands.at({ x: 1, y: 2 }, "Save button"), { name: "Save", type: "Button", around: ["Toolbar"], x: 5, y: 6, h: 20, value: "v", front: { app: "notepad", title: "Notes", win: 77, elevated: true } });
  await assert.rejects(hands.click({ x: 1, y: 2 }, "left", 1), (e) => e instanceof HandsError && e.code === "taken");
  assert.equal(await hands.type("abc", "shift"), 3);
  assert.equal((await hands.controls({ x: 0, y: 0, w: 10, h: 10 })).items.length, 1);
  child.stdout.write('{"ev":"ready"}\nnoise from PowerShell\n{"ev":"ta');
  child.stdout.write('ken"}\n{"ev":"idle"}\n{"ev":"stop"}\n{"ev":"elsewhere"}\n');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, [{ ev: "taken" }, { ev: "idle" }, { ev: "stop" }, { ev: "elsewhere" }]);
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

test("a press says what was looked at, so the helper can compare; the box and the files around it are asked for", async () => {
  const { hands, asked } = start((m) => m.op === "box" ? { ok: true, texts: ["Delete it?"], buttons: ["Yes", "No"] } : m.op === "files" ? { ok: true, files: [{ path: "C:\\a.lnk", target: "C:\\b.exe", args: "/x" }, { path: "C:\\a.pdf" }] } : { ok: true, typed: 2 });
  const seen = was({ control: { name: "Next", type: "Button", around: ["Shop"], value: "x" }, front: { app: "chrome", title: "Shop", win: 9 } });
  await hands.click({ x: 1, y: 2 }, "left", 1, seen);
  await hands.type("hi", "enter", seen);
  await hands.keys([["enter"]], seen);
  await hands.drag({ x: 1, y: 2 }, { x: 3, y: 4 }, seen);
  assert.deepEqual(asked.map((m) => m.was), Array.from({ length: 4 }, () => ({ win: 9, name: "Next", type: "Button" })));
  assert.deepEqual(await hands.box({ x: 1, y: 2 }), { texts: ["Delete it?"], buttons: ["Yes", "No"] });
  await hands.box();
  assert.equal(asked.at(-1)!.focus, true);
  assert.deepEqual(await hands.files(9, "a"), [{ path: "C:\\a.lnk", target: "C:\\b.exe", args: "/x" }, { path: "C:\\a.pdf" }]);
  assert.deepEqual(was({ front: { app: "", title: "" } }), {}, "what Windows did not say is not compared");
});

test("when Windows does not let the helper notice the user, nothing goes on", async () => {
  const { hands, child, events } = start(() => ({ ok: true }));
  child.stdout.write('{"ev":"nohook"}\n');
  await new Promise((r) => setImmediate(r));
  assert.match((events[0] as { why: string }).why, /does not let it notice/);
  await assert.rejects(hands.click({ x: 1, y: 1 }, "left", 1), (e) => e instanceof HandsError && e.code === "gone");
});

test("what a sign, a list and a field say of themselves is passed on; a box nobody could read is no empty box", async () => {
  let texts: unknown = ["Delete it?"];
  const { hands, asked } = start((m) => m.op === "box" ? { ok: true, ...(texts ? { texts, buttons: [] } : {}) } : { ok: true, x: 1, y: 2, name: "›", type: "Button", tip: "Delete all photos", lines: false, options: ["A4"], choice: true });
  const at = await hands.at({ x: 1, y: 2 });
  assert.deepEqual([at.tip, at.lines, at.options, at.choice], ["Delete all photos", false, ["A4"], true]);
  assert.deepEqual(await hands.options(), ["A4"]);
  await hands.box({ x: 1, y: 2 }, true);
  assert.equal(asked.at(-1)!.close, true);
  texts = undefined;
  await assert.rejects(hands.box(), /does not say what stands around it/);
  const seen = { control: { name: "Pause 0:12", type: "Button" }, front: { app: "chrome", title: "Radio" } };
  assert.deepEqual([was(seen).loose, was(seen, true).loose, was({ ...seen, control: { name: "Pause", type: "Button" } }, true).loose], [undefined, true, undefined]);
});

test("a drawing goes out in lines with its window; the grey of the screen and of a picture comes back as a grid, a short one is refused (ADR-0444)", async () => {
  let size = 6;
  const { hands, asked } = start(() => ({ ok: true, grey: Buffer.alloc(size, 200).toString("base64") }));
  await hands.strokes({ x: 5, y: 6 }, 77, [[0, 0, 9, 9]]);
  assert.deepEqual(asked[0], { id: 1, op: "strokes", x: 5, y: 6, win: 77, strokes: [[0, 0, 9, 9]] });
  assert.deepEqual(await hands.grey({ x: 0, y: 0, w: 12, h: 8 }, 3, 2), { w: 3, h: 2, d: new Uint8Array(6).fill(200) });
  assert.equal((await hands.picture(Buffer.from("jpeg"), 3, 2)).d.length, 6);
  assert.equal(asked[2]!.data, Buffer.from("jpeg").toString("base64"));
  size = 5;
  await assert.rejects(hands.grey({ x: 0, y: 0, w: 12, h: 8 }, 3, 2), /did not show/);
  hands.close();
});
