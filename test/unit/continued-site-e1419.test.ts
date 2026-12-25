// E-1419: a website task that IMPEX was stopped in (a restart, a deploy, a crash), or that Michael told to continue, was judged by the word
// "Continue" and by the steps of the new run alone. No website was asked for in that, so nothing looked at the site: "Your website is
// ready." was the answer, and the task was done, although no check had ever run.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";

const WS = "w-aaaaaaaaaaaa";
const BUILT = `Built 1 page(s) of "Harbour Lantern Coffee" in workspace ${WS}, folder site/ (8 files): index.html.`;
const PASS = `Result: PASS (0 blocker, 0 major, 0 minor, 1 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, large 1920, 1 page(s), 0 flow(s), 9s.\nChecked: site/ in workspace ${WS}.`;
const FAIL = `Result: FAIL (0 blocker, 2 major, 0 minor, 0 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, large 1920, 1 page(s), 0 flow(s), 9s.\nChecked: site/ in workspace ${WS}.`;
const did = (id: string, name: string, input: unknown, text: string, isError = false): ChatMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id, name, input }] }, { role: "tool", text, toolCallId: id, ...(isError ? { isError: true } : {}) }];
const build = did("b1", "site_build", { workspace: WS, spec: { name: "Harbour Lantern Coffee" } }, BUILT);
const asked: ChatMessage = { role: "user", text: "Build me a website for Harbour Lantern Coffee, my coffee roastery." };
const READY = "Your website is ready.";

/** The next run of a conversation that holds these messages, with a model that only says the site is ready. */
async function goOn(messages: ChatMessage[], text = "Continue", o: { resume?: boolean; replies?: FakeStep[] } = {}) {
  const t = testApp({ gemini: o.replies ?? Array.from({ length: 5 }, () => ({ reply: READY })), groq: [] });
  const session = { id: "s-continued", messages: [asked, ...messages] };
  const r = await t.app.orchestrator.handle(session, text, { approve: async () => true, ...(o.resume ? { resume: true, carriedOn: true } : {}) });
  return { r, calls: t.gemini.calls.length, sent: t.gemini.calls.at(-1)?.messages.map((m) => m.text).join("\n") ?? "" };
}

test("E-1419: a website task that goes on after a stop is held to its check, by itself and on his word", async () => {
  for (const o of [{ resume: true }, {}]) {
    const { r, calls, sent } = await goOn(build, "Continue", o);
    assert.notEqual(r.status, "done", JSON.stringify(o));
    assert.ok(calls > 1, "the model is sent back");
    assert.match(sent, /IMPEX verifier/);
    assert.match(r.text, /not finished: [^|]*site/);
  }
});

test("E-1419: a check that failed before the stop still counts, one that passed is enough", async () => {
  const failed = await goOn([...build, ...did("c1", "site_check", { workspace: WS }, FAIL, true)]);
  assert.notEqual(failed.r.status, "done");
  assert.match(failed.r.text, /still fails its own test/);
  const passed = await goOn([...build, ...did("c1", "site_check", { workspace: WS }, PASS)]);
  assert.equal(passed.r.status, "done");
  assert.equal(passed.calls, 1);
});

test("E-1419: a site that was finished and told is not told again for a word like ok", async () => {
  const { r, calls } = await goOn([...build, ...did("c1", "site_check", { workspace: WS }, PASS), { role: "assistant", text: "Your website is ready. It passed its check." }], "ok", { replies: [{ reply: "Good." }] });
  assert.equal(r.text, "Good.");
  assert.equal(r.status, "done");
  assert.equal(calls, 1);
});

test("E-1419: a new request after a website is judged by itself", async () => {
  const { r, calls } = await goOn([...build, { role: "assistant", text: "I built it, not checked yet." }], "What does arabica mean?", { replies: [{ reply: "A species of coffee plant." }] });
  assert.equal(r.text, "A species of coffee plant.");
  assert.equal(calls, 1);
});

test("E-1419: what the answer says about the site's test is held against the check from before the stop", async () => {
  const said = "It passed all its checks and works on every phone.";
  const { r } = await goOn([...build, ...did("c1", "site_check", { workspace: WS }, FAIL, true)], "Continue", { replies: Array.from({ length: 5 }, () => ({ reply: said })) });
  assert.notEqual(r.status, "done");
  assert.ok(r.notices.some((n) => /IMPEX's record of this task says otherwise/.test(n)), JSON.stringify(r.notices));
});

test("E-1419: a first try that ended before its first step is judged by what was asked for, too", async () => {
  const { r, calls } = await goOn([]);
  assert.notEqual(r.status, "done");
  assert.ok(calls > 1);
  assert.match(r.text, /not finished: no tool made a website/);
});
