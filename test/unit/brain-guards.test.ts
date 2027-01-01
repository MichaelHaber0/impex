// Loop guards in the agent and the orchestrator: bad tool arguments, progress checks, final reports at a limit,
// cut-off replies, claimed actions, small talk, continuations and the fast lane.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask, CLAIM_NUDGE, type TaskOptions } from "../../src/brain/agent.ts";
import { createOrchestrator, isChitChat, isContinuation } from "../../src/orchestrator.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { createRouter, type Router } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { recordFirst, taskEvidence } from "../../src/brain/evidence.ts";
import { calculate } from "../../src/tools/builtin/calculate.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { ChatMessage } from "../../src/models/types.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const groqModel = findModel("groq", "openai/gpt-oss-120b")!;

let ran: string[] = [];
const lookup: Tool<{ q: string }> = {
  name: "lookup", description: "Look something up", risk: "read_only",
  input: z.object({ q: z.string() }).strict(),
  run: async ({ q }) => (ran.push(q), q === "long" ? "L".repeat(2000) : `result for ${q}`),
};
const note: Tool<{ text: string }> = {
  name: "note", description: "Write a note", risk: "reversible",
  input: z.object({ text: z.string() }).strict(),
  run: async ({ text }) => `noted ${text}`,
};

function setup(script: FakeStep[], over: Partial<TaskOptions> = {}) {
  ran = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-guards-"));
  const logFile = path.join(dir, "log.jsonl");
  const logger = createLogger({ file: logFile, level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const anthropic = new FakeProvider("anthropic", script);
  const groq = new FakeProvider("groq", []);
  const router = createRouter({ candidates: [opus, groqModel], registry: createRegistry([anthropic, groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 50 });
  const opts: TaskOptions = {
    router, tools: createToolRegistry([lookup, note]), logger, grants: new Set(["note"]),
    system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 100, maxTimeMs: 60_000, maxCostUsd: 100 },
    ...over,
  };
  return { opts, anthropic, logFile, logger, router, dir };
}

const call = (id: string, name: string, input: unknown) => ({ id, name, input });
const toolTurn = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [call(id, name, input)] });
const texts = (ms: ChatMessage[] | undefined) => (ms ?? []).map((m) => m.text);

test("arguments that are not valid JSON are stored as {} and answered with the parse error, not run", async () => {
  const { opts, anthropic } = setup([toolTurn("t1", "lookup", '{"q": "x",'), { reply: "sorry" }]);
  const r = await runTask(opts, [], "find x");
  assert.deepEqual(ran, []);
  assert.deepEqual(r.messages[1]?.toolCalls, [call("t1", "lookup", {})]);
  const result = anthropic.calls[1]!.messages.at(-1)!;
  assert.equal(result.isError, true);
  assert.match(result.text, /^Your arguments were not valid JSON \(.+\)\. Resend one valid JSON object/);
  assert.equal(r.record.steps[0]?.ok, false);
});

test("arguments sent as a JSON string of an object are repaired and run", async () => {
  const { opts } = setup([toolTurn("t1", "lookup", '{"q":"x"}'), { reply: "found" }]);
  const r = await runTask(opts, [], "find x");
  assert.deepEqual(ran, ["x"]);
  assert.deepEqual(r.messages[1]?.toolCalls, [call("t1", "lookup", { q: "x" })]);
});

test("a repeated identical successful call is noted; a plan is asked for after 4 tool steps without one", async () => {
  const { opts, anthropic } = setup([
    toolTurn("a", "lookup", { q: "same" }), toolTurn("b", "lookup", { q: "same" }),
    toolTurn("c", "lookup", { q: "2" }), toolTurn("d", "lookup", { q: "3" }), { reply: "done" },
  ]);
  await runTask(opts, [], "x");
  assert.match(anthropic.calls[2]!.messages.at(-1)!.text, /You already ran this exact call at step 1\./);
  const last = anthropic.calls[4]!.messages.at(-1)!;
  assert.equal(last.internal, true);
  assert.match(last.text, /without a plan\. Call update_plan first/);
  assert.equal(texts(anthropic.calls[4]!.messages).filter((t) => /Call update_plan first/.test(t)).length, 1);
});

test("the same sum a third time: its result is the answer when he asked for nothing else (GitHub 221)", async () => {
  const sum = (id: string) => toolTurn(id, "calculate", { expression: "17*23" }), tools = createToolRegistry([calculate, lookup, note]);
  const { opts, anthropic } = setup([sum("a"), sum("b"), sum("c"), { reply: "not asked any more" }], { tools });
  const r = await runTask(opts, [], "What is 17*23? Reply with just the number.");
  assert.deepEqual([r.text, r.record.status, anthropic.calls.length], ["391", "done", 3]);
  assert.match(anthropic.calls[2]!.messages.at(-1)!.text, /= 391\n\[You have this result already, from step 1\. Do not work it out again/);
});

test("the same sum again and again with something left to do: the model keeps its tools and does it (GitHub 221)", async () => {
  const sum = (id: string) => toolTurn(id, "calculate", { expression: "17*23" }), tools = createToolRegistry([calculate, lookup, note]);
  const goesOn = async (said: string, history: ChatMessage[] = [], over: Partial<TaskOptions> = {}) => {
    const { opts, anthropic } = setup([sum("a"), sum("b"), sum("c"), sum("d"), toolTurn("e", "note", { text: "391" }), { reply: "391, noted." }], { tools, ...over });
    const r = await runTask(opts, history, said);
    assert.deepEqual([r.text, r.record.steps.at(-1)!.tool, anthropic.calls.every((c) => Boolean(c.tools?.length))], ["391, noted.", "note", true], said);
  };
  await goesOn("What is 17*23? Then note it.");
  await goesOn("What is 17*23 and what did I pay?");
  await goesOn("17*23");
  await goesOn("What's 17*23?", [{ role: "user", text: "Note what I pay a year." }, { role: "assistant", text: "How much is it?" }]);
  let round = 0; // he writes while it goes round in circles
  await goesOn("What is 17*23?", [], { inbox: () => (++round === 2 ? ["and note it please"] : []) });
});

test("a small model's answer goes out without the warning only when it is the result of the one sum he asked for (GitHub 221)", () => {
  const step = (tool: string, output: string) => ({ tool, input: {}, ok: true, output, latencyMs: 1, risk: "read_only" as const });
  const warned = (said: string, sum: string, answer: string) => /check names and numbers/.test(recordFirst(answer, taskEvidence([step("calculate", sum)], answer), [step("calculate", sum)], "tiny-4", said).text);
  for (const [said, sum, ...answers] of [
    ["What is 1700*23? Reply with just the number.", "1700*23 = 39100", "39100", "39,100", "**39,100**.", "The answer is 39,100.", "1700*23 = 39100", "1700 × 23 is **39,100**."],
    ["whats 15% of 80", "15% of 80 = 12", "12", "15% of 80 = 12", "It's 12."], ["17*23", "17*23 = 391", "391", "17*23 = 391"],
  ] as const) for (const a of answers) assert.equal(warned(said, sum, a), false, a);
  for (const [said, sum, answer] of [
    // a sum the small model set up itself: another one than his, or with a number it made up
    ["What is 17*23?", "17*32 = 544", "544"], ["what's 20% off 50", "50*0.2 = 10", "10"], ["What is 15% of my rent?", "0.15*1200 = 180", "15% of 1200 is 180"],
    ["how old was lincoln when he died", "1865-1808 = 57", "57"], ["how much is 100 euros in dollars?", "100*1.08 = 108", "100 euros are 108 dollars."],
    // the right number with other words, a number that is not the result, or no number
    ["what is 1700 * 23", "1700*23 = 39100", "39,100 million"], ["What is 17*23?", "17*23 = 391", "23"], ["What is 17*23?", "17*23 = 391", "17*32 = 391"],
    ["Who pays more, Ann with 17*23 or Bob with 12*30?", "ann = 17*23 = 391\nbob = 12*30 = 360", "Bob: 391, Ann: 360"], ["Who pays more, Ann with 17*23 or Bob with 12*30?", "ann = 17*23 = 391\nbob = 12*30 = 360", "Bob pays more."],
    ["split 120 between 7 people", "120/7 = 17.1428571429", "7 each"], ["what is 100 - 15%", "100 - 15% = 99.85", "99.85"],
  ] as const) assert.equal(warned(said, sum, answer), true, `${said} ${answer}`);
});

test("progress checks every 8 read-only steps that bring nothing new; after 3 ignored checks the task stops with a final report", async () => {
  // Going in circles: the same three reads again and again (B-09: new reads are progress, repeats are not).
  const turns = Array.from({ length: 32 }, (_, i) => toolTurn(`t${i}`, "lookup", { q: `q${i % 3}` }));
  const { opts, anthropic } = setup([...turns, { reply: "Report: read 32 things, nothing changed. Next: decide." }]);
  const r = await runTask(opts, [], "dig");
  assert.equal(r.record.status, "limit");
  assert.equal(r.stopReason, "limit");
  assert.match(r.text, /^Report: read 32 things.*\n\n\(Stopped at the progress guard \(32 tool calls without a plan update\)\.\)$/s);
  const final = anthropic.calls.at(-1)!;
  assert.equal(final.tools, undefined); // the report is written without tools
  assert.equal(texts(final.messages).filter((t) => /^\[IMPEX progress check.*since your last plan update/.test(t)).length, 3);
  assert.match(final.messages.at(-1)!.text, /You have reached your limit/);
  assert.equal(r.messages.at(-1)?.text, "Report: read 32 things, nothing changed. Next: decide.");
});

test("B-09: long research that keeps reading new things is not stopped as stalled", async () => {
  const turns = Array.from({ length: 40 }, (_, i) => toolTurn(`t${i}`, "lookup", { q: `q${i}` }));
  const { opts, anthropic } = setup([...turns, { reply: "Findings from 40 sources." }]);
  const r = await runTask(opts, [], "research this");
  assert.equal(r.record.status, "done");
  assert.equal(r.text, "Findings from 40 sources.");
  assert.equal(texts(anthropic.calls.at(-1)!.messages).filter((t) => /since your last plan update/.test(t)).length, 0);
});

test("work that finds something new with every call is never stopped, but is asked to take stock now and then (E-412)", async () => {
  const turns = Array.from({ length: 200 }, (_, i) => toolTurn(`t${i}`, "lookup", { q: `q${i}` }));
  const { opts, anthropic } = setup([...turns, { reply: "Findings from 200 sources." }], { limits: { maxSteps: 1000, maxTimeMs: 0, maxCostUsd: 100, autoContinueMax: 0 } });
  const r = await runTask(opts, [], "research this");
  assert.equal(r.record.status, "done");
  const asked = anthropic.calls.at(-1)!.messages.map((m) => /You have made (\d+) tool calls since your last plan update/.exec(m.text)?.[1]).filter(Boolean);
  assert.deepEqual(asked, ["96", "192"]);
});

test("B-09: different calls that keep returning the same answer are circles, not progress", async () => {
  const same: Tool<{ q: string }> = { name: "lookup", description: "x", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => "no results" };
  const turns = Array.from({ length: 32 }, (_, i) => toolTurn(`t${i}`, "lookup", { q: `variant ${i}` }));
  const { opts } = setup([...turns, { reply: "Nothing found." }], { tools: createToolRegistry([same, note]) });
  const r = await runTask(opts, [], "find it");
  assert.equal(r.record.status, "limit");
  assert.match(r.text, /progress guard/);
});

test("a step that changes something resets the progress window: no check", async () => {
  const turns = Array.from({ length: 8 }, (_, i) => toolTurn(`t${i}`, i === 3 ? "note" : "lookup", i === 3 ? { text: "n" } : { q: `q${i}` }));
  const { opts, anthropic } = setup([...turns, { reply: "done" }]);
  await runTask(opts, [], "x");
  assert.equal(texts(anthropic.calls.at(-1)!.messages).filter((t) => /since your last plan update/.test(t)).length, 0);
});

test("at the step limit the model writes a final report; the old line is only a fallback", async () => {
  const { opts, anthropic } = setup([toolTurn("a", "lookup", { q: "1" }), toolTurn("b", "lookup", { q: "2" }), { reply: "Found 1 and 2; 3 is left." }], {
    limits: { maxSteps: 2, maxTimeMs: 60_000, maxCostUsd: 100, autoContinueMax: 0 },
  });
  const r = await runTask(opts, [], "find 1, 2 and 3");
  assert.equal(r.record.status, "limit");
  assert.equal(r.text, "Found 1 and 2; 3 is left.\n\n(Stopped at the step limit (2).)");
  assert.equal(anthropic.calls.length, 3);
  assert.equal(anthropic.calls[2]!.tools, undefined);
});

test("a reply cut off at max_tokens is continued and the pieces are joined", async () => {
  const { opts, anthropic } = setup([{ reply: "Part one, ", stopReason: "max_tokens" }, { reply: "part two.", stopReason: "end" }]);
  const r = await runTask(opts, [], "write it");
  assert.equal(r.text, "Part one, part two.");
  const ask = anthropic.calls[1]!.messages.at(-1)!;
  assert.equal(ask.internal, true);
  assert.match(ask.text, /cut off at the length limit\. Continue exactly where you stopped/);
  assert.deepEqual(r.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
});

test("continuations stop after two; then one pass without tools finishes the answer (E-124)", async () => {
  const cut: FakeStep = { reply: "x", stopReason: "max_tokens" };
  const { opts, anthropic } = setup([cut, cut, cut, { reply: "Done: x." }]);
  const r = await runTask(opts, [], "write it");
  assert.equal(r.text, "Done: x.");
  assert.equal(anthropic.calls.length, 4);
  assert.equal(anthropic.calls[3]!.tools, undefined);
});

test("an answer claiming a change no tool made gets one verifier nudge", async () => {
  const { opts, anthropic } = setup([{ reply: "Got it. I've saved your preference." }, { reply: "Correction: nothing is saved yet." }]);
  const r = await runTask(opts, [], "auto-continue from now on");
  assert.equal(r.text, "Nothing is saved yet."); // E-2902: he never read the first answer, so nothing is "corrected" for him
  assert.equal(anthropic.calls[1]!.messages.at(-1)!.text, CLAIM_NUDGE);
  assert.equal(r.record.nudged, true);
});

test("after a check, an answer he read earlier in the talk may still be set right (E-2908)", async () => {
  const wrong = "My earlier answer was wrong. Nothing is saved yet, so tell me again what to keep.";
  const talk: ChatMessage[] = [{ role: "user", text: "what do you keep?" }, { role: "assistant", text: "I keep all you say." }];
  for (const [history, text] of [[[], "Nothing is saved yet, so tell me again what to keep."], [talk, wrong]] as const) {
    const { opts } = setup([{ reply: "Got it. I've saved your preference." }, { reply: wrong }]);
    assert.equal((await runTask(opts, [...history], "auto-continue from now on")).text, text);
  }
});

test("no claim nudge when a tool that changes things succeeded", async () => {
  const { opts, anthropic } = setup([toolTurn("a", "note", { text: "pref" }), { reply: "I've saved your preference." }]);
  const r = await runTask(opts, [], "remember it");
  assert.equal(r.text, "I've saved your preference.");
  assert.equal(anthropic.calls.length, 2);
});

test("only greetings and thanks skip the tool list, and not right after IMPEX asked or offered something", async () => {
  const offer: ChatMessage[] = [{ role: "user", text: "prefs" }, { role: "assistant", text: "Want me to save that as a preference?" }];
  for (const [text, history, tools] of [["hi", [], false], ["ok", [], true], ["great", [], true], ["thanks", offer, true]] as const) {
    const { opts, anthropic } = setup([{ reply: "Sure." }]);
    await runTask(opts, [...history], text);
    assert.equal(anthropic.calls[0]!.tools !== undefined, tools, text);
  }
});

test("a failed tool_call is logged with its (redacted) error text", async () => {
  const { opts, logFile } = setup([toolTurn("a", "lookup", { wrong: 1 }), { reply: "done" }]);
  await runTask(opts, [], "x");
  const line = fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === "tool_call");
  assert.equal(line.ok, false);
  assert.match(line.error, /^Invalid input for lookup/);
  assert.ok(line.error.length <= 200);
});

// --- orchestrator ---

test("isContinuation recognizes go-aheads without attaching unrelated short requests to an unfinished task", () => {
  for (const t of ["continue", "Yes", "ok", "go on", "keep going", "continiue"]) assert.equal(isContinuation(t), true, t);
  for (const t of ["what's the weather in Boston", "Thanks", "", "continue with the email to Bob about the invoice please"]) assert.equal(isContinuation(t), false, t);
  assert.equal(isContinuation("so?", { status: "limit" }), true);
  assert.equal(isContinuation("Check my inbox", { status: "limit" }), false);
  assert.equal(isContinuation("Continue the build", { status: "cancelled" }), false);
  assert.equal(isContinuation("so?", { status: "done" }), false);
});

test("a restarted continuation preserves earlier results, the open plan and connector approval rules", async () => {
  const registry = createToolRegistry([{ ...lookup, untrustedOutput: true }, note]);
  const plan = toolTurn("p", "update_plan", { steps: [{ title: "Summarize", status: "pending" }] });
  const first = orch([plan, toolTurn("l", "lookup", { q: "long" }), { reply: "Still working." }, { reply: "I can continue." }, { reply: "Summary pending." }], { tools: registry });
  const session = first.o.createSession();
  await first.o.handle(session, "research the topic");
  await first.o.handle(session, "continue");

  const restarted = orch([toolTurn("n", "note", { text: "from the connector" }), { reply: "Waiting for approval." }, { reply: "I still need approval." }], { tools: registry, autonomy: "auto" });
  const loaded = JSON.parse(JSON.stringify(session)) as typeof session;
  const result = await restarted.o.handle(loaded, "continue", { approve: async () => false });
  assert.match(restarted.anthropic.calls[0]!.system, /Continuing: research the topic\. Open plan steps: step 1 \(pending\)/);
  assert.ok(restarted.anthropic.calls[0]!.messages.some((m) => m.role === "tool" && m.text === "L".repeat(2000)));
  assert.equal(result.steps[0]?.denied, true);
});

test("approval does not transfer to a replacement connector tool", async () => {
  const name = "notes__create";
  let calls = 0;
  const first: Tool<{ text: string }> = { ...note, name, risk: "consequential", run: async () => (++calls, "created") };
  const registry = createToolRegistry([first]);
  const { opts } = setup([toolTurn("n", name, { text: "create a note" }), { reply: "The connector changed." }], {
    tools: registry,
    approve: async () => {
      registry.remove([name]);
      registry.add([{ ...first }]);
      return true;
    },
  });
  const result = await runTask(opts, [], "Create a note");
  assert.equal(calls, 0);
  assert.equal(result.record.steps[0]?.ok, false);
  assert.match(result.record.steps[0]?.output ?? "", /changed while approval was pending/);
});

test("E-1997: he is asked by what the page calls the button, and his yes is for that button only", async () => {
  for (const [later, runs] of [["Pay $20", 1], ["Delete account", 0]] as const) {
    let shows = "Pay $20", calls = 0;
    const asked: unknown[] = [];
    const press: Tool<{ ref: string }> = {
      name: "press_it", description: "Press a control", risk: "consequential", input: z.object({ ref: z.string() }).strict(),
      interaction: { descriptive: [], labelsOf: (_i, all) => [shows, ...(all ? ["Send"] : [])] }, run: async () => (++calls, "pressed"),
    };
    const { opts } = setup([toolTurn("p", "press_it", { ref: "e5" }), { reply: "Done." }], {
      tools: createToolRegistry([press]),
      approve: async (question) => { asked.push(question.controls); shows = later; return true; }, // the page goes on while he thinks
    });
    const result = await runTask(opts, [], "Press it");
    assert.deepEqual(asked, [["Pay $20", "Send"]]);
    assert.equal(calls, runs, later);
    if (!runs) assert.match(result.record.steps[0]?.output ?? "", /page changed or was closed while approval was pending/);
  }
});

test("isChitChat: short single-line messages with no tool hint", () => {
  assert.equal(isChitChat("Hello", []), true);
  assert.equal(isChitChat("IMPEX", []), true);
  assert.equal(isChitChat("play some music", ["pc"]), false);
  assert.equal(isChitChat("line one\nline two", []), false);
  assert.equal(isChitChat("debug the scheduler", []), false);
});

function orch(script: FakeStep[], over: Record<string, unknown> = {}) {
  const { router, opts, anthropic } = setup(script);
  const seen: Array<{ fast?: boolean; strongFirst?: boolean }> = [];
  const spy = Object.create(router) as Router;
  spy.complete = (req) => (seen.push(req), router.complete(req));
  const queries: string[] = [];
  const o = createOrchestrator({
    router: spy, tools: opts.tools, logger: opts.logger, maxTokens: 1000, tasksFile: opts.tasksFile,
    limits: { maxSteps: 2, maxTimeMs: 60_000, maxCostUsd: 100, autoContinueMax: 0 },
    preload: (t) => (/lookup/.test(t) ? ["x"] : []),
    memoryBlock: (q) => (queries.push(q), ""),
    ...over,
  });
  return { o, anthropic, seen, queries };
}

test("'continue' carries on the previous task: its objective for recall, its results whole, its open plan", async () => {
  const plan = { reply: "", stopReason: "tool_use" as const, toolCalls: [call("l", "lookup", { q: "long" }), call("p", "update_plan", { steps: [{ title: "Read", status: "done", note: "ok" }, { title: "Summarize", status: "pending" }] })] };
  const { o, anthropic, queries } = orch([
    plan, toolTurn("l2", "lookup", { q: "more" }), { reply: "Read it; summary is left." },
    { reply: "Summary done." }, { reply: "OK" },
  ]);
  const s = o.createSession();
  const r1 = await o.handle(s, "research the topic");
  assert.equal(r1.status, "limit");
  await o.handle(s, "continue");
  assert.match(queries[1]!, /^research the topic\nRead it; summary is left\./);
  const first = anthropic.calls[3]!.messages;
  assert.match(anthropic.calls[3]!.system, /\n\nContinuing: research the topic\. Open plan steps: step 2 \(pending\)\./);
  assert.doesNotMatch(anthropic.calls[0]!.system, /Continuing:/);
  assert.equal(first.at(-1)!.text, "continue");
  assert.ok(first.some((m) => m.role === "tool" && m.text === "L".repeat(2000))); // not cleared
  // The carried plan is still open, so the verifier sends the model back once.
  assert.match(anthropic.calls[4]!.messages.at(-1)!.text, /^\[IMPEX verifier/);
});

test("a short chat message goes to the fast lane; one with a tool hint does not", async () => {
  const { o, seen } = orch([{ reply: "Hi." }, { reply: "Done." }]);
  const s = o.createSession();
  await o.handle(s, "Hello");
  await o.handle(s, "lookup the price of x");
  assert.equal(seen[0]!.fast, true);
  assert.equal(seen[1]!.fast, undefined);
});

test("E-1521: a short question, a no and a half-said request are no small talk: the stronger models read them first", async () => {
  const { o, seen } = orch([{ reply: "Harari." }, { reply: "Then who?" }, { reply: "Which song?" }, { reply: "Any time." }, { reply: "Done." }]);
  const s = o.createSession();
  for (const t of ["who wrote sapiens", "no", "what song is this", "thanks!"]) await o.handle(s, t);
  assert.deepEqual(seen.map((r) => [r.fast, r.strongFirst]), [[undefined, true], [undefined, true], [undefined, true], [true, undefined]]);
  await o.handle(s, "who wrote sapiens", { spoken: true });
  assert.deepEqual([seen[4]!.fast, seen[4]!.strongFirst], [true, undefined], "on a call speed comes first");
});

// --- review fixes ---

test("a cut-off reply whose continuation comes back empty leaves no dangling 'continue' note in history", async () => {
  const { opts } = setup([{ reply: "Part one", stopReason: "max_tokens" }, { reply: "", stopReason: "end" }]);
  const r = await runTask(opts, [], "write it");
  assert.equal(r.text, "Part one");
  assert.deepEqual(r.messages.map((m) => m.role), ["user", "assistant"]);
});

test("re-reading after a change, or repeating an action, is not noted as a repeat", async () => {
  const { opts, anthropic } = setup([
    toolTurn("a", "lookup", { q: "f" }), toolTurn("b", "note", { text: "n" }), toolTurn("c", "note", { text: "n" }),
    toolTurn("d", "lookup", { q: "f" }), { reply: "done" },
  ]);
  await runTask(opts, [], "x");
  for (const c of anthropic.calls) assert.doesNotMatch(c.messages.at(-1)!.text, /You already ran this exact call/);
});

test("continuing a task that already made the change: its claim is not nudged into doing it again", async () => {
  const history: ChatMessage[] = [
    { role: "user", text: "save my pref" },
    { role: "assistant", text: "", toolCalls: [call("n1", "note", { text: "pref" })] },
    { role: "tool", text: "noted pref", toolCallId: "n1" },
    { role: "assistant", text: "Stopped: reached the step limit." },
  ];
  const a = setup([{ reply: "I've saved your preference." }], { continues: true });
  const r = await runTask(a.opts, history, "continue");
  assert.equal(r.text, "I've saved your preference.");
  assert.equal(a.anthropic.calls.length, 1);
  const b = setup([{ reply: "I've saved your preference." }, { reply: "Already saved earlier." }]);
  await runTask(b.opts, history, "save another one");
  assert.equal(b.anthropic.calls[1]!.messages.at(-1)!.text, CLAIM_NUDGE); // a new request still gets checked
});

test("no fast lane for a short message in a coding conversation", async () => {
  const code: Tool<{ path: string }> = { name: "read_code", description: "Read code", risk: "read_only", group: "code", input: z.object({ path: z.string() }).strict(), run: async () => "src" };
  const tools = createToolRegistry([lookup, note, code]);
  const { o, seen } = orch([{ reply: "Trying again." }], { tools });
  const s = o.createSession();
  s.messages.push(
    { role: "user", text: "read app.ts" },
    { role: "assistant", text: "", toolCalls: [call("c1", "read_code", { path: "app.ts" })] },
    { role: "tool", text: "src", toolCallId: "c1" },
    { role: "assistant", text: "Read it." },
  );
  await o.handle(s, "try again");
  assert.equal(seen[0]!.fast, undefined);
});
