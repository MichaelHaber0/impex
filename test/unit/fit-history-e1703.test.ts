// What a free model is really sent of a long conversation (E-1703, E-1704). Every free provider cuts a request to its size with
// `src/models/providers/fit.ts`; the scripted provider of the other tests does not, so none of them saw that the summary of a long
// conversation never left IMPEX, and that "continue" hid the task it goes on with. Mocked: the network (a stub `fetch` that plays an
// OpenAI-compatible service). Real: the app, the router, the shortening, the provider's own code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../../src/app.ts";
import { STEER_PREFIX } from "../../src/brain/steer.ts";
import { SUMMARY_TAG } from "../../src/brain/compact.ts";
import { fitToBudget } from "../../src/models/providers/fit.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { testConfig } from "./helpers.ts";

const u = (text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({ role: "user", text, ...more });
const a = (text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({ role: "assistant", text, ...more });
/** One step of a task: a call and what came back. */
const step = (n: number, chars: number): ChatMessage[] => [a("", { toolCalls: [{ id: `c${n}`, name: "workspace_read", input: { path: `f${n}` } }] }), { role: "tool", toolCallId: `c${n}`, text: `result ${n} ${"x".repeat(chars)}` }];
const sum = (messages: ChatMessage[]) => messages.reduce((n, m) => n + m.text.length + JSON.stringify(m.toolCalls ?? "").length, 0);
const fit = (messages: ChatMessage[], room: number) => fitToBudget("", messages, undefined, room).messages;
const shown = (messages: ChatMessage[]) => messages.map((m) => m.text.split("\n")[0]!.slice(0, 40));

const summary = u(`${SUMMARY_TAG}\nMichael chose the blue design; the budget is 400 dollars.`, { internal: true });
const understood = a("Understood. I will continue from this summary.", { internal: true });

/** An app whose only model is behind the real provider code; `sent`: the messages of each request as they left it. */
function onService(answers: string[], env: Record<string, string> = {}, maxHistoryChars?: number) {
  const sent: Array<Array<{ role: string; content: string }>> = [];
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push((JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> }).messages);
    const content = answers.shift() ?? "ok";
    return new Response(JSON.stringify({ id: "1", object: "chat.completion", model: "m", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  const config = testConfig(env);
  const provider = new OpenAiCompatProvider({ id: "gemini", baseUrl: "https://service.test/v1", apiKey: "k", fetch, ...(maxHistoryChars ? { maxHistoryChars } : {}) });
  return { app: createApp(config, { adapters: [provider], stderr: { write: () => true } }), sent };
}

test("E-1703: after a long conversation was summed up, a free model is sent the summary", async () => {
  const { app, sent } = onService(["Michael chose the blue design; the budget is 400 dollars.", "The blue one."], { IMPEX_COMPACT_CHARS: "10000" });
  const session = app.orchestrator.createSession();
  session.messages.push(u("I take the blue design. The budget is 400 dollars."), a("Noted. " + "x".repeat(11_000)), u("And Italy?"), a("Rome."), u("And Japan?"), a("Tokyo."));
  await app.orchestrator.handle(session, "Which design did I choose?");
  assert.equal(sent.length, 2, "one request to sum up, one to answer");
  const said = sent[1]!.filter((m) => m.role !== "system").map((m) => m.content);
  assert.match(said[0]!, /Summary of the earlier conversation[\s\S]*blue design/);
  assert.deepEqual(said.slice(1), ["Understood. I will continue from this summary.", "And Italy?", "Rome.", "And Japan?", "Tokyo.", "Which design did I choose?"]);
});

test("E-1703: when a conversation is too long for a model, the summary stays and the oldest turns after it go", () => {
  const long = [summary, understood, u("old question " + "x".repeat(6_000)), a("old answer"), u("new question"), a("new answer"), u("newest")];
  assert.deepEqual(shown(fit(long, 200_000)), shown(long), "everything fits: nothing is left out");
  const small = fit(long, 3_000);
  assert.deepEqual(shown(small), shown([summary, understood, u("new question"), a("new answer"), u("newest")]));
  // A very long summary may not crowd out the conversation itself.
  const wordy = u(`${SUMMARY_TAG}\n${"He said a lot. ".repeat(1_000)}`, { internal: true });
  const both = fit([wordy, understood, u("q1"), a("a1 " + "y".repeat(1_500)), u("newest")], 6_000);
  assert.ok(sum(both) <= 6_100, `${sum(both)}`);
  assert.match(both[0]!.text, /^\[Summary[\s\S]*He said a lot\.[\s\S]*Shortened/);
  assert.deepEqual(shown(both).slice(2), shown([u("q1"), a("a1 " + "y".repeat(1_500)), u("newest")]));
  // Nor may it push out what he asks now: a pasted text that fits alone is still sent, and still fits.
  const pasted = u("Correct this letter: " + "w".repeat(5_600));
  assert.deepEqual(shown(fit([wordy, understood, pasted], 6_000)), shown([pasted]));
  const task = [u("Read the two files and compare them: " + "w".repeat(1_500)), ...step(1, 4_000), ...step(2, 4_000)];
  assert.ok(sum(fit([wordy, understood, ...task], 6_000)) <= 6_100, "the results of the task he is on have their place");
});

test("E-1704: \"continue\", and what he adds while a task runs, do not hide the task from a small model", () => {
  // Live: a goal's final check went on after a restart. Of its 56,000 characters a small model was sent the one line that said so.
  const task = [u("an earlier question"), a("an earlier answer " + "z".repeat(3_000)), u("Check these seven claims: one, two, three"), ...Array.from({ length: 30 }, (_, i) => step(i + 1, 3_000)).flat()];
  for (const last of [u("continue", { continuation: true }), u(`${STEER_PREFIX}only the first two`, { continuation: true })]) {
    const got = fit([...task, last], 8_000);
    assert.match(got[0]!.text, /^Check these seven claims: one, two, three\n\n\[IMPEX: your first \d+ steps of this task[^\n]*not shown/, last.text);
    assert.equal(got.at(-1)!.text, last.text);
    assert.match(got.at(-2)!.text, /^result 30 x{1000}/, "with what it found last");
    assert.ok(sum(got) <= 8_400, `${sum(got)}`);
  }
  // With a summary in front the note about the steps that were left out still stands on the task.
  const summed = fit([summary, understood, ...task.slice(2), u("continue", { continuation: true })], 8_000);
  assert.equal(summed[0]!.text, summary.text);
  assert.match(summed[2]!.text, /^Check these seven claims[\s\S]*not shown/);
});

test("E-1704: a task that goes on after \"continue\" reaches a small model with its request and its last results", async () => {
  const { app, sent } = onService(["The seventh claim fails."], {}, 9_000);
  const session = app.orchestrator.createSession();
  session.messages.push(u("Check these seven claims in the project: one, two, three", { continuation: false }), ...[1, 2, 3, 4, 5, 6].flatMap((n) => step(n, 3_000)));
  await app.orchestrator.handle(session, "continue");
  const said = sent[0]!.filter((m) => m.role !== "system");
  assert.match(said[0]!.content, /^Check these seven claims in the project/);
  assert.ok(said.some((m) => m.role === "tool" && m.content.startsWith("result 6 ")));
  assert.equal(said.at(-1)!.content, "continue");
});
