// E-2740 (owner, 2026-12-30: "make sure it always finishes a job"). ADR-0454 sent only building jobs back to open work, and only
// while he watched. His PC's record of 2026-12-22 to 12-29: four of six runs of his scheduled routine ended unfinished (plan open,
// a step failed and nothing in its place), and so did jobs that looked something up. Every job that has work open goes on now.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { GOAL_RUN } from "../../src/goals/store.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const TITLES = ["Look up the prices", "Note the cheapest"];
let n = 0;
const call = (name: string, input: Record<string, unknown> = {}): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `e${++n}`, name, input }] });
const plan = (...status: string[]): FakeStep => call("update_plan", { steps: TITLES.map((title, i) => ({ title, status: status[i], ...(status[i] === "done" ? { note: "price_of gave it" } : {}) })) });
const ORDER = "Look up the prices of the three suppliers and note the cheapest";
const STOPS_EARLY = { reply: "I looked up the first price. The rest is still to come." };

function setUp(gemini: FakeStep[], o: { fails?: (name: string) => boolean; risk?: "reversible" } = {}) {
  const asked: string[] = [];
  // A tool that only reads: nothing of this job "makes" anything in ADR-0454's sense.
  const tool: Tool<any> = {
    name: "price_of", description: "Gives a supplier's price.", risk: o.risk ?? "read_only", input: z.object({ name: z.string() }),
    run: async (i: { name: string }) => { asked.push(i.name); if (o.fails?.(i.name)) throw new Error("Invalid input: the list is closed on Sundays"); return `${i.name}: 12.50`; },
  };
  const t = testApp({ gemini, groq: [] }, { IMPEX_PROVIDERS: "gemini", IMPEX_AUTONOMY: "auto" }, { extraTools: [tool], sleep: async () => {} });
  const s = t.app.orchestrator.createSession();
  const log = () => fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  const run = (h = {}) => t.app.orchestrator.handle(s, ORDER, { approve: async () => true, onWait: () => {}, ...h });
  return { ...t, s, asked, log, run, pushes: () => log().filter((l) => l.event === "build_goes_on").length };
}
const whole = (): FakeStep[] => [plan("in_progress", "pending"), call("price_of", { name: "Alba" }), STOPS_EARLY, call("price_of", { name: "Brix" }), call("price_of", { name: "Cort" }), plan("done", "done"), { reply: "Alba, Brix and Cort all ask 12.50." }];

const NAMES = ["Alba", "Brix", "Cort", "Dune", "Eska", "Fenn", "Gard"];
/** A model that reports after every single price, as small free models do. */
const piecemeal = (): FakeStep[] => [plan("in_progress", "pending"), ...NAMES.flatMap((name) => [call("price_of", { name }), STOPS_EARLY]), plan("done", "done"), { reply: "All seven ask 12.50." }];

test("E-2740: a job that only looks things up is sent back to its open plan every time it stops early, as a building job is", async () => {
  const t = setUp(piecemeal());
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.deepEqual(t.asked, NAMES);
});

// His routine of 2026-12-29: every step of the plan marked done, one command had failed and nothing had taken its place. The answer
// said nothing false, so no check sent it back, and the job ended "incomplete" with the failure listed under it.
const afterAFailure = (): FakeStep[] => [plan("in_progress", "pending"), call("price_of", { name: "Alba" }), call("price_of", { name: "Brix" }), call("price_of", { name: "Cort" }), plan("done", "done"),
  { reply: "Alba asks 12.50, the cheapest." }, call("price_of", { name: "Brix" }), { reply: "Alba, Brix and Cort all ask 12.50." }];
for (const [who, h] of [["he is there", {}], ["a scheduled job", { unattended: "a scheduled task", request: ORDER }]] as const) {
  test(`E-2740: a step that failed with nothing in its place is tried another way before the job ends (${who})`, async () => {
    let failed = false;
    // Not a read: the registry tries a read again by itself. The words say plainly that nothing happened.
    const t = setUp(afterAFailure(), { risk: "reversible", fails: (name) => name === "Brix" && !failed && (failed = true) });
    const r = await t.run(h);
    assert.equal(r.status, "done");
    assert.deepEqual(t.asked, ["Alba", "Brix", "Cort", "Brix"]);
    assert.equal(t.pushes(), 1);
    assert.doesNotMatch(r.text, /Not done/);
  });
}

test("E-2740: so is a scheduled job that stops after every piece", async () => {
  const t = setUp(piecemeal());
  const r = await t.run({ unattended: "a scheduled task", request: ORDER });
  assert.equal(r.status, "done");
  assert.deepEqual(t.asked, NAMES);
});

test("E-2740: a scheduled job is sent back to its open plan too; nobody is there to say \"continue\"", async () => {
  const t = setUp(whole());
  const r = await t.run({ unattended: "a scheduled task", request: ORDER });
  assert.equal(r.status, "done");
  assert.deepEqual(t.asked, ["Alba", "Brix", "Cort"]);
});

test("E-2740: a job that never goes on still ends, with what is open said", async () => {
  const t = setUp([plan("in_progress", "pending"), call("price_of", { name: "Alba" }), ...Array.from({ length: 8 }, () => STOPS_EARLY)]);
  const r = await t.run({ unattended: "a scheduled task", request: ORDER });
  assert.equal(r.status, "incomplete");
  assert.equal(t.pushes(), 2);
  assert.ok(t.gemini.calls.length <= 8, `${t.gemini.calls.length} calls`);
});

test("E-2740: a plain answer with no work behind it is never pushed", async () => {
  const t = setUp([{ reply: "The cheapest is usually the one nearest to you." }]);
  const r = await t.run();
  assert.equal(r.status, "done");
  assert.equal(t.pushes(), 0);
  assert.equal(t.gemini.calls.length, 1);
});

test("E-2740: a goal's run keeps its own rounds: nothing is pushed here", async () => {
  const t = setUp([plan("in_progress", "pending"), call("price_of", { name: "Alba" }), ...Array.from({ length: 6 }, () => STOPS_EARLY)]);
  const r = await t.run({ unattended: GOAL_RUN, request: ORDER });
  assert.equal(r.status, "incomplete");
  assert.equal(t.pushes(), 0);
});

test("E-2740: a job that comes round again within the hour is not pushed: its next run is the other try (E-2155)", async () => {
  const t = setUp([plan("in_progress", "pending"), call("price_of", { name: "Alba" }), ...Array.from({ length: 6 }, () => STOPS_EARLY)]);
  const r = await t.run({ unattended: "a scheduled task", request: ORDER, often: "soon" });
  assert.equal(r.status, "incomplete");
  assert.equal(t.pushes(), 0);
});

// E-2748 (the automatic review of PR 440): two ways a question that is his was still pushed past.
test("E-2748: \"don't ask me for every file; ask me before you delete\" keeps his say on the delete", async () => {
  const { wantsASay } = await import("../../src/brain/hesitation.ts");
  for (const said of ["Don't ask me for every file; ask me before you delete the folder", "Don't ask me for every file, but ask me before you delete the folder", "dont ask me again but ask me before you delete anything"]) assert.equal(wantsASay(said), true, said);
  for (const said of ["Don't ask me again, just delete the folder", "No need to check with me about the names"]) assert.equal(wantsASay(said), false, said);
});

test("E-2748: a long answer whose last 400 characters are one single question still ends asking him", async () => {
  const { endsAskingHim, lastSentences } = await import("../../src/shared/his-answer.ts");
  const long = "Here are the flights I found for you: " + Array.from({ length: 40 }, (_, i) => `flight ${i} at ${i}:00 for ${100 + i} dollars`).join(", ") + ", so which one of these should I book for you?";
  assert.equal(lastSentences(long).length, 1);
  assert.equal(endsAskingHim(long), true);
  const { wantsASay } = await import("../../src/brain/hesitation.ts");
  const t0 = process.hrtime.bigint();
  for (const said of ["don't ask me " + "word ".repeat(20_000), "never show me " + ", ".repeat(20_000)]) wantsASay(said);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2_000, "hostile length costs no time");
});

// E-2750 (OpenCode's second review): beside the question he orders the cure, so a check that says no is not the end of the job.
test("E-2750: \"check whether the tests pass and fix any that fail\" orders the cure; a bare question does not", async () => {
  const { ordersTheCure, asksWhether } = await import("../../src/shared/asks.ts");
  for (const said of ["Check whether the tests pass and fix any that fail", "See if the site is up and restart it if not", "Is ffmpeg installed? If not, install it", "check if the build passes, then repair what is broken", "Do the tests pass? Make them pass if not.",
    // E-2752: any order for the case of a "no", also without a comma, and the verbs a list of repairs forgets.
    "Is docker running? If not start it", "Check whether the folder reports exists and create it if not", "Check if node is installed, otherwise set it up", "Is the site up? Bring it back if it's down", "Check whether the links work and replace the dead ones",
    "I want to know if nginx runs. If it doesn't, start it.", "Is the config there? If there is none, create one", "is the site up? if not text Dana", "is the staging server up, if not spin it up", "Could you see if the folder is synced and resync it if not."]) assert.ok(asksWhether(said) && ordersTheCure(said), said);
  for (const said of ["Is ffmpeg installed", "is my site up?", "Do the tests in shop pass?", "Run the tests and tell me if they pass", "check whether the printer answers", "Was the fix installed yesterday?",
    // E-2752: what he forbids, asks about, does himself or only names is no order.
    "Check whether the tests pass, but don't fix anything", "Is nginx running? Do not restart it.", "Never install anything. Is ffmpeg there?", "Is the total in report.csv correct?", "Check if my math in sums.py is correct", "Tell me whether the tests pass so I can fix them",
    "Is ffmpeg installed? If not, tell me how to install it", "Is ffmpeg installed and how do I install it?", "Is it safe to restart nginx?", "Did npm install work?", "Check whether patch 3 is applied", "Is my site up? If not, tell me why", "Is the service up? If not, leave it.",
    "Can you check if my site loads and make a list of what is slow", "Is the old backup still there? Delete it", "Is there an update for VLC? If so, install it", "did the download complete or did it die", "check if the disk is full and list them by size"]) assert.equal(ordersTheCure(said), false, said);
  const t0 = process.hrtime.bigint();
  for (const said of ["is it up? " + "fix ".repeat(50_000), "is it up? if not " + ", ".repeat(100_000), "if ".repeat(100_000)]) ordersTheCure(said);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2_000, "hostile length costs no time");
});
