// What a task sends to the model, measured (ISSUES E-74 to E-76). Every model call re-sends the whole task so far, so
// what stays in the model's view decides what a long task costs: on the free tiers that is the daily allowance.
// Scripted models (FakeProvider), no network. The numbers in the assertions are budgets: the measured value before
// each fix is written beside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { CLEARED } from "../../src/brain/compact.ts";
import { TRIMMED } from "../../src/models/providers/fit.ts";
import { INPUT_SHORTENED, keepRecentResults, runTask, SHORTENED, type TaskOptions } from "../../src/brain/agent.ts";
import { clearOldResults, recentFrom } from "../../src/brain/compact.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { fitRequest } from "../../src/models/providers/fit.ts";
import type { AdapterRequest, ChatMessage } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";

const groqModel = findModel("groq", "openai/gpt-oss-120b")!;

/** Characters of one request as the adapter receives it: prompt, tool list and conversation. */
export const sent = (req: AdapterRequest): number =>
  req.system.length + JSON.stringify(req.tools ?? []).length + req.messages.reduce((n, m) => n + m.text.length + (m.toolCalls ? JSON.stringify(m.toolCalls).length : 0), 0);

const page = (n: number, size: number) => `PAGE ${n} `.padEnd(size, `line of page ${n}. `);
const readPage: Tool<{ n: number }> = {
  name: "read_page", description: "Read a page", risk: "read_only",
  input: z.object({ n: z.number() }).strict(),
  run: async ({ n }) => page(n, 18_000),
};
const saveFile: Tool<{ path: string; content: string }> = {
  name: "save_file", description: "Save a file", risk: "reversible",
  input: z.object({ path: z.string(), content: z.string() }).strict(),
  run: async ({ path: p }) => `Saved ${p}.`,
};

function setup(script: FakeStep[], over: Partial<TaskOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-budget-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const groq = new FakeProvider("groq", script);
  const router = createRouter({ candidates: [groqModel], registry: createRegistry([groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const opts: TaskOptions = {
    router, tools: createToolRegistry([readPage, saveFile]), logger, autonomy: "full",
    system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 40, maxTimeMs: 60_000, maxCostUsd: 1 },
    ...over,
  };
  return { opts, groq };
}

const call = (id: string, name: string, input: unknown) => ({ id, name, input });
const plan = (id: string, steps: Array<[string, string]>) => call(id, "update_plan", { steps: steps.map(([title, status]) => ({ title, status, ...(status === "done" ? { note: "every call succeeded" } : {}) })) });

const total = (calls: AdapterRequest[]) => calls.reduce((n, c) => n + sent(c), 0);
const largest = (calls: AdapterRequest[]) => Math.max(...calls.map(sent));

test("E-75: a task that reads 12 large pages sends each page whole twice, not four times", async () => {
  const script: FakeStep[] = [{ reply: "", stopReason: "tool_use", toolCalls: [plan("p0", [["read the pages", "in_progress"]])] }];
  for (let i = 1; i <= 12; i++) script.push({ reply: `Page ${i} noted.`, stopReason: "tool_use", toolCalls: [call(`r${i}`, "read_page", { n: i })] });
  script.push({ reply: "", stopReason: "tool_use", toolCalls: [plan("p1", [["read the pages", "done"]])] }, { reply: "All twelve pages read." });
  const { opts, groq } = setup(script);
  const r = await runTask(opts, [], "read the twelve pages and tell me what they say");
  assert.equal(r.record.status, "done");
  assert.equal(groq.calls.length, 15);
  // Before: 883,899 characters over the 15 calls, 81,281 in the largest.
  assert.ok(total(groq.calls) < 560_000, `sent ${total(groq.calls)}`);
  assert.ok(largest(groq.calls) < 50_000, `largest ${largest(groq.calls)}`);
  // The page just read is always whole, and so is the one before it.
  const afterThird = groq.calls[4]!.messages.filter((m) => m.role === "tool" && m.text.startsWith("PAGE"));
  assert.deepEqual(afterThird.map((m) => m.text.length > 17_000), [false, true, true]);
  assert.ok(afterThird[0]!.text.endsWith(SHORTENED));
  // What is saved for the conversation is not shortened.
  assert.equal(r.messages.filter((m) => m.role === "tool" && m.text.length === 18_000).length, 12);
  // The task's record says where its characters went.
  assert.deepEqual(Object.keys(r.record.sent ?? {}), ["system", "tools", "history", "task"]);
  assert.equal(r.record.sent!.tools, groq.calls.reduce((n, c) => n + JSON.stringify(c.tools ?? []).length, 0));
  assert.equal(r.record.sent!.history, 0);
  assert.equal(r.record.sent!.task, groq.calls.reduce((n, c) => n + sent({ ...c, system: "", tools: [] }) - 2, 0));
  assert.equal(r.record.sent!.system, 15 * "sys".length);
});

test("E-76: a task that writes 10 files does not send each file again with every later call", async () => {
  const script: FakeStep[] = [{ reply: "", stopReason: "tool_use", toolCalls: [plan("p0", [["write the files", "in_progress"]])] }];
  for (let i = 1; i <= 10; i++) script.push({ reply: "", stopReason: "tool_use", toolCalls: [call(`w${i}`, "save_file", { path: `f${i}.ts`, content: page(i, 6_000) })] });
  script.push({ reply: "", stopReason: "tool_use", toolCalls: [plan("p1", [["write the files", "done"]])] }, { reply: "Ten files written." });
  const { opts, groq } = setup(script);
  const r = await runTask(opts, [], "write the ten files");
  assert.equal(r.record.status, "done");
  // Before: 423,243 characters over the 13 calls, 63,224 in the largest.
  assert.ok(total(groq.calls) < 290_000, `sent ${total(groq.calls)}`);
  assert.ok(largest(groq.calls) < 32_000, `largest ${largest(groq.calls)}`);
  const lastCall = groq.calls.at(-1)!.messages.flatMap((m) => m.toolCalls ?? []).filter((c) => c.name === "save_file");
  const contents = lastCall.map((c) => (c.input as { content: string }).content);
  assert.equal(contents.length, 10);
  assert.ok(contents[0]!.startsWith("PAGE 1 ") && contents[0]!.endsWith(INPUT_SHORTENED(5_700)), contents[0]!.slice(-120));
  assert.equal(contents[9]!.length, 6_000); // the newest calls are whole
  assert.equal((lastCall[0]!.input as { path: string }).path, "f1.ts"); // short arguments are untouched
  // The saved conversation keeps every call as it was made.
  assert.ok(r.messages.flatMap((m) => m.toolCalls ?? []).filter((c) => c.name === "save_file").every((c) => (c.input as { content: string }).content.length === 6_000));
});

test("E-2050, live 2026-12-24: IMPEX's own note about a shortened text is never written down as content", async () => {
  // A model had seen its earlier calls with the note in them and wrote one like it: the note went into a web page in place of the form.
  const saved: string[] = [], keep: Tool<{ path: string; content: string }> = { ...saveFile, run: async ({ path: p, content }) => { saved.push(content); return `Saved ${p}.`; } };
  const whole = page(1, 2_000), copied = `${whole.slice(0, 300)}\n${INPUT_SHORTENED(2_102)}`, old = `${whole.slice(0, 700)}\n${SHORTENED}`;
  const { opts, groq } = setup([
    { reply: "", stopReason: "tool_use", toolCalls: [call("a", "save_file", { path: "a.html", content: copied }), call("b", "save_file", { path: "b.html", content: old })] },
    { reply: "", stopReason: "tool_use", toolCalls: [call("c", "save_file", { path: "a.html", content: whole })] },
    { reply: "Saved." },
  ]);
  opts.tools = createToolRegistry([readPage, keep]);
  await runTask(opts, [], "save the page");
  assert.deepEqual(saved, [whole], "only the call with the text itself ran");
  const answers = groq.calls[1]!.messages.filter((m) => m.role === "tool").map((m) => m.text);
  assert.match(answers[0]!, /^Not run: "content" holds IMPEX's own note about a text that is not repeated\. .*Send that text in full/, answers[0]);
  assert.match(answers[1]!, /^Not run: "content" holds IMPEX's own note/, answers[1]);
  // E-2168: also as the whole text, and inside a text that is itself JSON.
  for (const content of [SHORTENED, CLEARED, TRIMMED, JSON.stringify({ html: old })]) {
    const one = setup([{ reply: "", stopReason: "tool_use", toolCalls: [call("e", "save_file", { path: "e.html", content })] }, { reply: "Not saved." }]);
    one.opts.tools = createToolRegistry([readPage, keep]);
    await runTask(one.opts, [], "save the page");
    assert.deepEqual(saved, [whole], content.slice(0, 80));
  }
  // Text about such notes is no copy of one.
  const about = "The note starts with [IMPEX: and says how many more characters were sent. [Shortened to save tokens] is another.";
  const other = setup([{ reply: "", stopReason: "tool_use", toolCalls: [call("d", "save_file", { path: "d.md", content: about })] }, { reply: "Saved." }]);
  other.opts.tools = createToolRegistry([readPage, keep]);
  await runTask(other.opts, [], "save the note");
  assert.equal(saved.at(-1), about);
});

const result = (id: string, text: string): ChatMessage => ({ role: "tool", text, toolCallId: id });
const turn = (ids: string[], name = "read_page"): ChatMessage => ({ role: "assistant", text: "", toolCalls: ids.map((id) => call(id, name, { n: 1 })) });

/** A program as `workspace_read` shows it: the first line says how much of the file was read, then every line with its number. */
const program = Array.from({ length: 80 }, (_, i) => `${i + 1}| ${i % 3 === 0 ? `test("case ${i}", () => {` : i % 3 === 1 ? `  assert.throws(() => store.add(${i}, "Food", "not a date"), /Date/);` : "});"}`).join("\n");
const readOf = `store.test.js (lines 1-80 of 80)\n${program}`;

test("E-1568: a file IMPEX repeats only the start of does not look like a file that is cut off", async () => {
  // Live: an auditor was shown a 125-line test file up to "33| }" (the line is "33| });") under a first line that says "lines
  // 18-125 of 125", and refuted a finished goal: "store.test.js is truncated at line 33 ... a closing brace is missing".
  const turns = Array.from({ length: 6 }, (_, i) => [turn([`r${i}`]), result(`r${i}`, readOf)]).flat();
  const older = keepRecentResults([{ role: "user", text: "check it" }, ...turns]).find((m) => m.role === "tool")!.text;
  const earlier = clearOldResults([{ role: "user", text: "read it" }, turn(["a"]), result("a", readOf), { role: "assistant", text: "Read." }, { role: "user", text: "And the other file?" }]).find((m) => m.role === "tool")!.text;
  const fitted = fitRequest([{ role: "user", text: "check it" }, ...turns], 12_000).find((m) => m.role === "tool")!.text;
  for (const [how, text] of Object.entries({ older, earlier, fitted })) {
    const lines = text.split("\n");
    assert.ok(text.length < 1_000 && lines.length > 3, `${how}: ${text.length} characters`);
    for (const line of lines.slice(0, -1)) assert.ok(readOf.split("\n").includes(line), `${how}: a line is cut in its middle: ${line}`);
    assert.match(lines.at(-1)!, /^\[IMPEX .*\bis complete\b.*call the tool again/i, how);
    assert.doesNotMatch(lines.at(-1)!, /truncat|shorten|dropped|cleared|cut/i, how);
  }
  // A text that is one long line is still repeated up to its bound.
  const oneLine = keepRecentResults([{ role: "user", text: "go" }, ...Array.from({ length: 6 }, (_, i) => [turn([`p${i}`]), result(`p${i}`, "x".repeat(5_000))]).flat()]).find((m) => m.role === "tool")!.text;
  assert.ok(oneLine.startsWith("x".repeat(600)));
});

test("E-75: results the model has not read yet are never shortened, however many or large", () => {
  const big = page(1, 18_000);
  const messages: ChatMessage[] = [
    { role: "user", text: "read them" },
    turn(["a"]), result("a", big),
    turn(["b", "c", "d", "e", "f"]), ...["b", "c", "d", "e", "f"].map((id) => result(id, big)),
  ];
  const view = keepRecentResults(messages);
  assert.deepEqual(view.filter((m) => m.role === "tool").map((m) => m.text.length === 18_000), [false, true, true, true, true, true]);
});

test("E-75: small results are kept as before, the newest four whole", () => {
  const messages: ChatMessage[] = [{ role: "user", text: "go" }];
  for (let i = 0; i < 7; i++) messages.push(turn([`t${i}`]), result(`t${i}`, page(i, 3_000)));
  const whole = keepRecentResults(messages).filter((m) => m.role === "tool").map((m) => m.text.length === 3_000);
  assert.deepEqual(whole, [false, false, false, true, true, true, true]);
  const few = messages.slice(0, 7);
  assert.equal(keepRecentResults(few), few); // nothing to shorten: the same array
});

test("E-76: Claude's own copy of an older call turn is shortened with it, and its thinking is kept", () => {
  const content = page(1, 5_000);
  const native = { provider: "anthropic" as const, content: [{ type: "thinking", thinking: "t", signature: "s" }, { type: "tool_use", id: "w0", name: "save_file", input: { path: "a.ts", content } }] };
  const messages: ChatMessage[] = [
    { role: "user", text: "go" },
    { role: "assistant", text: "", toolCalls: [call("w0", "save_file", { path: "a.ts", content })], native },
    result("w0", "Saved a.ts."),
  ];
  for (let i = 0; i < 4; i++) messages.push(turn([`t${i}`]), result(`t${i}`, "ok"));
  const old = keepRecentResults(messages)[1]!;
  const blocks = old.native!.content as Array<{ type: string; input?: { content: string }; signature?: string }>;
  assert.equal(blocks[0]!.signature, "s");
  assert.equal(blocks[1]!.input!.content, (old.toolCalls![0]!.input as { content: string }).content);
  assert.ok(blocks[1]!.input!.content.length < 500);
  assert.equal((messages[1]!.toolCalls![0]!.input as { content: string }).content.length, 5_000); // the original is not changed
});

test("E-75: a continued task does not send every earlier result whole again", async () => {
  const before: ChatMessage[] = [{ role: "user", text: "read the twelve pages and tell me what they say" }];
  for (let i = 1; i <= 8; i++) before.push(turn([`r${i}`]), result(`r${i}`, page(i, 18_000)));
  before.push({ role: "assistant", text: "Stopped at the step limit." });
  const { opts, groq } = setup([{ reply: "Eight pages read so far." }], { continues: true });
  await runTask(opts, before, "continue");
  // Before: all eight pages whole, 144,000 characters of them; now the newest two.
  assert.ok(sent(groq.calls[0]!) < 50_000, `sent ${sent(groq.calls[0]!)}`);
  assert.equal(groq.calls[0]!.messages.filter((m) => m.role === "tool" && m.text.length === 18_000).length, 2);
});

test("E-74: recentFrom is Michael's last three requests, or the last 40 messages", () => {
  const chat: ChatMessage[] = [];
  for (let i = 0; i < 10; i++) chat.push({ role: "user", text: `question ${i}` }, { role: "assistant", text: "answer" });
  assert.equal(recentFrom(chat), 0); // 20 messages: all of it
  for (let i = 10; i < 40; i++) chat.push({ role: "user", text: `question ${i}` }, { role: "assistant", text: "answer" });
  assert.equal(recentFrom(chat), 40); // 80 messages: the last 40
  const long: ChatMessage[] = [{ role: "user", text: "old" }, { role: "assistant", text: "a" }, { role: "user", text: "one" }];
  for (let i = 0; i < 60; i++) long.push(turn([`x${i}`]), result(`x${i}`, "ok"));
  long.push({ role: "assistant", text: "done" }, { role: "user", text: "two" }, { role: "assistant", text: "b" }, { role: "user", text: "three" }, { role: "assistant", text: "c" });
  assert.equal(recentFrom(long), 2); // a long task is kept whole: back to the third-last request
  assert.equal(recentFrom([]), 0);
});

test("E-74: a plain question long after the conversation used a tool group gets the plain tool list", async () => {
  const fresh = testApp({ gemini: [{ reply: "Paris." }], groq: [{ reply: "Paris." }] });
  await fresh.app.orchestrator.handle(fresh.app.orchestrator.createSession(), "what is the capital of France");
  const t = testApp({ gemini: [{ reply: "Paris." }], groq: [{ reply: "Paris." }] });
  const s = t.app.orchestrator.createSession();
  const old: ChatMessage[] = [
    { role: "user", text: "total the spreadsheet and list the project files" },
    { role: "assistant", text: "", toolCalls: [call("c1", "data_table", { file: "sales.csv" }), call("c2", "workspace_files", {})] },
    { role: "tool", text: "3 rows", toolCallId: "c1" },
    { role: "tool", text: "index.html", toolCallId: "c2" },
    { role: "assistant", text: "Three rows; one file." },
  ];
  s.messages.push(...old);
  for (let i = 0; i < 30; i++) s.messages.push({ role: "user", text: `what is ${i} plus ${i}` }, { role: "assistant", text: `${i + i}` });
  await t.app.orchestrator.handle(s, "what is the capital of France");
  const a = (fresh.gemini.calls[0] ?? fresh.groq.calls[0])!;
  const b = (t.gemini.calls[0] ?? t.groq.calls[0])!;
  // Before: 45 tools and 45,008 characters of prompt and tool list in every call, against 24 and 20,845 in a new conversation.
  assert.deepEqual(b.tools?.map((x) => x.name), a.tools?.map((x) => x.name));
  assert.equal(JSON.stringify(b.tools).length, JSON.stringify(a.tools).length);
});

test("E-74: a tool group used in the last few requests is still there for the next one", async () => {
  const t = testApp({ gemini: [{ reply: "Done." }], groq: [{ reply: "Done." }] });
  const s = t.app.orchestrator.createSession();
  s.messages.push(
    { role: "user", text: "total the spreadsheet" },
    { role: "assistant", text: "", toolCalls: [call("c1", "data_table", { file: "sales.csv" })] },
    { role: "tool", text: "3 rows", toolCallId: "c1" },
    { role: "assistant", text: "Three rows." },
    { role: "user", text: "thanks, and what is 2 plus 2" }, { role: "assistant", text: "4" },
  );
  await t.app.orchestrator.handle(s, "now do the same for the other one");
  const names = (t.gemini.calls[0] ?? t.groq.calls[0])!.tools!.map((x) => x.name);
  assert.ok(names.includes("data_table"));
});
