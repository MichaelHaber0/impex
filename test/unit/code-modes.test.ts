// Ultra code and Deep code (2026-11-26): trigger words, Deep code's finish gate and routing, the ultracode team.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { codeModes, deepCodeGate, deepLimits, DEEP_CODE_PROMPT, ULTRA_CODE_PROMPT, uiGate } from "../../src/brain/code-modes.ts";
import { typecheckNarrowed } from "../../src/self/tools.ts";
import { countVerdicts, pool, readOnlyView, ultracodeTool, ULTRACODE_TOOL_NAME } from "../../src/brain/ultracode.ts";
import { runTask, type StepRecord, type TaskOptions } from "../../src/brain/agent.ts";
import { createOrchestrator } from "../../src/orchestrator.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { createRouter, STRONGEST_CODERS, CODE_FAMILIES } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { CatalogEntry } from "../../src/models/types.ts";

const strong = findModel("groq", "openai/gpt-oss-120b")!;
const coderOnly: CatalogEntry = { ...findModel("groq", "qwen/qwen3.8-27b")!, id: "qwen/qwen3.8-235b-a22b" }; // a coding family, not the strongest
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const call = (id: string, name: string, input: unknown) => ({ id, name, input });
const step = (tool: string, output: string, input: unknown = {}, ok = true): StepRecord => ({ tool, input, ok, output, latencyMs: 1 });

function rig(script: FakeStep[], candidates: CatalogEntry[] = [strong]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-modes-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const groq = new FakeProvider("groq", script);
  const router = createRouter({ candidates, registry: createRegistry([groq]), usage, logger, timeoutMs: 2000, dailyBudgetUsd: 5 });
  return { dir, logger, groq, router, tasksFile: path.join(dir, "tasks.jsonl") };
}

// ---------------------------------------------------------------- trigger words
test("the trigger words turn the modes on from any chat and are taken out of the message", () => {
  assert.deepEqual(codeModes("ultracode add a dark mode"), { text: "add a dark mode", ultracode: true, deepcode: false });
  assert.deepEqual(codeModes("Deep code: fix the login bug"), { text: "fix the login bug", ultracode: false, deepcode: true });
  assert.deepEqual(codeModes("/deepcode /ultracode rebrand the app"), { text: "rebrand the app", ultracode: true, deepcode: true });
  assert.deepEqual(codeModes("ultracode deepcode rebrand the email"), { text: "rebrand the email", ultracode: true, deepcode: true });
  assert.deepEqual(codeModes("ultra-code mode, build it"), { text: "build it", ultracode: true, deepcode: false });
  assert.deepEqual(codeModes("#deep_code refactor"), { text: "refactor", ultracode: false, deepcode: true });
  // After the chat's own bracketed note (a reaction) the words still count.
  const r = codeModes("[Michael reacted 👍 to: \"ok\"]\n\ndeepcode add tests");
  assert.equal(r.deepcode, true);
  assert.equal(r.text, "[Michael reacted 👍 to: \"ok\"]\n\nadd tests");
  // Only at the start, as whole words.
  for (const t of ["tell me about ultracode", "deepcoder is a model", "what is deep coding?", "ultracodex"]) assert.deepEqual(codeModes(t), { text: t, ultracode: false, deepcode: false }, t);
  // The trigger alone carries on with the work.
  assert.equal(codeModes("deepcode").text, "Carry on with the coding task in this conversation.");
});

// ---------------------------------------------------------------- deep code's finish gate
test("deep code may only finish after its last code change was followed by passing checks", () => {
  assert.deepEqual(deepCodeGate([]), { ok: true }); // a question: nothing changed
  assert.deepEqual(deepCodeGate([step("read_code", "1: x")]), { ok: true });
  const edited = [step("read_code", "1: x"), step("edit_code", "Edited a.ts")];
  assert.equal(deepCodeGate(edited).ok, false);
  assert.match(deepCodeGate(edited).why!, /nothing has run the tests/);
  assert.equal(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test")]).ok, false);
  assert.match(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test")]).why!, /failed/);
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "PASSED: npm test")]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("shell", "exit code 0\nok 12", { command: "npx tsc --noEmit -p ." })]), { ok: true });
  assert.equal(deepCodeGate([...edited, step("shell", "exit code 0", { command: "dir" })]).ok, false); // not a check
  assert.deepEqual(deepCodeGate([...edited, step("self_check", "PASSED: typecheck, 900 tests")]), { ok: true });
  for (const command of ["CI=1 npm test", "NODE_OPTIONS=--max-old-space-size=4096 npm test", "env FOO='a b' npx tsc --noEmit"]) {
    assert.deepEqual(deepCodeGate([...edited, step("shell", "exit code 0", { command })]), { ok: true }, command);
  }
  assert.equal(deepCodeGate([...edited, step("shell", "exit code 0", { command: "CI=1 grep -rn tsc package.json" })]).ok, false);
  // A change after the passing check needs checking again; a failed edit is not a change.
  assert.equal(deepCodeGate([...edited, step("run_checks", "PASSED: npm test"), step("write_code", "Wrote b.ts")]).ok, false);
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "PASSED: npm test"), step("edit_code", "no match", {}, false)]), { ok: true });
  // A project workspace (E-122): its writes are changes, and a sandbox run with exit 0 is a check; a failed run is a failed check.
  const built = [step("workspace_write", "Created app.js", { path: "app.js" })];
  assert.match(deepCodeGate(built).why!, /nothing has run the tests/);
  assert.deepEqual(deepCodeGate([...built, step("workspace_run", "Ran node app.js: exit 0", { kind: "node", entry: "app.js" })]), { ok: true });
  assert.match(deepCodeGate([...built, step("workspace_run", "Ran node app.js: exit 1", { kind: "node", entry: "app.js" }, false)]).why!, /failed/);
  // The caller may refuse a passing check that exercised nothing; one that counts is enough.
  const ran = [...built, step("workspace_run", "exit 0", { kind: "node", entry: "verify.js" })];
  assert.deepEqual(deepCodeGate(ran, () => "it never ran app.js"), { ok: false, why: "it never ran app.js" });
  assert.deepEqual(deepCodeGate([...ran, step("workspace_run", "exit 0", { kind: "node", entry: "app.js" })], (i) => (i === 1 ? "it never ran app.js" : undefined)), { ok: true });
});

test("E-110: a check that failed after the passing ones keeps the code unverified; a re-run of the same check settles it", () => {
  const edited = [step("edit_code", "Edited src/brain/intent.ts", { path: "src/brain/intent.ts" })];
  const passed = step("run_checks", "PASSED: node --test", { kind: "test" });
  const selfFailed = step("self_check", "FAILED at the tests (1841 tests, 1823 passed, 11 failed)", {}, false);
  // The 2026-12-05 nightly self-improvement run: two passing run_checks, then a failing self_check, recorded "done".
  const nightly = deepCodeGate([...edited, passed, passed, step("code_search", "x"), selfFailed]);
  assert.equal(nightly.ok, false);
  assert.match(nightly.why!, /failed/);
  // The same check run again and passing settles it (a flaky test).
  assert.deepEqual(deepCodeGate([...edited, selfFailed, step("self_check", "PASSED: typecheck, 1841 tests, and it starts.")]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test", { kind: "test" }, false), passed]), { ok: true });
  // A different check does not: passing tests do not cancel a failing typecheck.
  assert.equal(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 2): tsc", { kind: "typecheck" }, false), passed]).ok, false);
  assert.equal(deepCodeGate([...edited, step("shell", "exit code 1\nerror TS2322", { command: "npx tsc --noEmit" }, false), passed]).ok, false);
  assert.deepEqual(deepCodeGate([...edited, step("shell", "exit code 1", { command: "npx tsc --noEmit" }, false), step("shell", "exit code 0", { command: "npx tsc --noEmit" }), passed]), { ok: true });
  // Checks of another folder are their own checks; the same folder written two ways is one.
  assert.equal(deepCodeGate([...edited, passed, step("run_checks", "FAILED (exit code 1): npm test", { path: "../site", kind: "test" }, false)]).ok, false);
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test", { path: process.cwd(), kind: "test" }, false), step("run_checks", "PASSED: npm test", {})]), { ok: true });
  // The reason names the check that still fails, so the model knows which one to run again.
  assert.match(nightly.why!, /self_check/);
});

test("E-110 review: a narrower run never clears a failed full run; checks that never ran, lint and audit do not hold the work", () => {
  const edited = [step("edit_code", "Edited src/a.ts", { path: "src/a.ts" })];
  const passed = step("run_checks", "PASSED: node --test", { kind: "test" });
  // A filter that matches nothing passes with 0 tests: it must not stand in for the full run that failed.
  assert.equal(deepCodeGate([...edited, step("self_check", "FAILED at the tests (40 tests, 39 passed, 1 failed)", {}, false), step("self_check", "PASSED so far: typecheck and 0 tests (only the files matching \"zzz\").", { tests: "zzz" })]).ok, false);
  assert.equal(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test", { kind: "test" }, false), step("run_checks", "PASSED: npm test -- zzz", { kind: "test", filter: "zzz" })]).ok, false);
  // The full run passing afterwards settles both; a failed narrow run is settled by a full one.
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm test -- router", { kind: "test", filter: "router" }, false), passed]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("self_check", "FAILED at the tests (40 tests)", {}, false), step("self_check", "PASSED so far: typecheck and 3 tests (only the files matching \"router\").", { tests: "router" }), step("self_check", "PASSED: typecheck, 40 tests, and it starts.")]), { ok: true });
  // A check that never ran: no "lint" script, refused, declined, or a shell command that only mentions a test tool.
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "Tool run_checks failed: package.json has no \"lint\" script", { kind: "typecheck" }, false), passed]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, { ...step("self_check", "Denied: Michael declined", {}, false), approved: false }, passed]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, { ...step("shell", "Denied: needs Michael", { command: "npm test" }, false), denied: true }, passed]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("shell", "exit code 1", { command: "grep -rn tsc package.json" }, false), passed]), { ok: true });
  assert.equal(deepCodeGate([...edited, step("shell", "exit code 0", { command: "cat pytest.ini" })]).ok, false); // not a check
  assert.equal(deepCodeGate([...edited, step("shell", "exit code 1", { command: "cd web && npm test" }, false), passed]).ok, false); // a check after &&
  // Lint and audit also fail on what was there before the change.
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm audit", { kind: "audit" }, false), passed]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "FAILED (exit code 1): npm run lint", { kind: "lint" }, false), passed]), { ok: true });
});

test("OpenCode review of PR 80: a hidden exit code, a wrapped test command and runs of only some tests", () => {
  const edited = [step("edit_code", "Edited src/a.ts", { path: "src/a.ts" })];
  const shell = (command: string, output = "exit code 0", ok = true) => step("shell", output, { command }, ok);
  // These exit 0 whatever the tests did, so they are not proof; after a failing run they do not settle it either.
  for (const command of ["npm test; echo done", "npm test || true", "npm test || echo failed", "npm test 2>&1 | tail -20", "npm test && echo ok; echo done", "npm test &", "npm test; npx tsc --noEmit"]) {
    assert.match(deepCodeGate([...edited, shell(command)]).why ?? "", /nothing has run the tests/, command);
    assert.match(deepCodeGate([...edited, shell("npm test", "exit code 1", false), shell(command)]).why ?? "", /failed/, command);
  }
  // A failure still shows: "&&" after it, "|| exit 1", nothing after ";", a closing bracket, a pipe under pipefail.
  for (const command of ["npm test;", "npm test || exit 1", "npm test && echo ok", "cd web && npm test 2>&1", ...(process.platform === "win32" ? [] : ["set -o pipefail; npm test 2>&1 | tail -20", "{ npm test; }", "npm test || exit 1; echo done"])]) { // in PowerShell `{ }` is a block that nothing runs, and `exit` is not known behind "||"
    assert.deepEqual(deepCodeGate([...edited, shell(command)]), { ok: true }, command);
  }
  // What runs a command unchanged in front of it does not make it another command.
  for (const command of ["timeout 300 npm test", "timeout --foreground 5m npm test", "time npm test", "time -p npx tsc --noEmit", "exec npm test", "sudo -E npm test", "(npm test)", "(cd web && npm test)", "nice -n 10 npx tsc --noEmit", "CI=1 timeout 300 npm test", "nohup npm test"]) {
    // In PowerShell brackets make a value that ends with 0 (E-1994), so there the shell is asked for the program's own code.
    const asked = process.platform === "win32" && command.startsWith("(") ? { exits: { program: 0 } } : {};
    assert.deepEqual(deepCodeGate([...edited, { ...shell(command), ...asked }]), { ok: true }, command);
  }
  if (process.platform === "win32") assert.equal(deepCodeGate([...edited, shell("(npm test)")]).ok, false);
  for (const command of ["time grep -rn tsc package.json", "timeout 5 cat pytest.ini", "(echo npm test)"]) assert.equal(deepCodeGate([...edited, shell(command)]).ok, false, command);
  // Runs limited to some tests alone are not proof: a filter that matches nothing passes with 0 tests.
  const lone = deepCodeGate([...edited, step("self_check", "PASSED so far: typecheck and 0 tests (only the files matching \"zzz\").", { tests: "zzz" })]);
  assert.equal(lone.ok, false);
  assert.match(lone.why!, /only some of the tests ran after your last change \(self_check \(only "zzz"\)\): run the whole check once/);
  assert.match(deepCodeGate([...edited, step("run_checks", "PASSED: npm test -- router", { kind: "test", filter: "router" })]).why!, /only some of the tests ran.*run_checks test \(only "router"\)/);
  // A whole check that passed is proof beside them; a typecheck takes no filter, so it is always a whole check.
  const narrow = step("run_checks", "PASSED: npm test -- router", { kind: "test", filter: "router" });
  assert.deepEqual(deepCodeGate([...edited, narrow, step("run_checks", "PASSED: tsc --noEmit", { kind: "typecheck" })]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, step("run_checks", "PASSED: tsc --noEmit", { kind: "typecheck", filter: "router" })]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, narrow, step("run_checks", "PASSED: npm test", { kind: "test" })]), { ok: true });
});

test("review of PR 93: quotes, line breaks, set options and subshells decide whether a test's failure shows", () => {
  const edited = [step("edit_code", "Edited src/a.ts", { path: "src/a.ts" })];
  const shell = (command: string, output = "exit code 0", ok = true) => step("shell", output, { command }, ok);
  // A command continued over lines is one command; a new line between commands separates them (not proof, and not a failure).
  assert.deepEqual(deepCodeGate([...edited, shell("npm test \\\n  --coverage")]), { ok: true });
  assert.deepEqual(deepCodeGate([...edited, shell("npm test\n")]), { ok: true });
  assert.match(deepCodeGate([...edited, shell("npm test\necho done")]).why!, /nothing has run the tests/);
  // Not proof: pipefail only as a word, or turned off; "exit" inside a subshell; test words inside quotes.
  for (const command of ["set +o pipefail; npm test | tail -5", "npm test | tail -20 && echo pipefail", "npm test | tail -5 # pipefail",
    "set -o pipefail; set +o pipefail; npm test | tail -5", "(set -o pipefail); npm test | tail -5",
    "(npm test || exit 1); echo done", "npm test || (exit 1); echo done", "git commit -m \"fix router; npm test green\"",
    "echo \"run: cd web && npm test\"", "echo 'npm test'", "set -e; npm test && echo ok; echo done"]) {
    assert.equal(deepCodeGate([...edited, shell(command)]).ok, false, command);
  }
  // Proof: the failure shows in the exit code.
  for (const command of [...(process.platform === "win32" ? [] : ["set -euo pipefail; npm test 2>&1 | tail -20", "set -o pipefail\nnpm test | tee log.txt", "set -e; npm test; echo done",
    "set -e\ncd web\nnpm test\necho done", "npm test; exit $?", "{ npm test; } && echo ok"]), "npm test; exit $LASTEXITCODE", // the first six are bash's own
    "npm test -- --grep \"a;b\"", "FOO='a; b' npm test", "npm test && echo ok || exit 1"]) {
    assert.deepEqual(deepCodeGate([...edited, shell(command)]), { ok: true }, command);
  }
  // No input makes the command reading slow (it runs on every finished task; a command may be 8,000 characters).
  const started = performance.now();
  for (const command of ["timeout " + "--ab ".repeat(2000) + "npm test", "timeout " + "--a=b ".repeat(1300) + "npm test", "(".repeat(4000) + "npm test", "\"".repeat(8000)]) deepCodeGate([...edited, shell(command)]);
  assert.ok(performance.now() - started < 1_000, `took ${Math.round(performance.now() - started)} ms`);
});

test("E-2206: a command of nothing but opening brackets is read in time that grows with its length, not with its square", () => {
  const started = performance.now();
  deepCodeGate([step("edit_code", "Edited src/a.ts", { path: "src/a.ts" }), step("shell", "exit code 0", { command: "(".repeat(16_000) + "npm test" })]);
  assert.ok(performance.now() - started < 2_000, `took ${Math.round(performance.now() - started)} ms`);
});

test("deep code runs until done: no auto-continue cap, a long time limit, the same cost limit", () => {
  const l = deepLimits({ maxSteps: 20, maxTimeMs: 600_000, maxCostUsd: 0.5, autoContinueMax: 25 });
  assert.equal(l.autoContinueMax, Number.MAX_SAFE_INTEGER);
  assert.equal(l.maxTimeMs, 3 * 60 * 60_000);
  assert.equal(l.maxCostUsd, 0.5);
  assert.equal(l.maxSteps, 40);
  assert.equal(deepLimits({ maxSteps: 20, maxTimeMs: 0, maxCostUsd: 1 }).maxTimeMs, 0); // no time limit stays none
});

test("deep code: the strongest coding models first, strength before speed", async () => {
  for (const id of ["openai/gpt-oss-120b", "qwen3-coder-480b", "DeepSeek-V4-Flash-0731", "claude-opus-5-5", "kimi-k2-instruct", "devstral-2"]) assert.ok(STRONGEST_CODERS.test(id), id);
  for (const id of ["qwen/qwen3.8-235b-a22b", "openai/gpt-oss-20b", "gemini-3.8-flash"]) assert.equal(STRONGEST_CODERS.test(id), false, id);
  assert.ok(CODE_FAMILIES.test(coderOnly.id));
  const ask = (task: "code" | "deepcode") => {
    const { router, groq } = rig([{ reply: "ok" }], [coderOnly, strong]);
    return router.complete({ system: "s", messages: [{ role: "user", text: "fix it" }], maxTokens: 100, sessionId: "s", task }).then(() => groq.calls[0]!.model.id);
  };
  assert.equal(await ask("code"), coderOnly.id); // plain coding keeps the order among the coding families
  assert.equal(await ask("deepcode"), strong.id); // deep code goes to the strongest first
});

test("a deep code task is sent back until its change is tested, then reports", async () => {
  let edits = 0;
  const editCode: Tool<{ path: string }> = { name: "edit_code", description: "edit", risk: "reversible", input: z.object({ path: z.string() }).strict(), run: async () => (edits++, "Edited a.ts") };
  const runChecks: Tool<{ kind?: string }> = { name: "run_checks", description: "checks", risk: "read_only", input: z.object({ kind: z.string().optional() }).strict(), run: async () => "PASSED: npm test" };
  const { router, groq, logger, tasksFile } = rig([
    { reply: "", stopReason: "tool_use", toolCalls: [call("p", "update_plan", { steps: [{ title: "Fix and test a.ts", status: "in_progress" }] })] }, // plan before building
    { reply: "", stopReason: "tool_use", toolCalls: [call("t1", "edit_code", { path: "a.ts" }), call("p2", "update_plan", { steps: [{ title: "Fix and test a.ts", status: "done", note: "edited" }] })] },
    { reply: "Done, I fixed it." }, // claims done without testing: the gate sends it back
    { reply: "", stopReason: "tool_use", toolCalls: [call("t2", "run_checks", { kind: "test" })] },
    { reply: "DEEP CODE REPORT: a.ts changed; npm test PASSED." },
  ]);
  const opts: TaskOptions = {
    router, tools: createToolRegistry([editCode, runChecks]), logger, system: "sys", maxTokens: 500, sessionId: "s", tasksFile,
    limits: { maxSteps: 10, maxTimeMs: 10_000, maxCostUsd: 1 }, deep: true, autonomy: "full",
  };
  const r = await runTask(opts, [], "fix the bug in a.ts");
  assert.equal(r.record.status, "done");
  assert.equal(r.text, "DEEP CODE REPORT: a.ts changed; npm test PASSED.");
  assert.equal(edits, 1);
  assert.deepEqual(r.record.steps.map((s) => s.tool), ["edit_code", "run_checks"]);
  assert.match(groq.calls[3]!.messages.at(-1)!.text, /deep code check.*nothing has run the tests/s); // call 0 is the plan
  assert.ok(groq.calls.every((c) => c.effort === "high"));
});

// ---------------------------------------------------------------- the ultracode team
test("ultracode: parallel investigators, an adversarial verifier per report, a judge from what survived", async () => {
  const seen: string[] = [];
  const readCode: Tool<{ path: string }> = {
    name: "read_code", description: "read", risk: "read_only", group: "code", input: z.object({ path: z.string() }).strict(),
    riskFor: (i) => (i.path.includes(".env") ? "consequential" : "read_only"),
    run: async (i) => (seen.push(i.path), "1: export const a = 1;"),
  };
  const writeCode: Tool<{ path: string }> = { name: "write_code", description: "write", risk: "reversible", input: z.object({ path: z.string() }).strict(), run: async () => "must not be offered" };
  const { router, groq, logger, tasksFile } = rig([
    // investigators (two parts, in parallel: each gets one of these in call order)
    { reply: "", stopReason: "tool_use", toolCalls: [call("r1", "read_code", { path: "a.ts" })] },
    { reply: "F1: a is a constant (evidence: a.ts:1)\nF2: there is no test (evidence: test/)" },
    { reply: "F1: b calls a (evidence: b.ts:3)" },
    // verifiers
    { reply: "F1: CONFIRMED - a.ts:1 says so\nF2: REFUTED - test/a.test.ts exists" },
    { reply: "F1: UNSURE - b.ts not found" },
    // judge
    { reply: "VERIFIED PLAN:\n1. Change a in a.ts.\nTo check: b.ts." },
  ]);
  const tools = createToolRegistry([readCode, writeCode]);
  const ultra = ultracodeTool({ router, tools, logger, tasksFile, limits: { maxSteps: 10, maxTimeMs: 60_000, maxCostUsd: 1 }, maxTokens: 500 });
  assert.equal(ultra.name, ULTRACODE_TOOL_NAME);
  assert.equal(ultra.risk, "read_only");
  const out = String(await ultra.run({ goal: "make a configurable", parts: [{ angle: "the change", task: "find where a is defined" }, { angle: "callers", task: "find who uses a" }] }, ctx()));
  assert.match(out, /^Ultracode verified plan \(2 investigators, verifier, judge; findings: 1 confirmed, 1 refuted, 1 unsure;/);
  assert.match(out, /VERIFIED PLAN:\n1\. Change a in a\.ts\./);
  assert.match(out, /Part 1: the change[\s\S]*F2: REFUTED/);
  assert.deepEqual(seen, ["a.ts"]);
  // Sub-agents only ever see read-only tools, shown without their group; the judge gets the whole dossier.
  for (const c of groq.calls) assert.deepEqual(c.tools?.map((t) => t.name).filter((n) => n !== "update_plan") ?? [], ["read_code"]);
  assert.match(groq.calls[3]!.system, /ADVERSARIAL VERIFIER/);
  assert.match(groq.calls[5]!.system, /JUDGE/);
  assert.match(groq.calls[5]!.messages.at(-1)!.text, /F1: UNSURE - b\.ts not found/);
});

test("ultracode: a failing investigator does not sink the team, and reviews are judged as reviews", async () => {
  const { router, groq, logger, tasksFile } = rig([
    { fail: { status: 400, message: "bad request" } },
    { reply: "F1: the loop never ends when n is 0 (evidence: a.ts:9)" },
    { reply: "F1: CONFIRMED - a.ts:9 loops while n != 0 after n-- skips 0" },
    { reply: "REVIEW:\n1. Infinite loop at a.ts:9 when n is 0. Fix: use n > 0." },
  ]);
  const ultra = ultracodeTool({ router, tools: createToolRegistry([]), logger, tasksFile, limits: { maxSteps: 10, maxTimeMs: 60_000, maxCostUsd: 1 }, maxTokens: 500 });
  const out = String(await ultra.run({ goal: "count down safely", mode: "review", parts: [{ angle: "correctness", task: "check the loop" }, { angle: "edge cases", task: "check n = 0" }] }, ctx()));
  assert.match(out, /^Ultracode review \(2 investigators, 1 failed, verifier, judge; findings: 1 confirmed, 0 refuted, 0 unsure;/);
  assert.match(out, /Part 1: correctness\nfailed:/);
  assert.match(groq.calls.at(-1)!.system, /Write the REVIEW/);
});

test("ultracode's read-only view: tools that sometimes write are guarded call by call", async () => {
  const git: Tool<{ args: string }> = {
    name: "git", description: "git", risk: "consequential", group: "code", input: z.object({ args: z.string() }).strict(),
    riskFor: (i) => (i.args.startsWith("diff") || i.args.startsWith("log") ? "read_only" : "consequential"),
    run: async (i) => `ran git ${i.args}`,
  };
  const shell: Tool<{ c: string }> = { name: "shell", description: "sh", risk: "consequential", input: z.object({ c: z.string() }).strict(), run: async () => "x" };
  const [view] = readOnlyView(git as Tool);
  assert.equal(view!.risk, "read_only");
  assert.equal(view!.group, undefined);
  assert.equal(view!.riskFor, undefined);
  assert.equal(await view!.run({ args: "diff" }, ctx()), "ran git diff");
  await assert.rejects(() => view!.run({ args: "commit -am x" }, ctx()), /may only read here/);
  assert.deepEqual(readOnlyView(shell as Tool), []);
});

test("pool runs at most N jobs at a time and keeps the order; verdicts are counted", async () => {
  let running = 0, most = 0;
  const jobs = [30, 5, 20, 1, 10].map((ms, i) => async () => {
    running++; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, ms));
    running--;
    return i;
  });
  assert.deepEqual(await pool(jobs, 3), [0, 1, 2, 3, 4]);
  assert.equal(most, 3);
  assert.deepEqual(countVerdicts("F1: CONFIRMED - x\nF2: **REFUTED** - y\nF3) unsure: z\nnot a verdict CONFIRMED"), { confirmed: 1, refuted: 1, unsure: 1 });
});

// ---------------------------------------------------------------- the orchestrator
test("the orchestrator turns the modes on from the trigger words or the toggles", async () => {
  const { router, groq, logger, tasksFile } = rig([{ reply: "ok 1" }, { reply: "ok 2" }, { reply: "ok 3" }]);
  const lookup: Tool<{ q: string }> = { name: "lookup", description: "x", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => "r" };
  const o = createOrchestrator({ router, tools: createToolRegistry([lookup]), logger, maxTokens: 500, limits: { maxSteps: 5, maxTimeMs: 10_000, maxCostUsd: 1 }, tasksFile });
  const s = o.createSession();
  await o.handle(s, "ultracode deepcode rebrand the email");
  assert.ok(groq.calls[0]!.system.includes(ULTRA_CODE_PROMPT) && groq.calls[0]!.system.includes(DEEP_CODE_PROMPT));
  assert.equal(s.messages[0]!.text, "rebrand the email"); // the words are not part of the request
  assert.equal(groq.calls[0]!.effort, "high");
  await o.handle(s, "just say hi", { deepcode: true });
  assert.ok(groq.calls[1]!.system.includes(DEEP_CODE_PROMPT) && !groq.calls[1]!.system.includes(ULTRA_CODE_PROMPT));
  await o.handle(s, "hello");
  assert.ok(!groq.calls[2]!.system.includes(DEEP_CODE_PROMPT) && !groq.calls[2]!.system.includes(ULTRA_CODE_PROMPT));
});

test("plan before building: the first code change without a plan is refused once and asks for update_plan", async () => {
  let edits = 0;
  const editCode: Tool<{ path: string }> = { name: "edit_code", description: "edit", risk: "reversible", input: z.object({ path: z.string() }).strict(), run: async () => (edits++, "Edited a.ts") };
  const { router, logger, tasksFile } = rig([
    { reply: "", stopReason: "tool_use", toolCalls: [call("t1", "edit_code", { path: "a.ts" })] },
    { reply: "", stopReason: "tool_use", toolCalls: [call("t2", "edit_code", { path: "a.ts" })] }, // a model that will not plan is not stuck
    { reply: "Edited." },
  ]);
  const r = await runTask({ router, tools: createToolRegistry([editCode]), logger, system: "sys", maxTokens: 500, sessionId: "s", tasksFile, limits: { maxSteps: 10, maxTimeMs: 10_000, maxCostUsd: 1 }, autonomy: "full" }, [], "fix a.ts");
  assert.equal(edits, 1);
  assert.match(r.record.steps[0]!.output, /plan before you build\. Call update_plan first: the fundamental truths/);
  assert.equal(r.record.steps[1]!.ok, true);
});

test("an invented plan tool name (edit_plan) is read as update_plan; the same action 3 times in a row is refused the 4th", async () => {
  let runs = 0;
  const shell: Tool<{ command: string }> = { name: "shell", description: "sh", risk: "reversible", input: z.object({ command: z.string() }).strict(), run: async () => (runs++, "exit code 0\nCOMPLETED") };
  const echo = () => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [call(`e${runs}`, "shell", { command: "echo COMPLETED" })] });
  const { router, logger, tasksFile } = rig([
    { reply: "", stopReason: "tool_use", toolCalls: [call("p", "edit_plan", { steps: [{ title: "Echo", status: "in_progress" }] })] },
    echo(), echo(), echo(), echo(),
    { reply: "Done." },
  ]);
  const r = await runTask({ router, tools: createToolRegistry([shell]), logger, system: "sys", maxTokens: 500, sessionId: "s", tasksFile, limits: { maxSteps: 12, maxTimeMs: 10_000, maxCostUsd: 1 }, autonomy: "full" }, [], "echo it");
  assert.ok(r.record.plan, "edit_plan was taken as update_plan");
  assert.equal(runs, 3);
  assert.match(r.record.steps.at(-1)!.output, /^Not run: you already ran this exact call 3 times in a row/);
});

test("the app gate: a change to IMPEX's app is done only after ui_check passed after it", () => {
  const edit = step("edit_code", "edited", { path: "src/http/web/app.js", old: "a", new: "b" });
  assert.equal(uiGate([step("edit_code", "edited", { path: "src/brain/agent.ts" })]).ok, true); // not the app
  assert.equal(uiGate([edit, step("run_checks", "PASSED: 801 tests", { kind: "test" })]).ok, false); // unit tests never open the page
  assert.match(uiGate([edit]).why ?? "", /nothing has opened it/);
  const failed = uiGate([edit, step("ui_check", "FAILED:\n- the \"Connectors\" button: clicking it does nothing")]);
  assert.equal(failed.ok, false);
  assert.match(failed.why ?? "", /Connectors/);
  assert.equal(uiGate([edit, step("ui_check", "PASSED: every page button opens its page.")]).ok, true);
  assert.equal(uiGate([edit, step("self_check", "PASSED: typecheck, 802 tests, and it starts.")]).ok, true);
  assert.equal(uiGate([edit, step("self_check", "PASSED so far: typecheck and 3 tests (only the files matching \"web\").")]).ok, false);
  // An edit after the passing check needs a new one; a write through the shell counts as an edit, a read does not.
  assert.equal(uiGate([edit, step("ui_check", "PASSED"), step("edit_code", "edited", { path: "C:\\impex-core\\src\\http\\web\\app.css" })]).ok, false);
  assert.equal(uiGate([step("shell", "exit code 0", { command: "sed -i 's/a/b/' src/http/web/index.html" })]).ok, false);
  assert.equal(uiGate([step("shell", "exit code 0", { command: "grep -n show src/http/web/app.js" })]).ok, true);
});

test("self_check refuses a tsconfig.json narrowed to hide type errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tsc-"));
  const write = (cfg: unknown) => fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(cfg));
  write({ compilerOptions: {}, include: ["src", "test", "evals"] });
  assert.equal(typecheckNarrowed(dir), undefined);
  write({ include: ["src/**/*.ts"], exclude: ["src/pet/launcher.ts", "test/unit/server-tools.test.ts"] }); // what IMPEX did on 2026-11-26
  assert.match(typecheckNarrowed(dir) ?? "", /not included: src, test; excluded: src\/pet\/launcher\.ts, test\/unit\/server-tools\.test\.ts/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("E-1573: a program is the same one whether it was started from the project's top or in its folder", () => {
  const run = (input: Record<string, unknown>, ok: boolean) => ({ tool: "workspace_run", input: { workspace: "w-000000000001", ...input }, ok, output: ok ? "Ran" : "exit 1", latencyMs: 1, risk: "reversible" as const });
  const wrote = { tool: "workspace_write", input: { workspace: "w-000000000001", path: "tracker/cli.js", content: "x" }, ok: true, output: "", latencyMs: 1, risk: "reversible" as const };
  const top = { kind: "node", entry: "tracker/cli.js" };
  const failedThen = (input: Record<string, unknown>) => deepCodeGate([wrote, run(top, false), run(input, true)]).ok;
  assert.equal(failedThen(top), true);
  for (const input of [{ kind: "node", cwd: "tracker", entry: "cli.js" }, { kind: "node", cwd: "./tracker/", entry: "./cli.js" }, { kind: "node", cwd: "tracker", entry: "tracker/cli.js" }]) assert.equal(failedThen(input), true, JSON.stringify(input));
  assert.equal(failedThen({ kind: "node", cwd: "other", entry: "cli.js" }), false, "a program of that name in another folder is another one");
  // The tests of one folder do not clear a failed run of all tests.
  assert.equal(deepCodeGate([wrote, run({ kind: "test" }, false), run({ kind: "test", cwd: "tracker" }, true)]).ok, false);
  assert.equal(deepCodeGate([wrote, run({ kind: "test", cwd: "tracker" }, false), run({ kind: "test", cwd: "tracker" }, true)]).ok, true);
});
