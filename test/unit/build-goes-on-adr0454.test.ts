// ADR-0454 (a game on the owner's PC, 2026-12-27): a building job ended after 152 model calls because IMPEX's own command reader
// threw on an ordinary command. A job that builds something goes on past an inner fault, a model limit, replies that are cut off
// and steps that failed, and ends when it is done or when nothing new happens any more, with an honest word then.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { GOAL_RUN } from "../../src/goals/store.ts";
import { filesOfCommand } from "../../src/models/command-files.ts";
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

function setUp(gemini: FakeStep[], o: { broken?: (name: string) => boolean; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; env?: Record<string, string> } = {}) {
  const made: string[] = [], slept: number[] = [];
  let at = Date.parse("2026-12-27T19:00:00Z");
  const tool: Tool<any> = {
    name: "create_part", description: "Makes one part of the game.", risk: "reversible", input: z.object({ name: z.string(), how: z.string().optional() }),
    run: async (i: { name: string; how?: string }) => { made.push(i.how ? `${i.name} ${i.how}` : i.name); return `Made ${i.name}.`; },
  };
  const t = testApp({ gemini, groq: [] }, { IMPEX_PROVIDERS: "gemini", ...o.env }, {
    extraTools: [tool], now: () => at,
    sleep: async (ms, signal) => { slept.push(ms); at += ms; await o.sleep?.(ms, signal); },
  });
  const s = t.app.orchestrator.createSession();
  const log = () => fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  return { ...t, s, made, slept, log, run: (h = {}) => t.app.orchestrator.handle(s, ORDER, { approve: async () => true, ...h }) };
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
  let hits = 0;
  const r = await t.run({ onStep: () => { if (++hits === 1) throw new TypeError("the window is gone"); } });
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
