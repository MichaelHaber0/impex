// "Do a stress test on all your models", in the owner's IMPEX (ADR-0398, E-1840). All mocked: the models are scripted and
// answer the test's own questions by reading them.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import type { AppOverrides } from "../../src/app.ts";
import { createApp } from "../../src/app.ts";
import { testConfig } from "./helpers.ts";

const answer = (req: AdapterRequest, text: string, more: Partial<AdapterResult> = {}): AdapterResult => ({
  text, model: req.model.id, stopReason: "end", tokens: { input: 50, output: 10, cacheRead: 0, cacheWrite: 0 }, native: [{ type: "text", text }], ...more,
});
/** A model that does the test's questions right. */
function solves(req: AdapterRequest): AdapterResult {
  const text = req.messages.at(-1)!.text;
  const rush = [...text.matchAll(/^Order \d+: (\d+) boxes .*RUSH$/gm)].map((m) => Number(m[1]));
  if (rush.length) return answer(req, "", { stopReason: "tool_use", toolCalls: [{ id: "c1", name: "add", input: { a: rush[0], b: rush[1] } }] });
  const sum = /What is (\d+) \+ (\d+)/.exec(text);
  if (sum) return answer(req, String(Number(sum[1]) + Number(sum[2])));
  return answer(req, `A normal answer from ${req.model.id}.`);
}
const isTest = (req: AdapterRequest) => /being checked by an automated test/.test(req.system);

class Scripted implements ProviderAdapter {
  readonly calls: AdapterRequest[] = [];
  readonly id: ProviderId;
  say: (req: AdapterRequest) => AdapterResult | Promise<AdapterResult>;
  constructor(id: ProviderId, say: (req: AdapterRequest) => AdapterResult | Promise<AdapterResult> = solves) { this.id = id; this.say = say; }
  async complete(req: AdapterRequest): Promise<AdapterResult> { this.calls.push(req); return this.say(req); }
}
function impex(over: { gemini?: Scripted["say"]; groq?: Scripted["say"]; env?: Record<string, string>; extra?: AppOverrides } = {}) {
  const gemini = new Scripted("gemini", over.gemini), groq = new Scripted("groq", over.groq);
  const config = testConfig(over.env);
  const app = createApp(config, { adapters: [gemini, groq], stderr: { write: () => true }, sleep: async () => {}, ...over.extra });
  const session = app.orchestrator.createSession();
  const tested = () => new Set([...gemini.calls, ...groq.calls].filter(isTest).map((c) => `${c.model.provider}/${c.model.id}`));
  return { app, gemini, groq, session, tested, dataDir: config.dataDir, calls: () => gemini.calls.length + groq.calls.length, ask: (text: string, h = {}) => app.orchestrator.handle(session, text, h) };
}

test("the owner's words are answered with the test of every free model, without asking a model what to do", async () => {
  const it = impex();
  try {
    const r = await it.ask("Do a stress test on all your models");
    assert.deepEqual([...it.tested()].sort(), it.app.models().map((m) => `${m.provider}/${m.model}`).sort());
    assert.ok([...it.gemini.calls, ...it.groq.calls].every(isTest), "a model was asked to answer him: it may be down, and it said \"I can't\"");
    assert.match(r.text, /^Stress test done: 4 models tested/);
    assert.match(r.text, /Groq: .*gpt-oss-120b/);
    assert.equal(r.status, "done");
    assert.equal(r.costUsd, 0);
    assert.deepEqual(r.steps.map((s) => [s.tool, s.ok]), [["stress_test_models", true]]);
    // It is part of the talk: "which one was the fastest?" can be answered from it.
    assert.deepEqual(it.session.messages.map((m) => m.role), ["user", "assistant"]);
    assert.equal(it.session.messages[1]!.text, r.text);
    assert.ok(it.app.sessions.load(it.session.id), "saved like any other conversation");
    assert.equal(it.app.recentTasks(1)[0]?.objective, "Do a stress test on all your models", "and it is in his task history");
    const next = await it.ask("which one was the fastest?");
    assert.match(next.text, /A normal answer/);
    const talk = [...it.gemini.calls, ...it.groq.calls].filter((c) => !isTest(c)).at(-1)!;
    assert.match(JSON.stringify(talk.messages), /Stress test done/);
  } finally { it.app.close(); }
});

test("it works while no model answers at all, and says so instead of failing", async () => {
  const down = () => { throw new ProviderFailure("503 down", { status: 503 }); };
  const it = impex({ gemini: down, groq: down });
  try {
    const r = await it.ask("stress test all your models");
    assert.match(r.text, /None of them answered/);
    assert.equal(r.status, "done");
  } finally { it.app.close(); }
});

test("a result of the last hour is given again at no cost, a new run is made when he asks for one", async () => {
  let t = Date.parse("2026-12-24T01:00:00Z");
  const it = impex({ extra: { now: () => t } });
  try {
    await it.ask("stress test all your models");
    const spent = it.calls();
    t += 20 * 60_000;
    const again = await it.ask("stress test all your models");
    assert.equal(it.calls(), spent, "his free allowance was spent twice for one answer");
    assert.match(again.text, /20 min(?:utes)? ago/);
    assert.match(again.text, /Stress test done/);
    await it.ask("stress test all your models again");
    assert.ok(it.calls() > spent);
    const third = it.calls();
    t += 2 * 3_600_000;
    await it.ask("stress test all your models");
    assert.ok(it.calls() > third, "an old result says nothing about now");
  } finally { it.app.close(); }
});

test("the last result is kept over a restart, and a damaged file starts empty", async () => {
  const it = impex();
  let file: string;
  try {
    await it.ask("stress test all your models");
    file = path.join(it.dataDir, "model-stress.json");
    assert.ok(fs.existsSync(file));
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /gsk_|SECRET/);
  } finally { it.app.close(); }
  const config = testConfig({ IMPEX_DATA_DIR: it.dataDir });
  const groq = new Scripted("groq");
  const app = createApp(config, { adapters: [groq], stderr: { write: () => true }, sleep: async () => {} });
  try {
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), "stress test all your models");
    assert.equal(groq.calls.length, 0);
    assert.match(r.text, /Stress test done/);
  } finally { app.close(); }
  fs.writeFileSync(file, "{ not json");
  fs.rmSync(`${file}.bak`, { force: true });
  const app2 = createApp(config, { adapters: [new Scripted("groq")], stderr: { write: () => true }, sleep: async () => {} });
  try {
    assert.match((await app2.orchestrator.handle(app2.orchestrator.createSession(), "stress test all your models")).text, /Stress test done/);
  } finally { app2.close(); }
});

test("a model the test found down is left out of his next tasks for a while, the others go on", async () => {
  const it = impex({ gemini: (req) => (isTest(req) ? (() => { throw new ProviderFailure("not found", { status: 404 }); })() : answer(req, "gemini")) });
  try {
    const r = await it.ask("stress test all your models");
    assert.match(r.text, /Down:\nGemini/);
    assert.match(r.text, /leave .* out/i, "he is told what IMPEX does with the result");
    const asked = it.gemini.calls.length;
    await it.ask("What is the capital of France?");
    assert.equal(it.gemini.calls.length, asked, "the broken model was asked again at once");
    assert.equal(it.app.models().find((m) => m.provider === "gemini")!.state, "resting");
  } finally { it.app.close(); }
});

test("a model that rested for failing comes back when the test shows it works", async () => {
  const it = impex();
  try {
    it.app.ledger.hold("gemini/gemini-flash-latest#bench", "benched after timeout", 6 * 3_600_000);
    assert.equal(it.app.models().find((m) => m.provider === "gemini")!.state, "resting");
    await it.ask("stress test all your models");
    assert.ok(it.tested().has("gemini/gemini-flash-latest"), "a rest for failing is a reason to test it, not to leave it out");
    assert.equal(it.app.models().find((m) => m.provider === "gemini")!.state, "ready");
  } finally { it.app.close(); }
});

test("a model whose free allowance is used up is not asked; the report says when it is back", async () => {
  const it = impex();
  try {
    it.app.ledger.limited("groq/openai/gpt-oss-120b", { message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000. Please try again in 3h0m0s" });
    const r = await it.ask("stress test all your models");
    assert.ok(!it.tested().has("groq/openai/gpt-oss-120b"));
    assert.match(r.text, /Not tested:[\s\S]*gpt-oss-120b[\s\S]*allowance is used up[\s\S]*back /);
  } finally { it.app.close(); }
});

test("no model that costs money is ever asked", async () => {
  const claude = new Scripted("anthropic");
  const gemini = new Scripted("gemini"), groq = new Scripted("groq");
  const app = createApp(testConfig({ ANTHROPIC_API_KEY: "sk-ant-not-a-real-key", IMPEX_DAILY_BUDGET_USD: "5" }), { adapters: [claude, gemini, groq], stderr: { write: () => true }, sleep: async () => {} });
  try {
    await app.orchestrator.handle(app.orchestrator.createSession(), "stress test all your models");
    assert.equal(claude.calls.length, 0);
    assert.ok(groq.calls.length > 0);
    const direct = await app.stressTest({ again: true });
    assert.equal(claude.calls.length, 0);
    assert.ok(direct.report.results.every((r) => r.provider !== "anthropic" || r.state === "untested"));
  } finally { app.close(); }
});

test("asked in other words, the model has the tool for it from the first step", async () => {
  const it = impex({
    gemini: (req) => (isTest(req) ? solves(req) : req.messages.some((m) => m.role === "tool") ? answer(req, "All good: gpt-oss-20b is the fastest.") : answer(req, "", { stopReason: "tool_use", toolCalls: [{ id: "t1", name: "stress_test_models", input: {} }] })),
    env: { IMPEX_MODEL_ORDER: "gemini,groq" },
  });
  try {
    const r = await it.ask("yo can u like stress test every single ai u got and tell me whats good for my homework help site");
    const first = [...it.gemini.calls].find((c) => !isTest(c))!;
    assert.ok(first.tools?.some((t) => t.name === "stress_test_models"), "the tool is not offered");
    assert.deepEqual(r.steps.map((s) => [s.tool, s.ok]), [["stress_test_models", true]]);
    assert.match(r.steps[0]!.output, /Stress test done/);
  } finally { it.app.close(); }
});

test("two chats that ask at the same time get one test, and Stop ends it", async () => {
  const it = impex();
  try {
    const [a, b] = await Promise.all([it.app.orchestrator.handle(it.app.orchestrator.createSession(), "stress test all your models"), it.app.orchestrator.handle(it.app.orchestrator.createSession(), "test all your models")]);
    assert.equal(a.text, b.text);
    assert.equal(it.calls(), new Set([...it.gemini.calls, ...it.groq.calls]).size);
    assert.ok(it.calls() <= 16, `${it.calls()} calls for four models`);
  } finally { it.app.close(); }
  const stop = new AbortController();
  const slow = impex({ groq: (req) => { stop.abort(); return solves(req); }, gemini: solves });
  try {
    await assert.rejects(slow.ask("stress test all your models", { signal: stop.signal }), /cancel|stopp/i);
    const n = slow.calls();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(slow.calls(), n);
    assert.ok(!fs.existsSync(path.join(slow.dataDir, "model-stress.json")), "half a test is not a result to give again");
  } finally { slow.app.close(); }
});

test("a scheduled task or a goal never runs it by these words alone", async () => {
  const it = impex();
  try {
    const r = await it.ask("stress test all your models", { unattended: "a scheduled task" });
    assert.match(r.text, /A normal answer/);
  } finally { it.app.close(); }
});
