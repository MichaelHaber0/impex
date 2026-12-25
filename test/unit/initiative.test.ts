// ADR-0086. Michael, 2026-12-01: "IMPEX gives itself unnecessary things like reminders and tasks; give it common
// sense." At autonomy full nothing asked, so nothing stood between the model and schedule_task / start_goal.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { askedFor, createInitiativeLedger, nearlySame, restrained, runWithOrigin, saidIn } from "../../src/brain/initiative.ts";
import { checkTool } from "../../src/governor.ts";
import { createGoalStore } from "../../src/goals/store.ts";
import { goalTools } from "../../src/goals/tools.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const T0 = Date.parse("2026-12-01T15:00:00Z");
const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };
const file = (name: string) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-init-")), name);

test("Michael's own words decide whether he asked: reminders, goals, lists", () => {
  for (const said of ["remind me to call mom", "every morning send me the news", "tell me when the price drops", "in 20 minutes check the oven", "wake me at 7", "schedule a report for Friday"]) {
    assert.equal(askedFor("schedule", [said]), true, said);
  }
  for (const said of ["what is the capital of France", "fix the login bug", "summarize this page", "how do I cook rice", "thanks"]) {
    assert.equal(askedFor("schedule", [said]), false, said);
  }
  assert.equal(askedFor("goal", ["keep working on this overnight until it is done"]), true);
  assert.equal(askedFor("goal", ["what time is it"]), false);
  assert.equal(askedFor("goal", ["keep researching cheap flights while my PC is off"]), true); // ADR-0100
  assert.equal(askedFor("list", ["add eggs to groceries"]), true);
  assert.equal(askedFor("list", ["what is the weather"]), false);
  // A yes to IMPEX's own offer is asking; a yes to something else is not.
  assert.equal(askedFor("schedule", saidIn("yes please", [{ role: "user", text: "the dentist is on Friday" }, { role: "assistant", text: "Noted. Want me to remind you on Thursday evening?" }])), true);
  assert.equal(askedFor("schedule", saidIn("yes", [{ role: "user", text: "is 7 a prime?" }, { role: "assistant", text: "It is. Want the proof?" }])), false);
});

test("B-32: a time in an instruction asks, a time in a question does not; everyday words are not a list request", () => {
  for (const said of ["call mom tomorrow at 5", "in 20 minutes check the oven", "pay the rent on friday"]) assert.equal(askedFor("schedule", [said]), true, said);
  for (const said of ["what is the weather like tomorrow?", "is the shop open at 9", "how busy is the road tonight"]) assert.equal(askedFor("schedule", [said]), false, said);
  for (const said of ["add milk", "put eggs on the shopping list", "remember to buy stamps", "make a note of the gate code"]) assert.equal(askedFor("list", [said]), true, said);
  for (const said of ["get me the weather", "I need a summary of this page", "note how slow this is", "what tasks ran today"]) assert.equal(askedFor("list", [said]), false, said);
});

test("B-32: only the message IMPEX's follow-up question answered counts besides the current one", () => {
  const followUp = [{ role: "user", text: "remind me to call mom" }, { role: "assistant", text: "Sure. At what time?" }];
  assert.equal(askedFor("schedule", saidIn("5 pm", followUp)), true, "the answer continues the request");
  const wrongTime = [{ role: "user", text: "remind me to call the bank at 5 pm" }, { role: "assistant", text: "Done: you get a reminder at 5 am." }];
  assert.equal(askedFor("schedule", saidIn("no i said 5 pm", wrongTime)), true, "a correction is about the reminder he asked for (E-1523)");
  const older = [{ role: "user", text: "remind me in 10 minutes to call mom" }, { role: "assistant", text: "Set." }, { role: "user", text: "capital of France?" }, { role: "assistant", text: "Paris." }];
  assert.equal(askedFor("schedule", saidIn("capital of Italy?", older)), false, "a request further back does not license a new one");
});

test("at full autonomy a reminder Michael asked for is created; one he did not ask for is not, and nobody is asked", async () => {
  const asked = testApp({ gemini: [call("1", "schedule_task", { message: "Call mom", in_seconds: 600 }), { reply: "Set." }] }, { IMPEX_AUTONOMY: "full" });
  const a = await asked.app.orchestrator.handle(asked.app.orchestrator.createSession(), "remind me in 10 minutes to call mom");
  assert.equal(a.steps[0]?.ok, true);
  assert.equal(asked.app.schedule.list().length, 1);

  // He asked a question; the model decides by itself to add a reminder and a goal. Both are refused, without a question to him.
  const own = testApp({ gemini: [
    call("1", "schedule_task", { message: "Review France facts", in_seconds: 3600, reason: "to follow up" }),
    call("2", "start_goal", { title: "Learn geography", objective: "Study all the capitals of Europe in depth", reason: "seems useful" }),
    { reply: "Paris." },
  ] }, { IMPEX_AUTONOMY: "full" });
  let asked0 = 0;
  const o = await own.app.orchestrator.handle(own.app.orchestrator.createSession(), "what is the capital of France?", { approve: async () => { asked0++; return true; } });
  assert.deepEqual(o.steps.map((s) => [s.tool, s.ok]), [["schedule_task", false], ["start_goal", false]]);
  assert.match(o.steps[0]!.output, /does not set them up on its own\. Suggest it in your reply/);
  assert.equal(asked0, 0, "no question to Michael");
  assert.equal(own.app.schedule.list().length, 0);
  assert.equal(own.app.goals.list().length, 0);

  // IMPEX_INITIATIVE=ask: he sees what and why, and his yes creates it, recorded as IMPEX's own idea and put in his inbox.
  const yes = testApp({ gemini: [call("1", "schedule_task", { message: "Renew the domain", in_seconds: 3600, reason: "the page said the domain expires tomorrow" }), { reply: "Done." }] }, { IMPEX_AUTONOMY: "full" }, { initiative: "ask" });
  const questions: string[] = [];
  const y = await yes.app.orchestrator.handle(yes.app.orchestrator.createSession(), "is my site still up?", { approve: async (req) => { questions.push(req.reason); return true; } });
  assert.equal(y.steps[0]?.ok, true);
  assert.match(questions[0] ?? "", /did not ask for a reminder or scheduled task.*Renew the domain.*expires tomorrow/s);
  assert.match(y.steps[0]!.output, /IMPEX's own idea/);
  assert.equal(yes.app.schedule.list().length, 1);
  const ledger = JSON.parse(fs.readFileSync(path.join(yes.dataDir, "initiative.json"), "utf8")) as { items: Array<{ what: string; why: string }> };
  assert.match(ledger.items[0]!.why, /expires tomorrow/);
  assert.ok(yes.app.inbox.after(0).some((i) => /set something up on its own/.test(i.title ?? "") && /Renew the domain/.test(i.text)));
});

test("a run nobody watches (a scheduled task, a goal session) cannot give IMPEX new reminders, tasks or goals", async () => {
  const { app } = testApp({ gemini: [call("1", "schedule_task", { objective: "Check the news again tomorrow and remind Michael", in_seconds: 86_400, reason: "to keep him informed every day" }), { reply: "Here is the news." }] }, { IMPEX_AUTONOMY: "full" });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Remind Michael every morning: read the news", { unattended: "a scheduled task", approve: async () => true });
  assert.equal(r.steps[0]?.ok, false);
  assert.match(r.steps[0]!.output, /started by a scheduled task, not by a message from Michael/);
  assert.equal(app.schedule.list().length, 0);
});

test("IMPEX's own ideas are capped per day, need a reason, and 'never' refuses them outright", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-init-"));
  const ledger = createInitiativeLedger(path.join(dir, "initiative.json"), () => T0);
  const made: string[] = [];
  const base: Tool<{ what: string }> = { name: "make", description: "", risk: "reversible", input: z.object({ what: z.string() }).strict(), run: async (i) => { made.push(i.what); return `made ${i.what}`; } };
  let mode: "ask" | "never" | "allow" = "ask";
  const told: string[] = [];
  const tool = restrained(base, { kind: "schedule", describe: (i) => i.what, ledger, mode: () => mode, maxPerDay: 2, onOwnIdea: (idea) => void told.push(`${idea.what}: ${idea.why}`) });
  const own = <T>(fn: () => T) => runWithOrigin({ said: ["what is 2+2"] }, fn);

  // No task at all (Michael's own panel, a script): his.
  assert.equal(await tool.run({ what: "panel" }, ctx), "made panel");
  assert.equal(checkTool(tool, new Set(), { input: { what: "x" }, autonomy: "full" }).decision, "allow");
  // His words ask for it: no question, no reason needed.
  await runWithOrigin({ said: ["remind me to stretch"] }, async () => {
    assert.equal(checkTool(tool, new Set(), { input: { what: "stretch" }, autonomy: "full" }).decision, "allow");
    assert.equal(await tool.run({ what: "stretch" }, ctx), "made stretch");
  });
  await own(async () => {
    const verdict = checkTool(tool, new Set(["make"]), { input: { what: "a", reason: "because" }, autonomy: "full" });
    assert.equal(verdict.decision, "ask", "full autonomy and a grant do not skip the question");
    await assert.rejects(tool.run({ what: "a" }, ctx), /call again with reason/);
    assert.match(String(await tool.run({ what: "a", reason: "r1" }, ctx)), /^made a \(Set up on IMPEX's own idea/);
    await tool.run({ what: "b", reason: "r2" }, ctx);
    await assert.rejects(tool.run({ what: "c", reason: "r3" }, ctx), /already set up 2 things on its own today \(the limit is 2\)/);
    mode = "never";
    assert.equal(checkTool(tool, new Set(), { input: { what: "d", reason: "r" }, autonomy: "full" }).decision, "allow", "nothing to ask: the tool refuses");
    await assert.rejects(tool.run({ what: "d", reason: "r4" }, ctx), /does not set them up on its own/);
  });
  assert.deepEqual(made, ["panel", "stretch", "a", "b"]);
  assert.deepEqual(told, ["a: r1", "b: r2"]);
  assert.deepEqual(ledger.today().map((i) => i.what), ["a", "b"]);
  assert.deepEqual(createInitiativeLedger(path.join(dir, "initiative.json"), () => T0 + 86_400_000).today(), [], "a new day starts at zero");
});

test("near-identical reminders, tasks and goals are not created twice", async () => {
  assert.equal(nearlySame("Remind Michael: call the dentist", "Call the dentist!"), true);
  assert.equal(nearlySame("Send the morning news briefing", "Send the morning weather briefing"), false);
  const s = createSchedule(file("schedule.json"), () => T0);
  const [schedule] = scheduleTools(s);
  const run = (input: Record<string, unknown>) => schedule!.run(input as never, ctx).then(String);
  assert.match(await run({ message: "Call the dentist.", in_seconds: 600 }), /^Scheduled \[/);
  assert.match(await run({ message: "call the dentist", in_seconds: 660 }), /^Already scheduled as \[j_.*Nothing was added/);
  assert.match(await run({ message: "Call the dentist.", in_seconds: 36_000 }), /^Scheduled \[/, "the same words at another time are another reminder");
  assert.match(await run({ objective: "Send the morning news briefing", cron: "0 7 * * *" }), /^Scheduled \[/);
  assert.match(await run({ objective: "Send the morning news briefing.", cron: "0 7 * * *" }), /^Already scheduled/);
  assert.match(await run({ objective: "Send the morning news briefing", cron: "0 19 * * *" }), /^Scheduled \[/, "another time of day is another task");
  assert.equal(s.list().length, 4);

  const goals = createGoalStore(file("goals.json"), () => T0);
  const [start] = goalTools(goals, { maxRounds: 5 });
  const go = (input: Record<string, unknown>) => start!.run(input as never, ctx).then(String);
  assert.match(await go({ title: "Build the stealth game", objective: "Build a complete 3D stealth game with levels and AI guards" }), /^Started goal/);
  assert.match(await go({ title: "Build the stealth game!", objective: "Make the 3D stealth game fully playable, with AI guards and levels" }), /^Already a goal/);
  assert.equal(goals.list().length, 1);
});
