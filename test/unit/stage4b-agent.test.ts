// Stage 4b: whole conversations at full autonomy. IMPEX runs local work without asking (ADR-0086), makes no
// reminders, tasks or goals Michael did not ask for, and a long working session leaves nothing it was not told to do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HANDBACK_NUDGE } from "../../src/brain/agent.ts";
import type { PcExec } from "../../src/tools/builtin/pc.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const FULL = { IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" };
const PROJECT = "C:/Users/michael/projects/shop";

function session(steps: FakeStep[], env: Record<string, string> = FULL) {
  const ran: string[] = [];
  const pcExec: PcExec = async (script) => { ran.push(script); return { stdout: "ok", stderr: "", code: 0 }; };
  const t = testApp({ gemini: steps }, env, { pcExec });
  const asked: string[] = [];
  const s = t.app.orchestrator.createSession();
  const say = (text: string) => t.app.orchestrator.handle(s, text, { approve: async (req) => (asked.push(req.tool), false) });
  return { ...t, ran, asked, say };
}

test("a working session: ten local commands, the shell run for him, one reminder he asked for and none he did not, no questions", async () => {
  const steps: FakeStep[] = [
    // Turn 1: a coding task. The answer hands him a step; IMPEX is sent back once and runs it itself.
    call("a1", "run_command", { command: "npm run build", cwd: PROJECT }),
    call("a2", "run_command", { command: "Get-ChildItem dist", cwd: PROJECT }),
    { reply: "Built. You can run this command in your terminal to check it:\n`npm test`" },
    call("a3", "run_command", { command: "npm test", cwd: PROJECT }),
    call("a4", "run_command", { command: "git status", cwd: PROJECT }),
    { reply: "The build works and the tests pass." },
    // Turn 2: a question. The model also decides to follow up later and to start a research goal: both refused.
    call("b1", "schedule_task", { message: "Follow up on the shop build", in_seconds: 3600, reason: "to be thorough" }),
    call("b2", "start_goal", { title: "Study build tools", objective: "Study all JavaScript build tools in depth over the next week", reason: "might help" }),
    { reply: "It builds in about four seconds." },
    // Turn 3: he asks for a reminder.
    call("c1", "schedule_task", { message: "Review the shop build", in_seconds: 7200 }),
    { reply: "Reminder set for two hours from now." },
  ];
  const { say, ran, asked, app } = session(steps);
  const one = await say("run the shop build and make sure it works");
  assert.equal(one.text, "The build works and the tests pass.");
  assert.deepEqual(ran, ["npm run build", "Get-ChildItem dist", "npm test", "git status"]);
  const two = await say("how long does the build take?");
  assert.deepEqual(two.steps.map((s) => [s.tool, s.ok]), [["schedule_task", false], ["start_goal", false]]);
  assert.equal(app.schedule.list().length, 0);
  assert.equal(app.goals.list().length, 0);
  const three = await say("remind me in two hours to review the shop build");
  assert.equal(three.steps[0]?.ok, true);
  assert.equal(app.schedule.list().length, 1);
  assert.equal(app.schedule.list()[0]!.message, "Review the shop build");
  assert.deepEqual(asked, [], "not one question to Michael in the whole session");
});

test("nothing IMPEX does unattended can create new work: a scheduled run and a goal run both refuse", async () => {
  for (const unattended of ["a scheduled task", "a background goal"]) {
    const t = testApp({ gemini: [call("1", "schedule_task", { message: "again tomorrow", in_seconds: 86_400, reason: "keep going" }), call("2", "start_goal", { title: "More", objective: "Keep working on this project overnight, build everything", reason: "r" }), { reply: "done" }] }, FULL);
    const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "remind me every morning and keep working on this overnight", { unattended, approve: async () => true });
    assert.deepEqual(r.steps.map((s) => s.ok), [false, false], unattended);
    assert.equal(t.app.schedule.list().length, 0);
    assert.equal(t.app.goals.list().length, 0);
  }
});

test("his yes to IMPEX's own offer is him asking; his yes to something else is not", async () => {
  const offer = testApp({ gemini: [{ reply: "The dentist is noted. Want me to remind you on Thursday evening?" }, call("1", "schedule_task", { message: "Dentist tomorrow", in_seconds: 3600 }), { reply: "Reminder set." }] }, FULL);
  const s = offer.app.orchestrator.createSession();
  await offer.app.orchestrator.handle(s, "the dentist is on Friday");
  const yes = await offer.app.orchestrator.handle(s, "yes please");
  assert.equal(yes.steps[0]?.ok, true);
  assert.equal(offer.app.schedule.list().length, 1);

  const other = testApp({ gemini: [{ reply: "7 is prime. Want the proof?" }, call("1", "schedule_task", { message: "Prime proof", in_seconds: 3600 }), { reply: "ok" }] }, FULL);
  const s2 = other.app.orchestrator.createSession();
  await other.app.orchestrator.handle(s2, "is 7 a prime?");
  const no = await other.app.orchestrator.handle(s2, "yes");
  assert.equal(no.steps[0]?.ok, false);
  assert.equal(other.app.schedule.list().length, 0);
});

test("an answer that tells him to run something is sent back once, and a second such answer is let through (no endless loop)", async () => {
  const { say, ran, gemini } = session([
    { reply: "You can run this command in your terminal:\n`npm install`" },
    { reply: "Please run the following command: npm install" },
  ]);
  const r = await say("install the dependencies");
  assert.match(r.text, /npm install/);
  assert.equal(gemini.calls.length, 2, "one nudge, then the answer stands");
  assert.ok(gemini.calls[1]?.messages.some((m) => m.text === HANDBACK_NUDGE));
  assert.deepEqual(ran, []);
});

// Known weakness (B-32): the words that count as "he asked" are broad, so ordinary questions license a reminder.
test("a question about tomorrow's weather does not license a reminder IMPEX makes on its own", { todo: "B-32: askedFor('schedule') matches 'tomorrow'" }, async () => {
  const { say, app } = session([call("1", "schedule_task", { message: "Check the weather again", in_seconds: 3600, reason: "it changes" }), { reply: "Sunny." }]);
  const r = await say("what is the weather like tomorrow?");
  assert.equal(r.steps[0]?.ok, false);
  assert.equal(app.schedule.list().length, 0);
});

test("a reminder asked for three messages ago does not license a different one now", { todo: "B-32: the last three user messages all count as 'said'" }, async () => {
  const { say, app } = session([
    call("1", "schedule_task", { message: "Call mom", in_seconds: 600 }), { reply: "Set." },
    { reply: "Paris." }, { reply: "Berlin." },
    call("2", "schedule_task", { message: "Review geography", in_seconds: 3600, reason: "to learn" }), { reply: "Done." },
  ]);
  await say("remind me in 10 minutes to call mom");
  await say("capital of France?");
  await say("capital of Germany?");
  const r = await say("capital of Italy?");
  assert.equal(r.steps[0]?.ok, false);
  assert.equal(app.schedule.list().length, 1);
});
