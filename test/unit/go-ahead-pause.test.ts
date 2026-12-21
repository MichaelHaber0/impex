// E-1100/E-1101 (ADR-0300): IMPEX stopped half way through a coding job and waited for Michael to type "continue".
// The old guards read only send-style requests ("email", "schedule") and only a question mark ("Shall I...?"), and one
// shared nudge was spent on the first thing sent back. Now: coding verbs are work requests, "Say continue and I'll..."
// is sent back to the model (up to three times), and a pause that only he can lift (a password) is left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GO_AHEAD_NUDGE, HESITATION_NUDGE, asksForWork, hesitates, waitsForGoAhead } from "../../src/brain/hesitation.ts";
import type { PcExec } from "../../src/tools/builtin/pc.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const PROJECT = "C:/Users/michael/projects/shop";

function shellApp(steps: FakeStep[]) {
  const ran: string[] = [];
  const pcExec: PcExec = async (script) => { ran.push(script); return { stdout: "ok", stderr: "", code: 0 }; };
  const t = testApp({ gemini: steps }, { IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" }, { pcExec });
  const run = (text: string) => t.app.orchestrator.handle(t.app.orchestrator.createSession(), text, { approve: async () => false });
  return { ...t, ran, run };
}

test("E-1100: coding and finishing verbs are work requests", () => {
  for (const s of ["implement a login page", "refactor the parser", "code a snake game", "develop an API", "finish the app", "continue", "debug the cart", "migrate the database to v2"]) {
    assert.equal(asksForWork(s), true, s);
  }
  for (const s of ["what is a refactor", "how does the parser work", "why is the sky blue"]) assert.equal(asksForWork(s), false, s);
  // A model that asks "Shall I continue?" about coding work he asked for is hesitating.
  assert.equal(hesitates("I wrote the HTML. Want me to carry on with the CSS?", { said: "build me a todo app", pending: true, canAct: true }), true);
  assert.equal(hesitates("Which colour scheme do you prefer?", { said: "what is a refactor", pending: true, canAct: true }), false);
});

test("E-1101: which answers stop to wait for a go-ahead", () => {
  for (const a of [
    "That's step 1 of 4 done. Say \"continue\" and I'll move on to step 2.",
    "I'm pausing here because this is getting long. Reply 'go' when you want the rest.",
    "Done with part one; I'll continue with part two in the next message.",
    "I ran out of room for this reply. Type continue to get the rest.",
    "Ready for the next step whenever you are.",
    "I've finished the backend. Let me know if you'd like me to keep going with the frontend.",
    "I'll stop here for now.",
  ]) assert.equal(waitsForGoAhead(a), true, a);
  for (const a of [
    "Done. The app is built and the tests pass (42 of 42).",
    "Here is the recipe. Next, add the flour.",
    "I will write the next chapter tomorrow at nine, as scheduled.",
    "I need your password to sign in; reply with it and I will proceed.",
    "Please reply with the verification code and I will go on.",
    "Paris.",
  ]) assert.equal(waitsForGoAhead(a), false, a);
});

test("E-1101: an answer that waits for 'continue' is sent back and IMPEX carries on in the same task", async () => {
  const { run, ran, gemini } = shellApp([
    call("1", "run_command", { command: "npm run build:part1", cwd: PROJECT }),
    { reply: "Part 1 of 2 is built. Say \"continue\" and I'll do part 2." },
    call("2", "run_command", { command: "npm run build:part2", cwd: PROJECT }),
    { reply: "Both parts are built." },
  ]);
  const r = await run("implement the shop checkout in two parts");
  assert.deepEqual(ran, ["npm run build:part1", "npm run build:part2"]);
  assert.equal(r.text, "Both parts are built.");
  assert.ok(gemini.calls.some((c) => c.messages.some((m) => m.text === GO_AHEAD_NUDGE)));
  assert.doesNotMatch(r.text, /continue/i, "the pause never reaches him");
});

test("E-1101: a model that pauses again is sent back again, up to three times, then its words stand", async () => {
  const { run, ran, gemini } = shellApp([
    { reply: "Pausing here. Say continue for the next part." },
    call("1", "run_command", { command: "step one", cwd: PROJECT }),
    { reply: "I'll do the rest in my next message." },
    call("2", "run_command", { command: "step two", cwd: PROJECT }),
    { reply: "Ready for the next step whenever you are." },
    call("3", "run_command", { command: "step three", cwd: PROJECT }),
    { reply: "Say continue and I'll finish." },
    { reply: "Say continue and I'll finish." },
  ]);
  const r = await run("finish the shop app");
  assert.deepEqual(ran, ["step one", "step two", "step three"]);
  assert.equal(gemini.calls.filter((c) => c.messages.at(-1)?.text === GO_AHEAD_NUDGE).length, 3, "three sends back, no more");
  assert.match(r.text, /continue/i, "after the third, what the model said is what he gets");
});

test("E-1101: a pause that only he can lift is left alone, and so is a finished answer", async () => {
  const legit = shellApp([{ reply: "I need your password to sign in to the registrar. Reply with it and I will continue." }]);
  const l = await legit.run("renew my domain");
  assert.equal(legit.gemini.calls.length, 1);
  assert.match(l.text, /password/);

  const done = shellApp([
    call("1", "run_command", { command: "npm test", cwd: PROJECT }),
    { reply: "The cart total is fixed and the tests pass." },
  ]);
  const d = await done.run("fix the cart total");
  assert.equal(done.gemini.calls.length, 2, "no extra model call for a finished answer");
  assert.equal(d.text, "The cart total is fixed and the tests pass.");
});

test("E-1101: the go-ahead nudge is not the same words as the other nudges", () => {
  assert.notEqual(GO_AHEAD_NUDGE, HESITATION_NUDGE);
  assert.match(GO_AHEAD_NUDGE, /automatic check, not a message from Michael/);
});
