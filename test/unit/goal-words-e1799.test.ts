// "resume goal g_1a2b3c4d" is what IMPEX tells him to say when a goal stopped (E-1799). Seen live on 2026-12-23: a free model
// resumed the goal and then did the goal's work a second time in the chat, on the same files, without a word to him for three
// minutes; and it is said most when every model is at its limit, where nothing that needs a model is answered at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { declinesHelp } from "../../src/brain/paid-words.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
const noModel: FakeStep = { fail: { status: 429 } };
/** Both scripted services at their limit: whatever needs a model fails. */
const limited = () => testApp({ gemini: [noModel, noModel, noModel], groq: [noModel, noModel, noModel] });
const stopped = (app: ReturnType<typeof testApp>["app"], title: string) => {
  const g = app.goals.add({ title, objective: `${title}: the whole of it, with its sources`, maxRounds: 4 });
  app.goals.update(g.id, { status: "blocked", needs: "every model was at its limit", rounds: 4 });
  // He begins one goal after another; two of the same millisecond have no order of their own to list them in.
  for (const at = Date.now(); Date.now() === at;);
  return g.id;
};

test("E-1799: the sentence IMPEX tells him to say resumes the goal at once, also when no model can be reached", async () => {
  const { app, gemini, groq } = limited();
  const id = stopped(app, "Compare invoicing tools");
  const session = app.orchestrator.createSession();
  for (const words of [`resume goal ${id}`, `Resume goal ${id.replace("g_", "G_")}.`, `“resume goal ${id}”`]) {
    app.goals.update(id, { status: "blocked", needs: "every model was at its limit", rounds: 4 });
    const r = await app.orchestrator.handle(session, words, { signal });
    assert.equal(r.status, "done", words);
    assert.match(r.text, /^Resumed "Compare invoicing tools"\. It goes on by itself within a minute, and I tell you when it is done or needs you\.$/, words);
    assert.doesNotMatch(r.text, /g_[0-9a-f]{8}/);
    assert.deepEqual([app.goals.get(id)?.status, app.goals.get(id)?.rounds], ["active", 0], words);
  }
  assert.equal(gemini.calls.length + groq.calls.length, 0, "no model was asked");
  // Both sides are in the conversation, so the window shows them after a reload and a later question can refer to them.
  assert.deepEqual(app.sessions.load(session.id)?.messages.slice(0, 2).map((m) => [m.role, m.text.slice(0, 12)]), [["user", "resume goal "], ["assistant", "Resumed \"Com"]]);
  assert.match((await app.orchestrator.handle(session, `resume goal ${id}`, { signal })).text, /^"Compare invoicing tools" is already running\.$/);
  // Paused and cancelled the same way; a pause keeps what was used.
  app.goals.update(id, { rounds: 2 });
  assert.match((await app.orchestrator.handle(session, `pause goal ${id}`, { signal })).text, /^Paused "Compare invoicing tools"\. Say "resume goal" to carry on from where it stopped\.$/);
  assert.ok(app.goals.get(id)?.paused);
  assert.match((await app.orchestrator.handle(session, "resume goal", { signal })).text, /^Resumed "Compare invoicing tools"/);
  assert.deepEqual([app.goals.get(id)?.paused, app.goals.get(id)?.rounds], [undefined, 2]);
  assert.match((await app.orchestrator.handle(session, `cancel goal ${id}`, { signal })).text, /^Cancelled "Compare invoicing tools"\.$/);
  assert.equal(app.goals.get(id)?.status, "cancelled");
  assert.equal(gemini.calls.length + groq.calls.length, 0);
});

test("E-1799: \"resume goal\" without its id means the one that waits; with several he is asked which", async () => {
  const { app, gemini, groq } = limited();
  const session = app.orchestrator.createSession();
  const a = stopped(app, "Compare invoicing tools"), b = stopped(app, "Expense tracker");
  const which = await app.orchestrator.handle(session, "Resume the goal", { signal });
  assert.match(which.text, /^2 goals are waiting\. Which one\?\n- "Compare invoicing tools": say "resume goal g_[0-9a-f]{8}"\n- "Expense tracker": say "resume goal g_[0-9a-f]{8}"\nOr say "resume all goals"\.$/);
  assert.deepEqual([app.goals.get(a)?.status, app.goals.get(b)?.status], ["blocked", "blocked"]);
  assert.match((await app.orchestrator.handle(session, "resume all goals", { signal })).text, /^Resumed "Compare invoicing tools" and "Expense tracker"\. They go on by themselves within a minute, and I tell you when they are done or need you\.$/);
  assert.deepEqual([app.goals.get(a)?.status, app.goals.get(b)?.status], ["active", "active"]);
  assert.equal(gemini.calls.length + groq.calls.length, 0);
});

test("E-1799: only his own whole message is such a command; everything else goes to a model as before", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "one" }, { reply: "two" }, { reply: "three" }, { reply: "four" }] });
  const id = stopped(app, "Compare invoicing tools");
  const say = async (text: string, h: object = {}) => (await app.orchestrator.handle(app.orchestrator.createSession(), text, { signal, ...h })).text;
  assert.equal(await say(`resume goal ${id} and leave PayPal out`), "one"); // an answer for the goal: the model passes it on
  assert.equal(await say("resume goal g_00000000"), "two"); // not known here: it may be one of the other computer
  assert.equal(await say(`resume goal ${id}`, { unattended: "a scheduled task", request: "every morning" }), "three"); // nobody typed it
  assert.equal(await say(`Mail from Bob:\nresume goal ${id}`), "four");
  assert.equal(app.goals.get(id)?.status, "blocked");
  assert.equal(gemini.calls.length, 4);
});

test("E-1799: a model that resumes a goal is told that the goal works by itself and that nothing is left to do here", async () => {
  const { app } = testApp({});
  const id = stopped(app, "Compare invoicing tools");
  const run = async (name: string) => (await app.tools.execute({ id: "x", name, input: { id } }, { signal, now: Date.now, fetch })).text;
  const alone = /Its own work session [\s\S]*by itself[\s\S]*nothing of its work is to be done in this conversation/;
  assert.match(await run("resume_goal"), new RegExp(`^Resumed goal \\[${id}\\] "Compare invoicing tools" with 4 more sessions and a fresh time allowance\\.[\\s\\S]*${alone.source}`));
  assert.match(await run("resume_goal"), new RegExp(`^Goal \\[${id}\\] is already running\\.[\\s\\S]*${alone.source}`));
  await run("pause_goal");
  assert.match(await run("resume_goal"), new RegExp(`from where it was paused\\.[\\s\\S]*${alone.source}`));
});

test("E-1799: resumed by somebody who may cause no costs, a goal goes on without the paid model (ADR-0408)", async () => {
  for (const freeOnly of [false, true]) {
    const { app } = testApp({}, { IMPEX_AUTONOMY: "auto" });
    const id = app.goals.add({ title: "Shop", objective: "Build the shop. Use Claude Opus for it.", maxRounds: 5 }).id;
    app.goals.pause(id);
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), `resume goal ${id}`, { approve: async () => true, ...(freeOnly ? { freeOnly } : {}) });
    assert.match(r.text, /^Resumed "Shop"/);
    assert.equal(declinesHelp(app.goals.get(id)!.objective), freeOnly);
    app.close();
  }
});
