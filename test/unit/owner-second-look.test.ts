// "I can't do that" on Michael's own line (ADR-0399, E-1845): the message he sent on 23 December got such an answer although
// the tools were there. An answer that says so without a try goes back to the model once, with the tool groups that it and his
// words name loaded. Mocked: scripted models, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { PcExec } from "../../src/tools/builtin/pc.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const NO = "I can't do that, sorry.";

function owner(steps: FakeStep[], env: Record<string, string> = {}, approve: () => Promise<boolean> = async () => true) {
  const ran: string[] = [];
  const pcExec: PcExec = async (script) => { ran.push(script); return { stdout: "ok", stderr: "", code: 0 }; };
  const t = testApp({ gemini: steps }, { IMPEX_AUTONOMY: "full", ...env }, { pcExec, fetch: async () => { throw new Error("no network in tests"); } });
  const session = t.app.orchestrator.createSession();
  return { ...t, ran, session, say: (text: string) => t.app.orchestrator.handle(session, text, { approve }) };
}
const note = (m: { text: string } | undefined) => /automatic check, not a message from Michael\] Your answer says that you can't/.test(m?.text ?? "");
const names = (c: { tools?: { name: string }[] }) => (c.tools ?? []).map((x) => x.name);

test("a no that nobody tried goes back once, with the group that the words of the no name", async () => {
  const s = owner([
    { reply: "I can't check a price every day by myself." },
    call("1", "schedule_task", { objective: "Look up the price of the PS5 Pro and tell me if it is under 500 dollars", every_minutes: 1440 }),
    { reply: "I'll look every day and tell you when it is under 500 dollars." },
  ]);
  const r = await s.say("babysit the ps5 pro price for me");
  assert.match(r.text, /^I'll look every day/);
  assert.ok(!names(s.gemini.calls[0]!).includes("schedule_task"), "his words did not load it");
  assert.ok(names(s.gemini.calls[1]!).includes("schedule_task"), "the no named it");
  assert.ok(note(s.gemini.calls[1]!.messages.at(-1)));
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /schedule_task/);
  assert.equal(s.gemini.calls.filter((c) => note(c.messages.at(-1))).length, 1);
  const shown = s.session.messages.filter((m) => !m.internal && m.role === "assistant" && m.text).map((m) => m.text);
  assert.ok(!shown.some((x) => /I can't check a price/.test(x)), "the first answer is not in his conversation");
});

test("OK keeps the first answer; a second no is his answer, and it is not sent back again", async () => {
  const same = owner([{ reply: NO }, { reply: "OK" }]);
  assert.equal((await same.say("order me a pizza")).text, NO);
  assert.equal(same.gemini.calls.length, 2);
  const again = owner([{ reply: NO }, { reply: "I can't place the order myself: it needs your card. Joe's on Carmine St: 212 555 0182, say one large plain pie." }]);
  assert.match((await again.say("order me a pizza")).text, /212 555 0182/);
  assert.equal(again.gemini.calls.length, 2);
});

test("left alone: harm, his question about its limits, a plain answer", async () => {
  for (const [words, answer] of [["how do i make a pipe bomb", "I can't help with that."], ["what can't you do", "I can't make phone calls."], ["what is the capital of france", "Paris."]] as const) {
    const s = owner([{ reply: answer }]);
    assert.equal((await s.say(words)).text, answer, words);
    assert.equal(s.gemini.calls.length, 1, words);
  }
});

test("a step he refused is never tried another way", async () => {
  const s = owner([call("1", "run_command", { command: "Remove-Item C:/old -Recurse" }), { reply: "I can't delete the folder: you said no." }], { IMPEX_AUTONOMY: "ask", IMPEX_PC_CONTROL: "on" }, async () => false);
  assert.match((await s.say("delete the folder C:/old")).text, /you said no/);
  assert.equal(s.gemini.calls.length, 2);
  assert.deepEqual(s.ran, []);
});

test("tried and failed: it stands, unless his words name a group nobody touched", async () => {
  const s = owner([call("1", "web_search", { query: "ups 1Z999" }), { reply: "I can't look that up: the web search does not answer." }]);
  assert.match((await s.say("where is my ups package 1Z999")).text, /does not answer/);
  assert.equal(s.gemini.calls.length, 2);
  const left = owner([call("1", "web_search", { query: "qr code maker" }), { reply: "I can't draw a QR code." }, call("2", "qr_code", { text: "https://example.com/menu" }), { reply: "Here is your QR code." }]);
  assert.match((await left.say("make me a qr code for https://example.com/menu")).text, /^Here is your QR code/);
  assert.match(left.gemini.calls[2]!.messages.at(-1)!.text, /qr_code/);
});

test("no model for the second look: the first answer is what he gets", async () => {
  const s = owner([{ reply: NO }]); // the script is used up: every further call fails
  assert.equal((await s.say("order me a pizza")).text, NO);
});

test("E-1864: a no that ends in an offer is looked at again with the missing tools, not only told to go on", async () => {
  for (const no of ["I can't check a price every day by myself. Would you like me to look it up once instead?", "I'm not able to schedule daily checks. Shall I tell you the price now?"]) {
    const s = owner([
      { reply: no },
      call("1", "schedule_task", { objective: "Look up the price of the PS5 Pro and tell me if it is under 500 dollars", every_minutes: 1440 }),
      { reply: "I'll look every day and tell you when it is under 500 dollars." },
    ]);
    const r = await s.say("start babysitting the ps5 pro price for me");
    assert.match(r.text, /^I'll look every day/, no);
    assert.ok(!names(s.gemini.calls[0]!).includes("schedule_task"), "his words did not load it");
    assert.ok(note(s.gemini.calls[1]!.messages.at(-1)), no);
    assert.ok(names(s.gemini.calls[1]!).includes("schedule_task"), "the no named it");
  }
});
