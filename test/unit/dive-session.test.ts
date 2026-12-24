// One session of IMPEX Dive with a stand-in brain, stand-in hands and a stand-in window (ADR-0393): doing, asking, stopping,
// the user taking over, new words in the middle, and the way on without the live model.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Brain, BrainEvents, BrainSetup } from "../../src/dive/brain.ts";
import { HandsError, type Hands, type HandsEvent } from "../../src/dive/hands.ts";
import { createDive, type DiveOptions } from "../../src/dive/dive.ts";
import type { Control, Front } from "../../src/dive/policy.ts";
import { openDive, type DiveParts, type ToWindow } from "../../src/dive/session.ts";
import { createDiveStore, type SettingsChange } from "../../src/dive/store.ts";
import type { Autonomy } from "../../src/governor.ts";
import type { z } from "zod";

interface World { front: Front; under: Control; focus?: Control; did: string[]; before?: (op: string) => void; asked?: (() => void) | undefined }

function start(t: TestContext, o: { autonomy?: Autonomy; settings?: z.input<typeof SettingsChange>; world?: Partial<World>; noHands?: string; noLive?: string; parts?: Partial<DiveParts>; answerLooks?: boolean; arm?: Promise<void> } = {}) {
  const world: World = { front: { app: "notepad", title: "Notes" }, under: { name: "Save", type: "Button" }, did: [], ...o.world };
  const store = createDiveStore(fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-")));
  store.change({ mode: "live", ...o.settings });
  let handsEvent: (e: HandsEvent) => void = () => {};
  const op = async (name: string) => { await sleep(1); world.before?.(name); };
  const hands: Hands = {
    arm: async (a) => { world.did.push(`arm ${a.speed}`); await o.arm; }, stop: () => void world.did.push("stop"), watch: (on) => void world.did.push(`watch ${on}`),
    click: async (p, button, n) => { await op("click"); world.did.push(`${button}${n} ${p.x},${p.y}`); },
    move: async (p) => { await op("move"); world.did.push(`move ${p.x},${p.y}`); }, drag: async () => { await op("drag"); world.did.push("drag"); }, scroll: async (_p, n) => { await op("scroll"); world.did.push(`scroll ${n}`); },
    type: async (text, nl) => { await op("type"); world.did.push(`type ${text} (${nl})`); return text.length; }, keys: async (c) => { await op("keys"); world.did.push(`keys ${c.map((k) => k.join("+")).join(" ")}`); },
    at: async (p) => ({ ...world.under, ...p, w: 10, h: 10, front: world.front }), focus: async () => ({ ...(world.focus ? { control: world.focus } : {}), front: world.front }),
    front: async () => { world.asked?.(); return world.front; }, controls: async () => ({ front: world.front, items: [{ name: "Save", type: "Button", x: 500, y: 250, on: true }, { name: "Old", type: "Button", x: 10, y: 10, on: false }] }),
    open: async (w) => { await op("open"); world.did.push(`open ${w}`); return w; }, close: () => void world.did.push("close"),
  };
  const brains: Array<{ kind: "live" | "private"; ev: BrainEvents; setup: BrainSetup; told: string[]; seen: number; closed: boolean }> = [];
  const make = (kind: "live" | "private") => (setup: BrainSetup, _tools: unknown, ev: BrainEvents): Brain => {
    const b = { kind, ev, setup, told: [] as string[], seen: 0, closed: false };
    brains.push(b);
    return { kind, hear() {}, micOff() {}, see: () => void b.seen++, tell: (s) => void b.told.push(s), close: () => void (b.closed = true) };
  };
  const out: ToWindow[] = [];
  let ended = 0;
  const logs: unknown[] = [];
  const logger = { info: (e: string, d: unknown) => logs.push([e, d]), warn: (e: string, d: unknown) => logs.push([e, d]), error() {}, debug() {}, redact: (s: string) => s } as unknown as DiveParts["logger"];
  const session = openDive("s1", { screen: { x: 0, y: 0, w: 1001, h: 501 }, screens: 2, own: [7] }, {
    store, logger, autonomy: () => o.autonomy ?? "auto", halted: () => undefined, live: o.noLive ? () => o.noLive! : make("live"), private: make("private"),
    hands: (on) => { handsEvent = on; return o.noHands ?? hands; }, sleep: () => sleep(1), ...o.parts,
  }, (m) => {
    out.push(m);
    if (m.t === "look" && o.answerLooks !== false) setImmediate(() => session.from({ t: "frame", d: "AAAA", look: m.look }));
  }, () => ended++);
  t.after(() => session.close("test over"));
  const act = (...steps: object[]) => brains.at(-1)!.ev.call({ id: "1", name: "act", args: { steps } });
  const of = <T extends ToWindow["t"]>(kind: T) => out.filter((m): m is Extract<ToWindow, { t: T }> => m.t === kind);
  return { session, world, brains, out, of, act, store, logs, hands: (e: HandsEvent) => handsEvent(e), ended: () => ended };
}

test("it listens, does what is asked, shows where it goes and looks at the result", async (t) => {
  const d = start(t);
  d.brains[0]!.ev.ready();
  d.brains[0]!.ev.heard("save this", true);
  const r = await d.act({ do: "click", x: 500, y: 500, target: "Save" }, { do: "type", text: "hi" });
  assert.match(String(r.result), /^1\. click "Save": done\.\n2\. type: done \(2 characters\)\.\nIn front: Notes\.$/);
  assert.deepEqual(d.world.did, ["arm balanced", "left1 500,250", "type hi (enter)"]);
  assert.deepEqual(d.of("pointer").map((p) => [p.x, p.y, p.do]), [[500, 500, "click"]]);
  assert.ok(d.brains[0]!.seen >= 2, "a picture after the step");
  assert.deepEqual(d.of("state").map((s) => s.state).slice(-2), ["working", "listening"]);
  assert.deepEqual(d.of("mode"), [{ t: "mode", mode: "live" }]);
});

test("a send is shown first and goes on after a few seconds when the user asked for it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = start(t, { world: { under: { name: "Send", type: "Button" }, front: { app: "outlook", title: "Mail" } } });
  d.session.from({ t: "text", text: "send that mail to Sam" });
  const running = d.act({ do: "click", x: 1, y: 1 });
  await tick(t, () => d.of("review").length > 0);
  assert.deepEqual([d.of("review")[0]!.what, d.of("review")[0]!.hold, d.of("review")[0]!.seconds], ["Press “Send” in Mail", false, 5]);
  assert.equal(d.world.did.some((x) => x.startsWith("left")), false);
  t.mock.timers.tick(5000);
  let done: Record<string, unknown> | undefined;
  void running.then((r) => (done = r));
  await tick(t, () => done !== undefined);
  assert.match(String(done!.result), /"Send": done/);
  assert.ok(d.world.did.includes("watch false") && d.world.did.includes("watch true"));
});
/** Lets the pretend timers pass until something is so. The stand-in hands sleep in real time (an imported `sleep` is not mocked), so this waits in real time too. */
async function tick(t: TestContext, until: () => boolean): Promise<void> {
  for (const began = Date.now(); !until(); ) { assert.ok(Date.now() - began < 10_000, "it never came"); await sleep(1); if (!until()) t.mock.timers.tick(3); }
}

test("nobody asked for the send: it waits for a press; no means no, by hand or by voice", async (t) => {
  const d = start(t, { world: { under: { name: "Send", type: "Button" }, front: { app: "outlook", title: "Mail" } } });
  const click = async (answer: () => void) => { const p = d.act({ do: "click", x: 1, y: 1 }); while (d.of("review").length === d.of("reviewed").length) await sleep(1); answer(); return p; };
  const last = () => d.of("review").at(-1)!;
  assert.match(String((await click(() => d.session.from({ t: "review", id: last().id, ok: false }))).error), /NOT done\. The user said no/);
  assert.equal(last().hold, true);
  assert.match(String((await click(() => d.brains[0]!.ev.heard("no wait", true))).error), /The user said no/);
  let done = false;
  const p = click(() => d.brains[0]!.ev.heard("Yes", true)).finally(() => (done = true));
  await sleep(20);
  assert.equal(done, false, "a yes that is only heard could come from a video: it keeps waiting");
  d.session.from({ t: "text", text: "yes" });
  assert.match(String((await p).result), /done/, "typed into IMPEX's own box it is the user's");
});

test("the yes of the user counts for what they saw: a screen that changed meanwhile is not pressed", async (t) => {
  const d = start(t, { world: { under: { name: "Send", type: "Button" }, front: { app: "outlook", title: "Mail" } } });
  const p = d.act({ do: "click", x: 1, y: 1 });
  while (!d.of("review").length) await sleep(1);
  d.world.under = { name: "Delete account", type: "Button" };
  d.session.from({ t: "review", id: d.of("review")[0]!.id, ok: true });
  assert.match(String((await p).error), /screen changed/);
  assert.equal(d.world.did.some((x) => x.startsWith("left")), false);
});

test("a standing rule of the user holds a send back without a question", async (t) => {
  const d = start(t, { world: { under: { name: "Send", type: "Button" } }, parts: { rule: (kind) => (kind === "send" ? "Your rule: no messages." : undefined) } });
  assert.match(String((await d.act({ do: "click", x: 1, y: 1 })).error), /Your rule: no messages/);
  const none = start(t, { parts: { rule: (kind) => (kind === "any" ? "Your rule: leave my mouse alone." : undefined) } });
  assert.match(String((await none.act({ do: "move", x: 1, y: 1 })).error), /leave my mouse alone/);
  assert.deepEqual(none.world.did.filter((x) => x.startsWith("move")), []);
  const terminal = start(t, { world: { front: { app: "windowsterminal", title: "PowerShell" } }, parts: { rule: (kind, _front, what) => (kind === "run" && /del old\.txt$/.test(what ?? "") ? "Your rule: delete nothing." : undefined) } });
  assert.match(String((await terminal.act({ do: "type", text: `cd ${"long/".repeat(60)}; del old.txt` }, { do: "keys", keys: "enter" })).error), /delete nothing/, "the whole line is looked at, not only what the question shows");
  assert.equal(d.of("review").length, 0);
});

test("Stop halts everything at once, and the next wish wakes it again", async (t) => {
  const d = start(t);
  d.brains[0]!.ev.ready();
  d.world.before = (op) => { if (op === "type") { d.session.from({ t: "stop" }); throw new HandsError("Stopped.", "stopped"); } };
  const r = await d.act({ do: "type", text: "x" }, { do: "click", x: 1, y: 1 });
  assert.match(String(r.error), /pressed Stop/);
  assert.equal(d.of("state").at(-1)!.state, "stopped");
  assert.ok(d.of("hush").length);
  d.brains[0]!.ev.said("I will go on!", false);
  assert.equal(d.of("said").length, 0, "nothing more is said");
  assert.match(String((await d.act({ do: "click", x: 1, y: 1 })).error), /pressed Stop/);
  d.world.before = () => {};
  d.brains[0]!.ev.heard("now click save", true);
  assert.equal(d.world.did.at(-1), "arm balanced");
  assert.match(String((await d.act({ do: "click", x: 1, y: 1 })).result), /done/);
});

test("said aloud: stop halts, but stop the music is a wish", async (t) => {
  const d = start(t);
  d.brains[0]!.ev.heard("Stop", true);
  assert.equal(d.of("state").at(-1)!.state, "stopped");
  d.brains[0]!.ev.heard(" the music", true);
  assert.notEqual(d.of("state").at(-1)!.state, "stopped");
  assert.equal(d.of("heard").at(-1)!.text, "Stop the music");
  d.hands({ ev: "stop" }); // Esc twice
  assert.equal(d.of("state").at(-1)!.state, "stopped");
});

test("when the user takes the mouse it lets go, waits until they are done, and says what was not done", async (t) => {
  const d = start(t);
  d.world.before = (op) => { if (op === "click") { d.hands({ ev: "taken" }); throw new HandsError("The user took over.", "taken"); } };
  let done = false;
  const p = d.act({ do: "click", x: 1, y: 1 }, { do: "type", text: "x" }).finally(() => (done = true));
  await sleep(15);
  assert.equal(done, false, "it waits");
  assert.equal(d.of("state").at(-1)!.state, "paused");
  d.hands({ ev: "idle" });
  const r = await p;
  assert.match(String(r.error), /1\. click: NOT done\. The user took the mouse.*\nThe other step was not tried/);
});

test("words in the middle of a job end it after the running step, so the job can change", async (t) => {
  const d = start(t);
  d.world.before = (op) => { if (op === "move") d.session.from({ t: "text", text: "no, the other one" }); };
  const r = await d.act({ do: "move", x: 1, y: 1 }, { do: "click", x: 2, y: 2 });
  assert.match(String(r.error), /1\. move: done\.\n2\. click: NOT done\. The user just said something new/);
  await sleep(5);
  assert.deepEqual(d.brains[0]!.told, ["no, the other one"]);
});

test("no quota for the live model: the private one goes on, and no picture is taken any more", async (t) => {
  const d = start(t);
  d.brains[0]!.ev.ended("You exceeded your quota", true);
  assert.deepEqual(d.brains.map((b) => b.kind), ["live", "private"]);
  assert.match(d.of("note")[0]!.text, /does not answer now \(You exceeded your quota\)/);
  assert.equal(d.of("mode").at(-1)!.mode, "private");
  d.session.from({ t: "frame", d: "AAAA" });
  await sleep(2);
  assert.equal(d.brains[1]!.seen, 0);
  const r = await d.act({ do: "click", x: 1, y: 1 });
  assert.match(String(r.result), /Window: Notes\n1\. Button "Save" \(500, 500\)\n2\. Button "Old" \(10, 20\) off/, "it reads the controls instead");
  assert.match(String((await d.act({ do: "click", control: 1 })).result), /done/);
  assert.ok(d.world.did.includes("left1 500,250"));
  assert.match(String((await d.act({ do: "click", control: 9 })).error), /no control 9/);
});

test("never chosen: nothing goes to Google; and no key says so", (t) => {
  assert.equal(start(t, { settings: {}, parts: { store: createDiveStore(fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-"))) } }).brains[0]!.kind, "private");
  const d = start(t, { noLive: "there is no Gemini key" });
  assert.equal(d.brains[0]!.kind, "private");
  assert.equal(d.of("note")[0]!.text, "there is no Gemini key");
});

test("while a password manager is in front no picture is sent and nothing is pressed", async (t) => {
  const d = start(t, { world: { front: { app: "bitwarden", title: "Bitwarden" } } });
  await sleep(2); // the helper is there
  d.session.from({ t: "frame", d: "AAAA" });
  d.session.from({ t: "frame", d: "AAAA", look: 99 });
  await sleep(5);
  assert.equal(d.brains[0]!.seen, 0);
  assert.equal(d.of("note").length, 1, "said once");
  assert.match(String((await d.act({ do: "click", x: 1, y: 1 })).error), /holds passwords/);
  assert.match(String((await d.brains[0]!.ev.call({ id: "2", name: "controls", args: {} })).error), /holds passwords/);
});

// Found by the whole window check on Windows: the first picture waited 7 to 15 s for the helper, and what went out then was the oldest one.
test("until the helper can say what is in front no picture goes out; then a new one is taken at once", async (t) => {
  let up!: () => void;
  const d = start(t, { arm: new Promise<void>((r) => (up = r)), world: { front: { app: "bitwarden", title: "Bitwarden" } } });
  d.brains[0]!.ev.ready();
  d.session.from({ t: "frame", d: "AAAA" });
  d.session.from({ t: "text", text: "what is this?" });
  const listed = d.brains[0]!.ev.call({ id: "1", name: "controls", args: {} });
  await sleep(5);
  assert.deepEqual([d.brains[0]!.seen, d.of("look").length, d.brains[0]!.told], [0, 0, []]);
  d.world.front = { app: "notepad", title: "Notes" }; // they closed it meanwhile: the picture from before must not go out
  up();
  await sleep(20);
  assert.equal(d.brains[0]!.seen, d.of("look").length, "only pictures taken from now on");
  assert.ok(d.brains[0]!.seen > 0);
  assert.deepEqual(d.brains[0]!.told, ["what is this?"], "the words go with the picture");
  assert.match(String((await listed).result), /^Window: Notes/, "a step waits for the helper too");
});

test("the helper is built once in advance for somebody who uses Dive, and for nobody else", async () => {
  const did: string[] = [];
  const store = createDiveStore(fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-")));
  const hands = () => (did.push("start"), { front: async () => { did.push("front"); throw new HandsError("slow", "failed"); }, close: () => void did.push("close") }) as unknown as Hands;
  const dive = createDive({ store, hands } as unknown as DiveOptions);
  await dive.warm();
  assert.deepEqual(did, [], "never used");
  store.change({ mode: "private" });
  await createDive({ store, hands, noHands: "not Windows" } as unknown as DiveOptions).warm();
  assert.deepEqual(did, []);
  await dive.warm();
  assert.deepEqual(did, ["start", "front", "close"], "let go also when it failed");
  await createDive({ store, hands: () => { throw new Error("no more programs can be started"); } } as unknown as DiveOptions).warm(); // nobody waits for it, so it never throws
});

test("when it takes long the bar says so, and takes it back; a helper that does not come does not blind it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let up!: () => void;
  const d = start(t, { arm: new Promise<void>((r) => (up = r)) });
  assert.equal(d.of("note").length, 0);
  t.mock.timers.tick(2000);
  assert.match(d.of("note")[0]!.text, /starting/);
  up();
  await sleep(2);
  assert.deepEqual(d.of("note").map((n) => n.text).slice(1), [""]);
  const broken = start(t, { arm: Promise.reject(new HandsError("no PowerShell", "gone")) });
  broken.brains[0]!.ev.ready();
  await sleep(5);
  assert.match(broken.of("note")[0]!.text, /can't use the mouse and keyboard/);
  assert.equal(broken.brains[0]!.seen, 1, "it sees and explains, as on a computer without hands");
});

test("no answer about what is in front, or a late one, means no picture", async (t) => {
  let now = 1_000_000;
  const d = start(t, { answerLooks: false, parts: { now: () => now } });
  await sleep(2);
  const frame = async () => { now += 6000; d.session.from({ t: "frame", d: "AAAA" }); await sleep(3); return d.brains[0]!.seen; };
  assert.equal(await frame(), 1);
  d.world.asked = () => { throw new HandsError("Windows did not answer in time.", "failed"); };
  assert.equal(await frame(), 1);
  d.world.asked = () => { now += 5000; };
  assert.equal(await frame(), 1, "what was in front when it was taken is not known any more");
  d.world.asked = undefined;
  assert.equal(await frame(), 2);
});

test("pictures are paced: at most one a second, fewer when the free minute is nearly used up", async (t) => {
  let now = 1_000_000;
  const d = start(t, { answerLooks: false, parts: { now: () => now } });
  await sleep(2);
  const frame = async (ms: number) => { now += ms; d.session.from({ t: "frame", d: "AAAA" }); await sleep(2); return d.brains[0]!.seen; };
  assert.equal(await frame(1), 1);
  assert.equal(await frame(300), 1);
  assert.equal(await frame(700), 2);
  d.brains[0]!.ev.used(40_000);
  assert.equal(await frame(1000), 2);
  assert.equal(await frame(2100), 3);
  d.brains[0]!.ev.used(20_000);
  assert.equal(await frame(5000), 3);
  assert.equal(await frame(61_000), 4, "a minute later it is free again");
  assert.equal(await frame(1000), 4, "quiet for a while: one every five seconds is enough");
  assert.equal(await frame(4100), 5);
});

test("drawing, remembering, style and an unknown tool", async (t) => {
  const d = start(t);
  const call = (name: string, args: unknown) => d.brains[0]!.ev.call({ id: "x", name, args });
  assert.match(String((await call("show", { marks: [{ kind: "arrow", x: 1, y: 2, to_x: 3, to_y: 4, text: "here" }] })).result), /on the user's screen/);
  assert.equal(d.of("draw")[0]!.marks.length, 1);
  assert.match(String((await call("show", { marks: [{ kind: "arrow", x: 1, y: 2 }] })).error), /to_x/);
  assert.match(String((await call("remember", { note: "likes blue" })).error), /did not ask/);
  d.session.from({ t: "text", text: "remember that I like blue" });
  assert.match(String((await call("remember", { note: "likes blue" })).result), /Kept/);
  assert.deepEqual(d.store.notes(), ["likes blue"]);
  await call("style", { text_color: "white" });
  assert.equal(d.of("settings").at(-1)!.settings.textColor, "white");
  assert.match(String((await call("look", { screen: 5 })).error), /has 2 screens/);
  assert.match(String((await call("fly", {})).error), /no tool "fly"/);
  assert.match(String((await call("act", { steps: [] })).error), /steps/);
});

test("without hands it only explains and points, and it tells the model why", async (t) => {
  const d = start(t, { noHands: "computer control is off" });
  assert.equal((d.of("open")[0]!).hands, false);
  assert.match(d.brains[0]!.setup.instructions, /cannot use the mouse or keyboard here \(computer control is off\)/);
  assert.match(String((await d.act({ do: "click", x: 1, y: 1 })).error), /Point with show/);
});

test("the end: everything is let go, and the log holds no word of what was said", async (t) => {
  const d = start(t);
  d.session.from({ t: "text", text: "my secret plan" });
  await sleep(5);
  d.session.close("The window closed.");
  d.session.close("twice");
  assert.equal(d.ended(), 1);
  assert.equal(d.brains[0]!.closed, true);
  assert.deepEqual(d.world.did.slice(-2), ["stop", "close"]);
  assert.equal(d.of("end").length, 1);
  assert.equal(JSON.stringify(d.logs).includes("secret"), false);
  assert.match(JSON.stringify(d.logs), /dive_ended/);
});

test("a line break in a message is not an enter, and a command typed into the Start menu is asked about", async (t) => {
  const d = start(t, { world: { front: { app: "chrome", title: "Contact us" }, focus: { name: "Your message", type: "Edit" } } });
  await d.act({ do: "type", text: "one\ntwo" });
  assert.ok(d.world.did.includes("type one\ntwo (shift)"));
  d.world.front = { app: "searchhost", title: "Search" };
  d.world.focus = { name: "Search box", type: "Edit" };
  const running = d.act({ do: "type", text: "cmd /c " }, { do: "type", text: "calc" }, { do: "keys", keys: "enter" });
  while (!d.of("review").length) await sleep(1);
  assert.deepEqual([d.of("review")[0]!.what, d.of("review")[0]!.hold], ["Run “cmd /c calc”", true]);
  d.session.from({ t: "review", id: d.of("review")[0]!.id, ok: false });
  assert.match(String((await running).error), /The user said no/);
  assert.equal(d.world.did.includes("keys enter"), false);
});
