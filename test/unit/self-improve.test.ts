import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { TaskRecord } from "../../src/brain/agent.ts";
import { parseDraft, renderTask, worthReflecting } from "../../src/brain/reflect.ts";
import { checkTool } from "../../src/governor.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createProposalStore } from "../../src/memory/proposals.ts";
import { createSkillStore, IMPROVE_SKILL, seedSkills } from "../../src/memory/skills.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { createCustomTools, runScript, type ScriptRunner } from "../../src/tools/custom.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-si-"));
const step = (tool: string, ok = true, extra: Record<string, unknown> = {}) => ({ tool, input: { q: "x" }, ok, output: "SECRET OUTPUT", latencyMs: 1, ...extra });
const record = (steps: ReturnType<typeof step>[], status: TaskRecord["status"] = "done"): TaskRecord => ({
  id: "t", sessionId: "s", objective: "find cheap flights", status, startedAt: "", endedAt: "", modelCalls: 1, tokens: { input: 1, output: 1 }, costUsd: 0, steps,
});

test("reflection is for finished tasks with real work that did not already use a skill", () => {
  const three = [step("web_search"), step("fetch_url"), step("fetch_url")];
  assert.equal(worthReflecting(record(three)), true);
  assert.equal(worthReflecting(record(three, "failed")), false);
  assert.equal(worthReflecting(record(three.slice(1))), false);
  assert.equal(worthReflecting(record([...three, step("use_skill")])), false);
  assert.equal(worthReflecting(record([step("update_plan"), step("update_plan"), step("web_search"), step("fetch_url", false)])), false);
  assert.equal(worthReflecting(record([step("a"), step("b"), step("c", true, { denied: true })])), false);
});

test("the reflector sees tool names and inputs, never tool output", () => {
  const text = renderTask(record([step("web_search"), step("fetch_url", false)]));
  assert.match(text, /Michael asked: find cheap flights/);
  assert.match(text, /1\. web_search \{"q":"x"\} -> ok\n2\. fetch_url .* -> failed/);
  assert.equal(text.includes("SECRET OUTPUT"), false);
});

test("a draft is taken only from well-formed JSON", () => {
  const good = { name: "flight-search", description: "When Michael wants flight prices.", steps: "1. Search the web. 2. Open the two best results." };
  assert.deepEqual(parseDraft("```json\n" + JSON.stringify({ skill: good }) + "\n```"), good);
  assert.equal(parseDraft('{"skill": null}'), undefined);
  assert.equal(parseDraft("no json here"), undefined);
  assert.equal(parseDraft(JSON.stringify({ skill: { ...good, name: "Bad Name" } })), undefined);
  assert.equal(parseDraft(JSON.stringify({ skill: { ...good, extra: 1 } })), undefined);
});

test("proposals wait in their own file; one per name; take removes", () => {
  const file = path.join(tmp(), "p.json");
  const store = createProposalStore(file, () => 1000);
  const d = { name: "a-skill", description: "When something happens.", steps: "1. Do this thing. 2. Check it." };
  const p = store.add(d, "the request");
  assert.ok(p);
  assert.equal(store.add(d, "again"), undefined);
  assert.equal(createProposalStore(file).list().length, 1);
  assert.equal(store.take(p.id)?.name, "a-skill");
  assert.equal(store.take(p.id), undefined);
  assert.equal(createProposalStore(file).list().length, 0);
});

test("skills are judged by the tasks that used them; a failing one is flagged in the prompt", () => {
  const store = createSkillStore(path.join(tmp(), "s.json"));
  store.save("my-skill", "When a thing is needed.", "1. Do the thing carefully.");
  store.outcome("my-skill", true);
  assert.equal(store.promptBlock(10).includes("failed"), false);
  store.outcome("my-skill", false);
  store.outcome("my-skill", false);
  assert.match(store.promptBlock(10), /my-skill: When a thing is needed\. \(tasks using it failed 2 times/);
  store.outcome("missing", false); // unknown names are ignored
});

test("the improve-yourself skill is seeded once and Michael's edits survive", () => {
  const store = createSkillStore(path.join(tmp(), "s.json"));
  seedSkills(store);
  assert.match(store.get(IMPROVE_SKILL.name)!.steps, /self_check until it passes, then self_restart/);
  assert.match(store.get(IMPROVE_SKILL.name)!.steps, /Never change approval rules, the default autonomy, \.env or anything under data\//);
  // A routine seeded by an earlier version (git branches, no self_check) is brought up to date.
  store.save(IMPROVE_SKILL.name, IMPROVE_SKILL.description, "1. learn_lesson. 2. work on a git branch. Never merge, push, change approval rules or autonomy, or touch .env.");
  seedSkills(store);
  assert.match(store.get(IMPROVE_SKILL.name)!.steps, /self_check/);
  store.save(IMPROVE_SKILL.name, "My own version of the routine.", "1. Only do what I wrote here.");
  seedSkills(store);
  assert.equal(store.get(IMPROVE_SKILL.name)!.description, "My own version of the routine.");
});

const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const noop = { name: "look", description: "Look", risk: "read_only" as const, input: z.object({}).strict(), run: async () => "seen" };
const DRAFT = { skill: { name: "look-three-times", description: "When Michael wants something looked at.", steps: "1. Look. 2. Look again. 3. Look once more." } };

test("after a multi-step task IMPEX proposes a skill; nothing is saved until Michael accepts", async (t) => {
  const { app, gemini } = testApp(
    { gemini: [toolCall("1", "look", {}), toolCall("2", "look", {}), toolCall("3", "look", {}), { reply: "Looked." }, { reply: JSON.stringify(DRAFT) }] },
    { IMPEX_SELF_IMPROVE: "on" },
    { extraTools: [noop] },
  );
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "look around");
  assert.equal(reply.text, "Looked.");
  await app.settled();
  assert.equal(gemini.calls.at(-1)?.tools, undefined); // the reflection call has no tools
  const [p] = app.proposals.list();
  assert.equal(p?.name, "look-three-times");
  assert.equal(app.skills.get("look-three-times"), undefined);

  const srv = await startHttpServer(app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const headers = { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json" };
  const url = `http://127.0.0.1:${srv.port}/v1/proposals`;
  assert.equal((await fetch(url)).status, 401);
  const listed = (await (await fetch(url, { headers })).json()) as { proposals: Array<{ id: string }> };
  assert.equal(listed.proposals[0]?.id, p!.id);
  assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ id: p!.id, accept: true }) })).status, 200);
  assert.equal(app.skills.get("look-three-times")?.steps, DRAFT.skill.steps);
  assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ id: p!.id, accept: true }) })).status, 404);
});

test("reflection is off by default, and a failing reflection never breaks the reply", async () => {
  const steps = [toolCall("1", "look", {}), toolCall("2", "look", {}), toolCall("3", "look", {}), { reply: "Looked." }];
  const off = testApp({ gemini: [...steps] }, {}, { extraTools: [noop] });
  await off.app.orchestrator.handle(off.app.orchestrator.createSession(), "look");
  await off.app.settled();
  assert.equal(off.gemini.calls.length, 4);
  assert.equal(off.app.skills.get(IMPROVE_SKILL.name), undefined);

  const bad = testApp({ gemini: [...steps, { reply: "not json" }] }, { IMPEX_SELF_IMPROVE: "on" }, { extraTools: [noop] });
  assert.equal((await bad.app.orchestrator.handle(bad.app.orchestrator.createSession(), "look")).text, "Looked.");
  await bad.app.settled();
  assert.equal(bad.app.proposals.list().length, 0);
  assert.ok(bad.app.skills.get(IMPROVE_SKILL.name));
});

function custom(reply: { stdout?: string; code?: number } = {}) {
  const dir = tmp();
  const runs: Array<{ language: string; file: string; args: string; code: string }> = [];
  const runner: ScriptRunner = async (language, file, args) => {
    runs.push({ language, file, args, code: fs.readFileSync(file, "utf8") });
    return { stdout: reply.stdout ?? "ok 5", stderr: "", code: reply.code ?? 0 };
  };
  const c = createCustomTools({ dir, cwd: dir, runner, now: () => 0, platform: "win32" });
  const registry = createToolRegistry(c.tools);
  const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };
  const call = (name: string, input: unknown) => registry.execute({ id: "1", name, input }, ctx);
  return { dir, runs, c, call, registry };
}
const NEW_TOOL = { name: "add_numbers", description: "Adds a and b and prints the sum.", language: "node", code: "console.log('ok', 2 + 3)", test_args: { a: 2, b: 3 }, expect: "ok 5" };

test("create_tool keeps a script only after its test run passes", async () => {
  const { dir, runs, c, call } = custom();
  const r = await call("create_tool", NEW_TOOL);
  assert.equal(r.isError, false);
  assert.match(r.text, /Created tool add_numbers; its test passed/);
  assert.deepEqual(runs[0]?.args, '{"a":2,"b":3}');
  assert.equal(fs.readFileSync(path.join(dir, "add_numbers.mjs"), "utf8"), NEW_TOOL.code);
  assert.match(c.promptBlock(), /- add_numbers: Adds a and b and prints the sum\./);

  const failing = custom({ stdout: "boom", code: 1 });
  const bad = await failing.call("create_tool", NEW_TOOL);
  assert.equal(bad.isError, true);
  assert.match(bad.text, /test run did not pass.*Nothing was saved.*boom/s);
  assert.deepEqual(fs.readdirSync(failing.dir), []);
  assert.equal(failing.c.promptBlock(), "");

  const wrong = custom({ stdout: "something else" });
  assert.equal((await wrong.call("create_tool", NEW_TOOL)).isError, true);
});

test("run_tool passes arguments, counts failures, and every use asks Michael", async () => {
  const { runs, c, call, registry } = custom();
  await call("create_tool", NEW_TOOL);
  for (const name of ["create_tool", "run_tool"]) {
    assert.equal(checkTool(registry.get(name)!, new Set([name]), { input: {} }).decision, "ask", name);
  }
  const r = await call("run_tool", { name: "add_numbers", args: { a: 1 } });
  assert.equal(r.text, "exit code 0\nok 5");
  assert.equal(runs.at(-1)?.args, '{"a":1}');
  assert.equal(c.list()[0]?.runs, 1);
  assert.equal((await call("run_tool", { name: "nope" })).isError, true);
  assert.match((await call("delete_tool", { name: "add_numbers" })).text, /Deleted/);
  assert.equal(c.list().length, 0);
});

test("a tool that mostly fails is flagged; PowerShell tools need Windows", async () => {
  const dir = tmp();
  let code = 0;
  const c = createCustomTools({ dir, cwd: dir, runner: async () => ({ stdout: "ok 5", stderr: "", code }), platform: "linux" });
  const registry = createToolRegistry(c.tools);
  const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };
  assert.match((await registry.execute({ id: "1", name: "create_tool", input: { ...NEW_TOOL, language: "powershell" } }, ctx)).text, /need Windows/);
  await registry.execute({ id: "1", name: "create_tool", input: NEW_TOOL }, ctx);
  code = 1;
  for (let i = 0; i < 3; i++) await registry.execute({ id: "1", name: "run_tool", input: { name: "add_numbers" } }, ctx);
  assert.match(c.promptBlock(), /failed 3 of 3 runs/);
});

test("a real node script gets its arguments and none of IMPEX's secrets", async () => {
  const dir = tmp();
  const file = path.join(dir, "t.mjs");
  fs.writeFileSync(file, "const a = JSON.parse(process.env.IMPEX_ARGS); console.log(a.x * 2, process.env.GROQ_API_KEY ?? 'no-key');");
  process.env.GROQ_API_KEY = "gsk_should_not_leak";
  try {
    const r = await runScript("node", file, '{"x":21}', { signal: new AbortController().signal, timeoutMs: 20_000, cwd: dir });
    assert.equal(r.stdout.trim(), "42 no-key");
  } finally {
    delete process.env.GROQ_API_KEY;
  }
});

test("self-written tools need both switches", () => {
  assert.equal(testApp({}, { IMPEX_SELF_IMPROVE: "on" }).app.tools.get("create_tool"), undefined);
  assert.ok(testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" }).app.tools.get("create_tool"));
});

// --- tool groups that load on demand ---
const grouped = { ...noop, name: "peek", group: "extras" };
const names = (call: { tools?: Array<{ name: string }> } | undefined) => (call?.tools ?? []).map((t) => t.name);

test("grouped tools are hidden until load_tools asks for the group, then stay loaded for the conversation", async () => {
  const { app, gemini } = testApp(
    { gemini: [toolCall("1", "load_tools", { group: "extras" }), toolCall("2", "peek", {}), { reply: "Done." }, { reply: "Again." }] },
    {}, { extraTools: [grouped] },
  );
  app.tools.describeGroup("extras", "extra looking tools");
  const session = app.orchestrator.createSession();
  const reply = await app.orchestrator.handle(session, "peek at it");
  assert.equal(reply.text, "Done.");
  assert.equal(names(gemini.calls[0]).includes("peek"), false);
  const loader = gemini.calls[0]?.tools?.find((t) => t.name === "load_tools");
  assert.match(loader?.description ?? "", /extras \(extra looking tools\)/);
  assert.equal(names(gemini.calls[1]).includes("peek"), true);
  assert.deepEqual(reply.steps.map((s) => [s.tool, s.ok]), [["load_tools", true], ["peek", true]]);
  await app.orchestrator.handle(session, "and again");
  assert.equal(names(gemini.calls[3]).includes("peek"), true); // read back from the history
});

test("an unknown group is an error the model can recover from; the built-in groups make load_tools always available", async () => {
  const { app, gemini } = testApp({ gemini: [toolCall("1", "load_tools", { group: "nope" }), { reply: "OK." }] }, {}, { extraTools: [grouped] });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "x");
  assert.equal(reply.steps[0]?.ok, false);
  assert.equal(names(gemini.calls[1]).includes("peek"), false);
  const plain = testApp({ gemini: [{ reply: "hi" }] });
  await plain.app.orchestrator.handle(plain.app.orchestrator.createSession(), "x");
  assert.equal(names(plain.gemini.calls[0]).includes("load_tools"), true);
  // The grouped tools themselves are not sent until asked for.
  assert.equal(names(plain.gemini.calls[0]).some((n) => ["schedule_task", "start_goal", "wikipedia", "connect_service"].includes(n)), false);
});

test("PC and self-written tools are on-demand groups", () => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" });
  const groups = app.tools.groups().map((g) => g.name);
  assert.equal(groups.includes("toolmaker"), true);
  assert.equal(groups.includes("pc"), process.platform === "win32" || process.platform === "linux"); // the headless part on the server
  assert.equal(app.tools.specsFor(new Set()).some((s) => s.name === "run_command" || s.name === "create_tool"), false);
});

test("E-1491: IMPEX never starts its own test suite by itself, only when somebody asks for a check", () => {
  // At 03:30 every night the running program ran all tests on the machine it serves from. One of them made a picture that
  // took ffmpeg 1.9 GB; the server has 956 MB. What starts tests now is a tool: self_check, ui_check, claude_fix, a workspace check.
  const src = path.resolve(import.meta.dirname, "../../src");
  const starts = (fs.readdirSync(src, { recursive: true, encoding: "utf8" }))
    .filter((f) => f.endsWith(".ts") && /\[[^\]\n]*"--test"/.test(fs.readFileSync(path.join(src, f), "utf8")))
    .map((f) => f.replaceAll("\\", "/")).sort();
  assert.deepEqual(starts, ["self/claude.ts", "self/tools.ts", "workspace/sandbox.ts"]);
});
