// ADR-0454 (a game on the owner's PC, 2026-12-27): a building job ended after 152 model calls because IMPEX's own command reader
// threw on an ordinary command. A job that builds something goes on past an inner fault, a model limit, replies that are cut off
// and steps that failed, and ends when it is done or when nothing new happens any more, with an honest word then.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createChatHub } from "../../src/chat/hub.ts";
import { GOAL_RUN } from "../../src/goals/store.ts";
import { filesOfCommand } from "../../src/models/command-files.ts";
import { isPrivateFile, markPrivateFile } from "../../src/models/private-files.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const TITLES = ["Make the menu", "Make the levels"];
let n = 0;
const call = (name: string, input: Record<string, unknown> = {}, reply = ""): FakeStep => ({ reply, stopReason: "tool_use", toolCalls: [{ id: `c${++n}`, name, input }] });
const plan = (...status: string[]): FakeStep => call("update_plan", { steps: TITLES.map((title, i) => ({ title, status: status[i], ...(["done", "failed", "skipped"].includes(status[i]!) ? { note: "create_part made it" } : {}) })) });
const part = (name: string, how?: string): FakeStep => call("create_part", { name, ...(how ? { how } : {}) });
const limit = (retryAfterMs = 60_000): FakeStep => ({ fail: { status: 429, retryAfterMs, message: "rate limit reached" } });
const ORDER = "Put the space game together, menu and levels";

function setUp(gemini: FakeStep[], o: { broken?: (name: string) => boolean; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; env?: Record<string, string>; tools?: Tool<any>[] } = {}) {
  const made: string[] = [], slept: number[] = [];
  let at = Date.parse("2026-12-27T19:00:00Z");
  const tool: Tool<any> = {
    name: "create_part", description: "Makes one part of the game.", risk: "reversible", input: z.object({ name: z.string(), how: z.string().optional() }),
    run: async (i: { name: string; how?: string }) => { made.push(i.how ? `${i.name} ${i.how}` : i.name); return `Made ${i.name}.`; },
  };
  const t = testApp({ gemini, groq: [] }, { IMPEX_PROVIDERS: "gemini", ...o.env }, {
    extraTools: [tool, ...(o.tools ?? [])], now: () => at,
    sleep: async (ms, signal) => { slept.push(ms); at += ms; await o.sleep?.(ms, signal); },
  });
  const s = t.app.orchestrator.createSession();
  const log = () => fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  const run = (h = {}, said = ORDER) => t.app.orchestrator.handle(s, said, { approve: async () => true, onWait: () => {}, ...h });
  return { ...t, s, made, slept, log, run };
}

test("E-2460: a command inside a command is read, whatever stands in it", () => {
  for (const c of ['bash -c "cat $(ls notes) x"', "$f = Get-ChildItem $(pwd)", '$out = Get-Content "$(Get-Location)/a.txt"', 'powershell -Command "Get-Content $($p)/a.js"', "node -e \"read('$(cat a) z')\"", 'cat "x \x007\x00 a"', "cat \x027\x02"]) {
    assert.doesNotThrow(() => filesOfCommand(c, ["/tmp"]), c);
  }
  const names = (c: string) => [...filesOfCommand(c, ["/tmp"]).paths].map((p) => path.basename(p));
  assert.ok(names('bash -c "echo $(cat owing.csv) x"').includes("owing.csv"), "what the inner command shows is still counted");
});

test("E-2461: a fault in IMPEX's own code costs one call, not the job", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu"), part("levels"), part("levels", "simply"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  let hits = 0;
  const r = await t.run({ approve: async () => { if (++hits === 2) throw new TypeError("Cannot read properties of undefined (reading 'text') in /secret/notes.md"); return true; } });
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["menu", "levels simply"]);
  const fault = t.log().find((l) => l.event === "task_fault");
  assert.ok(fault, "the fault is in the log");
  assert.equal(fault.kind, "TypeError");
  assert.match(String(fault.place), /build-goes-on-adr0454\.test\.ts:\d+/);
  assert.doesNotMatch(JSON.stringify(fault), /secret|reading 'text'/, "where it broke, never what it held");
});

test("E-2461: a fault that comes back every time ends the job after a few tries, as failed", async () => {
  const t = setUp([plan("in_progress", "pending"), ...Array.from({ length: 12 }, (_, i) => part(`p${i}`))]);
  await assert.rejects(t.run({ approve: async () => { throw new TypeError("broken"); } }), /broken/);
  assert.ok(t.gemini.calls.length <= 6, `${t.gemini.calls.length} calls`);
});

test("E-2461: a fault after a step ran does not run it again", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu"), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  breaksAfter(t, "create_part", { reader: true });
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["menu", "levels"]);
  assert.equal(r.steps.filter((s) => s.tool === "create_part").length, 2);
  assert.match(JSON.stringify(t.gemini.calls[2]!.messages), /ran and succeeded, but its answer was lost/);
});

test("ADR-0454: a job under way waits when every free model is at its limit, and goes on by itself", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu"), limit(20 * 60_000), limit(20 * 60_000), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["menu", "levels"]);
  assert.ok(t.log().some((l) => l.event === "build_waits_for_model"));
});

test("ADR-0454: a stop during the wait ends it at once", async () => {
  const stop = new AbortController();
  const t = setUp([plan("in_progress", "pending"), part("menu"), ...Array.from({ length: 8 }, () => limit(3_600_000))], { sleep: async () => { stop.abort(); } });
  await assert.rejects(t.run({ signal: stop.signal }), /[Cc]ancel/);
  assert.deepEqual(t.made, ["menu"]);
});

test("ADR-0454: a question is not held for hours when no model can answer", async () => {
  const t = setUp([limit(3_600_000), limit(3_600_000), limit(3_600_000)]);
  await assert.rejects(t.app.orchestrator.handle(t.s, "What is the tallest building in Lisbon?"));
  assert.ok(!t.log().some((l) => l.event === "build_waits_for_model"));
});

test("ADR-0454: an answer that stops with work open is sent back until the work is done", async () => {
  const stops = { reply: "I made the menu. The levels are still to come." };
  const t = setUp([plan("in_progress", "pending"), part("menu"), stops, stops, stops, part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["menu", "levels"]);
  assert.doesNotMatch(r.text, /still to come/);
});

test("ADR-0454: a step that was given up gets another way first; what stays impossible is said, and the job ends", async () => {
  const no = { reply: "The menu is made. The levels cannot be made: the level tool is broken." };
  const t = setUp([plan("in_progress", "pending"), part("menu"), plan("done", "failed"), ...Array.from({ length: 12 }, () => no)]);
  const r = await t.run();
  assert.equal(r.status, "incomplete");
  assert.match(r.text, /cannot be made/);
  assert.ok(t.gemini.calls.length <= 8, `${t.gemini.calls.length} calls`);
  assert.ok(t.log().some((l) => l.event === "build_goes_on" && l.anew === true));
});

test("E-2462: only replies cut off in a row count, however long the job is", async () => {
  const cut: FakeStep = { reply: "Now the next part, in full: ", stopReason: "max_tokens" };
  const t = setUp([plan("in_progress", "pending"), cut, part("a"), cut, part("b"), cut, part("c"), cut, part("d"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["a", "b", "c", "d"]);
});

test("ADR-0454: a question only he can answer ends the turn; nothing is pushed past him", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu"), { reply: "Which name should I put on the start screen?" }, { reply: "Which name should I put on the start screen?" }, { reply: "Which name should I put on the start screen?" }, { reply: "Which name should I put on the start screen?" }, { reply: "Which name should I put on the start screen?" }]);
  const r = await t.run();
  assert.match(r.text, /Which name/);
  assert.ok(t.gemini.calls.length <= 5, `${t.gemini.calls.length} calls`);
});

test("ADR-0454: a job is not kept waiting for a model that will not come back", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu")]); // then every call fails with an error nobody knows
  await assert.rejects(t.run());
  assert.ok(!t.log().some((l) => l.event === "build_waits_for_model"));
});

test("ADR-0454: what he writes in the meantime counts: \"leave the levels\" is not pushed away", async () => {
  const said: string[] = [];
  const t = setUp([plan("in_progress", "pending"), part("menu"), { reply: "Fine, the menu is done and the levels stay out." }, ...Array.from({ length: 5 }, () => ({ reply: "The levels stay out, as you said." }))]);
  const r = await t.run({ inbox: () => said.splice(0), onStep: () => { said.push("That is enough, leave the levels out"); } });
  assert.match(r.text, /stay out/);
  assert.ok(!t.log().some((l) => l.event === "build_goes_on"));
});

test("ADR-0454: a goal's run goes past a fault, but is not held or pushed here: the goal has its own rounds and its own waiting", async () => {
  const run = { unattended: GOAL_RUN, request: ORDER };
  const limited = setUp([plan("in_progress", "pending"), part("menu"), limit(20 * 60_000), limit(20 * 60_000)], { env: { IMPEX_AUTONOMY: "auto" } });
  await assert.rejects(limited.run(run), /limit/);
  const lazy = setUp([plan("in_progress", "pending"), part("menu"), ...Array.from({ length: 6 }, () => ({ reply: "The menu is made. The levels are still to come." }))], { env: { IMPEX_AUTONOMY: "auto" } });
  assert.equal((await lazy.run(run)).status, "incomplete");
  for (const t of [limited, lazy]) assert.ok(!t.log().some((l) => l.event === "build_waits_for_model" || l.event === "build_goes_on"));
  const broken = setUp([plan("in_progress", "pending"), part("menu"), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }], { env: { IMPEX_AUTONOMY: "auto" } });
  let hits = 0;
  const r = await broken.run({ ...run, onStep: () => { if (++hits === 1) throw new TypeError("the window is gone"); } });
  assert.equal(r.status, "done");
  assert.deepEqual(broken.made, ["menu", "levels"], "once each");
});

// ---- independent review of the change (E-2463 to E-2469) --------------------------------------------------------------

const TRAILER = ["Make the menu", "Upload the trailer"], WITH_TRAILER = "Make the menu of the game and upload the trailer";
const marked = (titles: string[], ...status: string[]): FakeStep => call("update_plan", { steps: titles.map((title, i) => ({ title, status: status[i], ...(["done", "failed", "skipped"].includes(status[i]!) ? { note: "as noted" } : {}) })) });
const many = (n: number, step: FakeStep): FakeStep[] => Array.from({ length: n }, () => step);
type Setup = ReturnType<typeof setUp>;
const pushes = (t: Setup) => t.log().filter((l) => l.event === "build_goes_on").length;
/** What the model was told about its call of this tool, the last time. */
const told = (t: Setup, tool: string) => {
  const m = t.s.messages, at = m.findLastIndex((x) => x.toolCalls?.some((c) => c.name === tool));
  return m.slice(at + 1).find((x) => x.role === "tool" && m[at]!.toolCalls!.some((c) => c.id === x.toolCallId))!;
};
/** A tool that acts outside; `did` is what really happened there. */
const acts = (name: string, did: string[], run?: () => string): Tool<any> => ({
  name, description: `Does ${name}.`, risk: "consequential", noReplay: true, input: z.object({ name: z.string().optional(), to: z.string().optional(), text: z.string().optional() }),
  run: async (i: { name?: string; to?: string }) => { did.push(`${name} ${i.to ?? i.name}`); return run ? run() : "Done."; },
});
/** IMPEX's own code breaks right after this tool did its work (the first time, or as `at` says): before its step is written down, or (`reader`) after, while its answer is read. */
function breaksAfter(t: Pick<Setup, "app">, tool: string, o: { reader?: boolean; at?: (n: number) => boolean } = {}): void {
  const real = t.app.tools.execute.bind(t.app.tools);
  let n = 0;
  t.app.tools.execute = async (c, ctx) => {
    const r = await real(c, ctx);
    if (c.name !== tool || !(o.at ?? ((k) => k === 1))(++n)) return r;
    if (!o.reader) throw new TypeError("a fault after it ran");
    return Object.defineProperty({ ...r }, "private", { get() { throw new TypeError("the reader broke"); } });
  };
}
const once = (tool: string) => { let hit = false; return (s: { tool: string }) => { if (s.tool === tool && !hit) { hit = true; throw new TypeError("the window is gone"); } }; };

test("E-2463: a job that can never be finished ends, however many small new things are made in between", async () => {
  const refused = acts("publish_trailer", [], () => { throw new Error("403 forbidden: this account may not upload"); });
  const t = setUp([marked(["Make the menu", "Make the levels", "Upload the trailer"], "in_progress", "pending", "pending"), part("menu"), part("levels"), call("publish_trailer", { name: "trailer" }),
    ...Array.from({ length: 200 }, (_, k) => [{ reply: "The game is finished. The trailer could not be uploaded: this account may not upload." }, part(`menu colour ${k}`)]).flat()], { tools: [refused] });
  const r = await t.run({}, "Put the space game together, menu and levels, and upload the trailer");
  assert.equal(r.status, "incomplete");
  assert.ok(t.gemini.calls.length <= 55, `${t.gemini.calls.length} calls`);
});

test("E-2463: a model that reports after every single piece is sent on to the end, in one long step and through a long plan", async () => {
  const lazy = (k: number): FakeStep => ({ reply: `Level ${k} is made. The next ones are still to come.` });
  const one = setUp([plan("in_progress", "pending"), part("menu"), ...Array.from({ length: 10 }, (_, k) => [part(`level ${k}`), lazy(k)]).flat(), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  assert.equal((await one.run()).status, "done");
  const titles = Array.from({ length: 12 }, (_, k) => `Make level ${k + 1}`), state = (done: number) => titles.map((_, k) => (k < done ? "done" : k === done ? "in_progress" : "pending"));
  const all = setUp([marked(titles, ...state(0)), ...titles.flatMap((_, k) => [part(`level ${k + 1}`), marked(titles, ...state(k + 1)), ...(k < 11 ? [lazy(k + 1)] : [])]), { reply: "All 12 levels are made." }]);
  const r = await all.run({}, "Put the space game together, all 12 levels");
  assert.equal(r.status, "done", JSON.stringify(r.incomplete));
  assert.equal(all.made.length, 12);
});

test("E-2463: a fault after every step ends the job after a few tries, one that comes back between good steps after more", async () => {
  const each = setUp([plan("in_progress", "pending"), ...Array.from({ length: 60 }, (_, k) => part(`part ${k}`))]);
  breaksAfter(each, "create_part", { reader: true, at: () => true });
  await assert.rejects(each.run(), /reader broke/);
  assert.ok(each.gemini.calls.length <= 7, `${each.gemini.calls.length} calls`);
  const now = setUp([plan("in_progress", "pending"), ...Array.from({ length: 150 }, (_, k) => [part(`part ${k}`), call("publish_trailer", { name: `trailer ${k}` })]).flat()], { tools: [acts("publish_trailer", [])] });
  await assert.rejects(now.run({ approve: async (q: { tool: string }) => { if (q.tool === "publish_trailer") throw new TypeError("broken"); return true; } }), /broken/);
  assert.ok(now.gemini.calls.length <= 90, `${now.gemini.calls.length} calls`);
});

test("E-2464: a window that breaks at every step, plan and wait costs the job nothing", async () => {
  const t = setUp([plan("in_progress", "pending"), part("menu"), limit(5 * 3_600_000), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  const gone = () => { throw new TypeError("the window is gone, with /secret/notes.md in it"); };
  const r = await t.run({ onStep: gone, onPlan: gone, onWait: gone });
  assert.equal(r.status, "done");
  assert.deepEqual(t.made, ["menu", "levels"]);
  assert.match(told(t, "create_part").text, /^Made levels/);
  const lines = t.log().filter((l) => /_fault$/.test(String(l.event)));
  assert.deepEqual(lines.map((l) => l.event), ["window_fault"], "said once in the log");
  assert.doesNotMatch(JSON.stringify(lines), /secret/);
});

test("E-2469: the last step of a round is no limit while the job gets another round", async () => {
  const end: FakeStep[] = [part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }];
  const fault = setUp([plan("in_progress", "pending"), part("menu"), part("lights"), ...end], { env: { IMPEX_MAX_STEPS: "3" } });
  breaksAfter(fault, "create_part", { reader: true, at: (n) => n === 2 });
  assert.equal((await fault.run()).status, "done", "a fault in it");
  const push = setUp([plan("in_progress", "pending"), part("menu"), part("lights"), part("sound"), { reply: "The menu is made. The levels are still to come." }, ...end], { env: { IMPEX_MAX_STEPS: "5" } });
  assert.equal((await push.run()).status, "done", "an early answer in it");
  const wait = setUp([plan("in_progress", "pending"), part("menu"), part("lights"), limit(20 * 60_000), ...end], { env: { IMPEX_MAX_STEPS: "3" } });
  assert.equal((await wait.run()).status, "done", "no model after it");
});

test("E-2464: after a fault the model reads what became of the call: his no, no answer, never run", async () => {
  const did: string[] = [];
  const steps = () => [marked(TRAILER, "in_progress", "pending"), part("menu"), call("publish_trailer", { name: "trailer" }), ...many(6, { reply: "The menu is made. The trailer was not uploaded." })];
  for (const [name, approve, says] of [
    ["his no", async (q: { tool: string }) => q.tool !== "publish_trailer", /^Michael declined this action\. Do not retry it/],
    ["no answer", async (q: { tool: string; unanswered?: string }) => { if (q.tool === "publish_trailer") q.unanswered = "silence"; return q.tool !== "publish_trailer"; }, /^Not run: Michael did not answer/],
  ] as const) {
    const t = setUp(steps(), { tools: [acts("publish_trailer", did)] });
    await t.run({ approve, onStep: once("publish_trailer") }, WITH_TRAILER);
    assert.match(told(t, "publish_trailer").text, says, name);
    assert.equal(pushes(t), 0, name);
  }
  assert.deepEqual(did, []);
  const t = setUp([part("menu"), call("write_file", { path: "game.js", content: "1" }), ...many(8, { reply: "The menu is made." })], { env: { IMPEX_PC_CONTROL: "on" } });
  await t.run({ onStep: once("write_file") });
  assert.match(told(t, "write_file").text, /^Not run yet: plan before you build/);
});

test("E-2464: nothing is pushed round his no, an unanswered question or his standing rule, also not when the model goes in circles", async () => {
  const look: Tool<any> = { name: "look_up", description: "Looks a thing up.", risk: "read_only", input: z.object({ what: z.string() }), run: async () => "The same page as before." };
  const circles = Array.from({ length: 200 }, (_, k) => call("look_up", { what: `trailer ${k % 3}` })), end = many(8, { reply: "The menu is made. The trailer was not uploaded." });
  const no = async (q: { tool: string }) => q.tool !== "publish_trailer";
  const silent = async (q: { tool: string; unanswered?: string }) => { if (q.tool === "publish_trailer") q.unanswered = "silence"; return q.tool !== "publish_trailer"; };
  for (const [name, approve] of [["his no", no], ["no answer", silent]] as const) {
    const t = setUp([marked(TRAILER, "in_progress", "pending"), part("menu"), call("publish_trailer", { name: "trailer" }), ...circles, ...end], { tools: [acts("publish_trailer", []), look] });
    await t.run({ approve }, WITH_TRAILER);
    assert.equal(pushes(t), 0, name);
  }
  const did: string[] = [];
  const t = setUp([marked(TRAILER, "in_progress", "pending"), part("menu"), call("publish_trailer", { name: "trailer" }), marked(TRAILER, "done", "failed"), end[0]!, call("share_clip", { name: "trailer" }), ...end], { tools: [acts("publish_trailer", did), acts("share_clip", did)] });
  t.app.directives.add({ said: "never upload the trailer", actions: [], tools: ["publish_trailer"] });
  const r = await t.run({}, WITH_TRAILER);
  assert.deepEqual(did, [], "no other tool is tried for what his rule forbids");
  assert.equal(r.status, "incomplete");
});

test("E-2464: what he took out of the work himself is not given up, and no other way is looked for", async () => {
  const leave = marked(TRAILER, "done", "skipped"), end = many(6, { reply: "The menu is made with its lights. The trailer stays out, as you said." });
  const said: string[] = [];
  const t = setUp([marked(TRAILER, "in_progress", "pending"), part("menu"), leave, part("lights"), ...end], { tools: [acts("publish_trailer", [])] });
  let told = false;
  await t.run({ inbox: () => said.splice(0), onStep: () => { if (!told) said.push("Leave the trailer out"); told = true; } }, WITH_TRAILER);
  assert.equal(pushes(t), 0);
  const own = setUp([marked(TRAILER, "in_progress", "pending"), part("menu"), leave, ...end], { tools: [acts("publish_trailer", [])] });
  await own.run({}, WITH_TRAILER);
  assert.equal(pushes(own), 2, "what the model leaves out by itself gets another way first");
});

test("E-2465: an action that may have happened is not done twice after a fault: same words, other words, now and after his \"continue\"", async () => {
  const say = { to: "Dana", text: "The game is ready" }, reworded = { to: "Dana", text: "Dana, the game is ready now." };
  const P = ["Make the menu", "Tell Dana"], ORDERED = "Make the menu of the game and tell Dana that the game is ready";
  const end = many(8, { reply: "The menu is made. I could not see whether the message to Dana went out." });
  for (const how of ["its answer was lost, then a fault", "a fault right after it ran"]) {
    for (const again of [say, reworded]) {
      for (const when of ["now", "after continue"]) {
        const did: string[] = [], lost = how.startsWith("its");
        const t = setUp([marked(P, "in_progress", "pending"), part("menu"), call("post_message", say), ...(when === "now" ? [call("post_message", again)] : []), ...end], { tools: [acts("post_message", did, lost ? () => { throw new Error("socket hang up"); } : undefined)] });
        breaksAfter(t, "post_message", { reader: lost });
        const r = await t.run({}, ORDERED);
        const name = `${how}, ${again === say ? "same" : "other"} words, ${when}`;
        assert.equal(r.status, "incomplete", name);
        if (when !== "now") {
          assert.match(told(t, "post_message").text, /^Outcome unknown/, name);
          assert.equal(told(t, "post_message").actionAttempted, true, name);
          const script = (t.gemini as unknown as { steps: FakeStep[] }).steps;
          script.splice(0, script.length, call("post_message", again), ...end);
          await t.run({}, "continue");
        }
        assert.deepEqual(did, ["post_message Dana"], name);
      }
    }
  }
});

test("E-2465: the model is not sent to do in another way what may have happened already", async () => {
  const P = ["Make the menu", "Tell Dana"], did: string[] = [];
  const end: FakeStep = { reply: "The menu is made. I could not see whether the message to Dana went out." };
  const t = setUp([marked(P, "in_progress", "pending"), part("menu"), call("post_message", { to: "Dana", text: "The game is ready" }), marked(P, "done", "failed"), end, call("text_person", { to: "Dana", text: "The game is ready" }), ...many(8, end)],
    { tools: [acts("post_message", did, () => { throw new Error("socket hang up"); }), acts("text_person", did)] });
  const r = await t.run({}, "Make the menu of the game and tell Dana that the game is ready");
  assert.deepEqual(did, ["post_message Dana"]);
  assert.equal(r.status, "incomplete");
});

test("E-2465: a file that was being written when a fault hit is written again and the job is done; a program here does not end the pushes, an upload does", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-wrote-")), page = call("write_file", { path: path.join(dir, "index.html"), content: "<!doctype html><title>Game</title>\n" });
  const P = ["Write the page", "Write the script"], pc = { env: { IMPEX_PC_CONTROL: "on", IMPEX_AUTONOMY: "auto" } };
  const t = setUp([marked(P, "in_progress", "pending"), page, page, call("write_file", { path: path.join(dir, "game.js"), content: "go();\n" }), marked(P, "done", "done"), { reply: "The page and the script are written." }], pc);
  breaksAfter(t, "write_file");
  const r = await t.run({}, "Write a page and a script for my space game");
  assert.equal(r.status, "done", JSON.stringify(r.incomplete));
  assert.match(JSON.stringify(t.gemini.calls[2]!.messages), /Outcome unknown: IMPEX had a fault of its own .{0,80} Send the same call again/);
  for (const [command, pushed] of [["node build.mjs", true], ["node tool.mjs upload trailer.mp4", false]] as const) {
    const b = setUp([plan("in_progress", "pending"), part("menu"), call("run_command", { command, cwd: dir }), ...many(8, { reply: "The menu is made. The levels are still to come." })], pc);
    breaksAfter(b, "run_command");
    await b.run();
    assert.equal(pushes(b) > 0, pushed, command);
  }
});

test("E-2466: a private file that was copied stays private when a fault hits right after the copy", async () => {
  for (const where of ["before the step was written down", "in the reader of private files"]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-marks-")), owing = path.join(dir, "owing.md"), copy = path.join(dir, "summary.md");
    fs.writeFileSync(owing, "Dana Ruiz owes 4,411 for the kitchen job\n");
    const steps = () => [marked(["Copy the list", "Look at it"], "in_progress", "pending"), call("run_command", { command: `cp ${owing} ${copy}`, cwd: dir }), call("run_command", { command: `cat ${copy}`, cwd: dir }), ...many(8, { reply: "It is there." })];
    const t = testApp({ gemini: steps(), groq: steps() }, { IMPEX_PC_CONTROL: "on", IMPEX_AUTONOMY: "auto" });
    markPrivateFile(owing); // the app reads its own list of marks when it starts
    breaksAfter(t, "run_command", { reader: where.startsWith("in") });
    const s = t.app.orchestrator.createSession();
    await t.app.orchestrator.handle(s, "Run a command that copies the list, then look at the copy", { approve: async () => true });
    assert.match(fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8"), /"task_fault"/);
    assert.ok(fs.existsSync(copy));
    assert.ok(isPrivateFile(copy), `${where}: the copy is known as private`);
    assert.equal(t.gemini.calls.filter((c) => JSON.stringify(c.messages).includes("4,411")).length, 0, `${where}: nothing of it went to a service that may train on it`);
  }
});

test("E-2467: a job waits for a model only where he is told of it, with the time the service named, also before any model answered", async () => {
  const waits: Array<[string, number]> = [];
  const onWait = (provider: string, ms: number) => void waits.push([provider, ms]);
  const t = setUp([plan("in_progress", "pending"), part("menu"), limit(5 * 3_600_000), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }]);
  assert.equal((await t.run({ onWait })).status, "done");
  assert.deepEqual(waits, [["gemini", 5 * 3_600_000]], "told once, with the real time, not the next look at it");
  waits.length = 0;
  const first = setUp([limit(5 * 3_600_000), { reply: "Here is the text for it." }, ...many(6, { reply: "I cannot make the file here." })]);
  await first.run({ onWait }, "Make me a PDF about the history of the harbour");
  assert.deepEqual(waits[0], ["gemini", 5 * 3_600_000], "no model has said a word yet");
  assert.ok(waits.length <= 5, `told ${waits.length} times: only when the time changes, not at each of the 20 looks`);
  const mail = setUp([plan("in_progress", "pending"), part("menu"), ...many(4, limit(5 * 3_600_000))]);
  await assert.rejects(mail.run({ onWait: undefined }), /limit/, "a mail, a program or Siri asked: it is answered at once");
  assert.ok(!mail.log().some((l) => l.event === "build_waits_for_model"));
});

test("E-2467: his phone gets one message that a job waits and until when, and no \"Still working\" in the meantime", async () => {
  const stop = new AbortController(), sent: string[] = [];
  let waiting = () => {};
  const waited = new Promise<void>((ok) => { waiting = ok; });
  const t = setUp([plan("in_progress", "pending"), part("menu"), ...many(30, limit(5 * 3_600_000))], {
    env: { IMPEX_AUTONOMY: "auto" },
    sleep: async (_ms, signal) => { waiting(); await new Promise<void>((ok) => { const x = setTimeout(ok, 15); signal?.addEventListener("abort", () => { clearTimeout(x); ok(); }, { once: true }); }); },
  });
  const hub = createChatHub<number>(t.app, { name: "test", signal: stop.signal, mapFile: path.join(t.dataDir, "chat.json"), sendOne: async (_chat, text) => void sent.push(text), progressAfterMs: 60, progressEveryMs: 30 });
  hub.onMessage(1, ORDER);
  await waited;
  await new Promise((ok) => setTimeout(ok, 400));
  hub.onMessage(1, "/status");
  await new Promise((ok) => setTimeout(ok, 60));
  stop.abort();
  const about = sent.filter((x) => /model/i.test(x) && /go on by myself/.test(x));
  assert.equal(about.length, 1, sent.join(" | "));
  assert.match(about[0]!, /\b\d{1,2}:\d\d [AP]M\b/);
  assert.match(about[0]!, /\/stop/);
  assert.ok(!sent.some((x) => /^Still working/.test(x)), sent.join(" | "));
});

test("E-2468: with a provider whose call ids begin anew each turn, the call a fault hit still gets its result, and only that one", async () => {
  const same = (s: FakeStep): FakeStep => ({ ...s, toolCalls: (s as { toolCalls: Array<{ name: string; input: unknown }> }).toolCalls.map((c) => ({ ...c, id: "call_0" })) }) as FakeStep;
  const t = setUp([same(plan("in_progress", "pending")), same(part("menu")), same(part("levels")), same(part("levels", "simply")), same(plan("done", "done")), { reply: "The game has its menu and levels." }]);
  let hits = 0;
  const r = await t.run({ approve: async () => { if (++hits === 2) throw new TypeError("broken"); return true; } });
  assert.equal(r.status, "done");
  const seen = t.gemini.calls[3]!.messages, turn = seen.findLastIndex((m) => m.role === "assistant");
  assert.deepEqual(seen.slice(turn + 1).filter((m) => m.role === "tool").map((m) => [m.toolCallId, /^Not run: IMPEX had a fault/.test(m.text)]), [["call_0", true]]);
});

test("E-2461: reads that run beside the one a fault hit are finished first, and the model hears that their answers are lost, not that they never ran", async () => {
  const seen: string[] = [];
  const look: Tool<any> = { name: "look_up", description: "Looks a thing up.", risk: "read_only", input: z.object({ what: z.string() }), run: async (i: { what: string }) => { if (i.what !== "a") await new Promise((ok) => setTimeout(ok, 40)); seen.push(i.what); return `About ${i.what}.`; } };
  const three: FakeStep = { reply: "", stopReason: "tool_use", toolCalls: ["a", "b", "c"].map((what) => ({ id: `r-${what}`, name: "look_up", input: { what } })) };
  const t = setUp([plan("in_progress", "pending"), three, part("menu"), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }], { tools: [look] });
  breaksAfter(t, "look_up");
  let before = 0;
  assert.equal((await t.run({ onStep: (s: { tool: string }) => { if (s.tool === "create_part") before ||= seen.length; } })).status, "done");
  assert.equal(before, 3);
  const words = Object.fromEntries(t.gemini.calls[2]!.messages.filter((m) => m.toolCallId?.startsWith("r-")).map((m) => [m.toolCallId, m.text.split(/[,.:]/)[0]]));
  assert.deepEqual(words, { "r-a": "Its answer was lost to a fault of IMPEX's own", "r-b": "Its answer was lost", "r-c": "Its answer was lost" });
});

test("E-2461: reads made side by side that all hit a fault do not bring the whole of IMPEX down", async () => {
  const look: Tool<any> = { name: "look_up", description: "Looks a thing up.", risk: "read_only", input: z.object({ what: z.string() }), run: async (i: { what: string }) => `About ${i.what}.` };
  const three: FakeStep = { reply: "", stopReason: "tool_use", toolCalls: ["a", "b", "c"].map((what) => ({ id: `r-${what}`, name: "look_up", input: { what } })) };
  const t = setUp([plan("in_progress", "pending"), three, part("menu"), part("levels"), plan("done", "done"), { reply: "The game has its menu and levels." }], { tools: [look] });
  const real = t.app.tools.execute.bind(t.app.tools), lost: unknown[] = [];
  t.app.tools.execute = async (c, ctx) => { const r = await real(c, ctx); if (c.name === "look_up") throw new TypeError("a fault"); return r; };
  const others = process.listeners("unhandledRejection"), note = (e: unknown) => void lost.push(e);
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", note);
  try {
    assert.equal((await t.run()).status, "done");
    await new Promise((ok) => setTimeout(ok, 20));
  } finally {
    process.off("unhandledRejection", note);
    for (const l of others) process.on("unhandledRejection", l);
  }
  assert.deepEqual(lost, [], "a promise nobody waits for any more ends the process");
});

test("E-2470: a push no model answers ends the job as it would have ended without it: he reads what is not there, and keeps what was written", async () => {
  for (const answers of [1, 2, 3, 4, 5, 6]) {
    const t = setUp([part("menu"), ...many(answers, { reply: "Your menu is ready as a PDF." })]);
    const r = await t.run({}, "Make my menu as a PDF file");
    assert.equal(r.status, "incomplete");
    assert.match(r.text, /^Your menu is ready as a PDF\.[\s\S]+not finished: no tool made a document/, `after ${answers} answers`);
    assert.equal(t.s.messages.at(-1)!.role, "assistant", "the conversation does not end with an order of IMPEX nobody answered");
    assert.ok(t.gemini.calls.length <= 8, `${t.gemini.calls.length} calls`);
  }
  const t = setUp([plan("in_progress", "pending"), part("menu"), ...["One ", "two ", "three."].map((reply): FakeStep => ({ reply, stopReason: "max_tokens" }))]);
  const r = await t.run();
  assert.equal(r.status, "incomplete");
  assert.match(r.text, /One two three\./, "a reply that was cut off is still his");
});
