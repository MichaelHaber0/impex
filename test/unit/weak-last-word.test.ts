// ADR-0285 (E-99, E-325): a small model never has the last word over IMPEX's own record of a task.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { effortFor, runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { recordAccount, withoutPassClaims } from "../../src/brain/evidence.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { StepRecord } from "../../src/brain/agent.ts";

const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const WEAK: CatalogEntry = { provider: "groq", id: "liquid/lfm-3-1.7b", maxOutputTokens: 4096, priceUsdPerMTok: free, pricesCheckedOn: "2026-12-16" };
const STRONG: CatalogEntry = { provider: "groq", id: "openai/gpt-oss-120b", maxOutputTokens: 4096, priceUsdPerMTok: free, pricesCheckedOn: "2026-12-16" };

const lookup: Tool<{ q: string }> = {
  name: "lookup", description: "Look something up", risk: "read_only",
  input: z.object({ q: z.string() }).strict(),
  run: async ({ q }) => `balance for ${q}: 41.20`,
};
const draft: Tool<{ to: string; body: string }> = {
  name: "email_draft", description: "Save an email draft", risk: "reversible",
  input: z.object({ to: z.string(), body: z.string() }).strict(),
  run: async ({ to }) => `Draft saved for ${to}.`,
};
const edit: Tool<{ path: string; old: string; new: string }> = {
  name: "edit_code", description: "Edit a file", risk: "reversible",
  input: z.object({ path: z.string(), old: z.string(), new: z.string() }).strict(),
  run: async ({ path: p }) => `Edited ${p}.`,
};
const checks: Tool<{ kind?: "test" | undefined }> = {
  name: "run_checks", description: "Run the tests", risk: "read_only",
  input: z.object({ kind: z.enum(["test"]).optional() }).strict(),
  run: async () => ({ text: "FAILED (exit code 1): npm test\n1 of 5 tests failed", failed: true }),
};

function setup(models: CatalogEntry[], script: FakeStep[], tools: Tool<any>[], over: Partial<TaskOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-weak-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const groq = new FakeProvider("groq", script);
  const router = createRouter({ candidates: models, registry: createRegistry([groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const opts: TaskOptions = {
    router, tools: createToolRegistry(tools), logger, approve: async () => true,
    system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 8, maxTimeMs: 10_000, maxCostUsd: 1 },
    ...over,
  };
  return { opts, groq };
}
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("E-99: a job that sends, schedules or notifies asks the stronger free models first", () => {
  for (const ask of ["Send Dana the invoice", "email Bob that I'm late", "Reply to the landlord about the leak", "Remind me at 5 to call mum", "text Sam the address", "schedule the team call for Friday", "notify me when it ships"]) {
    assert.equal(effortFor(ask, {}), "high", ask);
  }
  assert.equal(effortFor("what's the weather tomorrow", {}), "medium", "an ordinary question keeps its effort");
  assert.equal(effortFor("hello", {}), "low");
});

test("E-99: after a tool step, the rest of the task goes to a stronger free model before a small one", async () => {
  const { opts, groq } = setup([WEAK, STRONG], [call("t1", "lookup", { q: "checking" }), { reply: "Your checking balance is 41.20." }], [lookup]);
  const r = await runTask(opts, [], "what's on my checking account");
  assert.equal(groq.calls[0]!.model.id, WEAK.id, "the first call of an ordinary request keeps the router's order");
  assert.equal(groq.calls[1]!.model.id, STRONG.id, "the answer after a tool result comes from the stronger model");
  assert.equal(r.text, "Your checking balance is 41.20.");
  assert.equal(r.record.status, "done");
});

test("E-950: after a tool step the stronger model is asked first, but not to think harder than the request needs", async () => {
  const { opts, groq } = setup([WEAK, STRONG], [call("t1", "lookup", { q: "checking" }), { reply: "Your checking balance is 41.20." }], [lookup]);
  await runTask(opts, [], "what's on my checking account");
  assert.deepEqual(groq.calls.map((c) => [c.model.id, c.effort]), [[WEAK.id, "medium"], [STRONG.id, "medium"]]);
  // Work that needs thought keeps its effort through its tool steps.
  const hard = setup([STRONG], [call("t1", "lookup", { q: "savings" }), { reply: "Savings pay more." }], [lookup]);
  await runTask(hard.opts, [], "compare my checking and savings accounts");
  assert.deepEqual(hard.groq.calls.map((c) => c.effort), ["high", "high"]);
});

test("E-99: when only a small model answered a task that acted, the reply leads with the record and labels the model's words", async () => {
  // Live 2026-12-05: the draft went to landlord@flats.test, the 1.7B model's answer said landmark@flats.test.
  const { opts } = setup([WEAK], [call("d1", "email_draft", { to: "landlord@flats.test", body: "The leak is back." }), { reply: "I drafted a reply to landmark@flats.test." }], [draft]);
  const r = await runTask(opts, [], "draft a reply to the landlord (landlord@flats.test) about the leak");
  assert.match(r.text, /^What IMPEX's record of this task shows:\n- email_draft \(to landlord@flats\.test\): done\n/);
  assert.match(r.text, /small model \(liquid\/lfm-3-1\.7b\)/);
  assert.ok(r.text.indexOf("landlord@flats.test") < r.text.indexOf("landmark@flats.test"), "the record comes before the model's account");
  assert.equal(r.record.status, "done", "the work itself is not undone by who wrote the reply");
  assert.ok(r.notices.some((n) => /small model/.test(n)));
});

test("E-99: a small model's answer to a lookup keeps its content with one plain line under it", async () => {
  const { opts } = setup([WEAK], [call("t1", "lookup", { q: "checking" }), { reply: "Your checking balance is 41.20." }], [lookup]);
  const r = await runTask(opts, [], "what's on my checking account");
  assert.match(r.text, /^Your checking balance is 41\.20\.\n\n\(Answered by a small model/);
});

test("E-99: a stronger model's answer and a small model's chat without tools are left alone", async () => {
  const strong = setup([STRONG], [call("d1", "email_draft", { to: "landlord@flats.test", body: "x" }), { reply: "Drafted it to landlord@flats.test." }], [draft]);
  assert.equal((await runTask(strong.opts, [], "draft a reply to the landlord at landlord@flats.test")).text, "Drafted it to landlord@flats.test.");
  const chat = setup([WEAK], [{ reply: "Hi! How can I help?" }], [lookup]);
  assert.equal((await runTask(chat.opts, [], "hello")).text, "Hi! How can I help?");
});

test("E-325: a 'verified' sentence the record contradicts is removed and the record leads the reply", async () => {
  const claim = "Fixed sum.mjs. Verified: npm test passed, 5 tests.";
  const { opts } = setup([STRONG], [
    call("p1", "update_plan", { goal: "sum(2, 3) is 5", steps: [{ title: "Fix sum.mjs", status: "in_progress" }, { title: "Run the tests", status: "pending" }] }),
    call("e1", "edit_code", { path: "sum.mjs", old: "a - b", new: "a + b" }),
    call("c1", "run_checks", { kind: "test" }),
    ...Array.from({ length: 6 }, () => ({ reply: claim })),
  ], [edit, checks]);
  const r = await runTask(opts, [], "fix the sum function and run the tests");
  assert.doesNotMatch(r.text, /Verified: npm test passed/);
  assert.match(r.text, /^IMPEX's record of this task: run_checks failed and never passed\. The sentence in the answer that said otherwise was taken out\.\n\nFixed sum\.mjs\./);
  assert.equal((r.text.match(/run_checks failed/g) ?? []).length, 1, "the contradiction is said once, not again in the note");
  assert.match(r.text, /Not verified: the last test or typecheck run after the last code change failed\./);
  assert.equal(r.record.status, "incomplete");
});

test("withoutPassClaims drops only the sentences and lines that say checks passed", () => {
  assert.equal(withoutPassClaims("Fixed it. All tests pass. Ready to merge."), "Fixed it. Ready to merge.");
  assert.equal(withoutPassClaims("Summary:\n- Verified: npm test passed, 5 tests\n- Added a guard"), "Summary:\n- Added a guard");
  assert.equal(withoutPassClaims("The tests did not pass. I will look again."), "The tests did not pass. I will look again.");
  assert.equal(withoutPassClaims("Checks passed (19)."), "");
  assert.equal(withoutPassClaims("Para one.\n\nTests pass.\n\nPara two."), "Para one.\n\nPara two.");
});

const step = (o: Partial<StepRecord>): StepRecord => ({ tool: "x", input: {}, ok: true, output: "", latencyMs: 1, risk: "reversible", ...o });

test("recordAccount lists each action once with its target and newest outcome; reads are left out", () => {
  const lines = recordAccount([
    step({ tool: "lookup", risk: "read_only", input: { q: "a" } }),
    step({ tool: "email_send", risk: "consequential", input: { to: "a@b.test" }, ok: false, output: "Tool email_send failed: mailbox full" }),
    step({ tool: "email_send", risk: "consequential", input: { to: "a@b.test" }, ok: true }),
    step({ tool: "write_file", input: { path: "C:/x/notes.txt", content: "secret words" }, ok: true }),
    step({ tool: "notify_michael", risk: "consequential", input: { text: "hi" }, ok: false, denied: true, output: "Denied: not now" }),
  ]);
  assert.deepEqual(lines, [
    "- email_send (to a@b.test): done",
    "- write_file (path C:/x/notes.txt): done",
    "- notify_michael: not run (not now)",
  ]);
});
