// Lifecycle hooks (ADR-0095): Michael's own commands in data/hooks.json run before and after tool calls and when a
// task ends. A before_tool hook that exits with code 2 blocks the call; a hook can only add a restriction, never
// grant anything, and a broken or slow hook never stops IMPEX.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createHooks, loadHooks } from "../../src/hooks/hooks.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const node = JSON.stringify(process.execPath);
const run = (script: string) => (process.platform === "win32" ? `& ${node} ${JSON.stringify(script)}; exit $LASTEXITCODE` : `${node} ${JSON.stringify(script)}`);

/** A hook script that appends what it was given to a log, and exits with `code`. */
function hookScript(dir: string, name: string, code: number, say = ""): string {
  const file = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(file, `require('node:fs').appendFileSync(${JSON.stringify(path.join(dir, "log.jsonl"))}, JSON.stringify({ event: process.env.IMPEX_HOOK_EVENT, input: JSON.parse(process.env.IMPEX_HOOK_INPUT) }) + '\\n');${say ? `console.log(${JSON.stringify(say)});` : ""}process.exit(${code});\n`);
  return file;
}
const logOf = (dir: string) => (fs.existsSync(path.join(dir, "log.jsonl")) ? fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { event: string; input: Record<string, unknown> }) : []);

test("the hooks file is checked: unknown events, bad patterns and missing commands are left out with a warning", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hooks-"));
  const file = path.join(dir, "hooks.json");
  fs.writeFileSync(file, JSON.stringify({ hooks: [
    { event: "before_tool", match: "email_.*", command: "echo ok" },
    { event: "whenever", command: "echo no" },
    { event: "after_tool", match: "(", command: "echo bad pattern" },
    { event: "task_end" },
  ] }));
  const { hooks, warnings } = loadHooks(file);
  assert.deepEqual(hooks.map((h) => h.event), ["before_tool"]);
  assert.equal(warnings.length, 3);
  assert.deepEqual(loadHooks(path.join(dir, "none.json")), { hooks: [], warnings: [] });
});

test("a before_tool hook that exits 2 blocks the call with its own words; exit 0 lets it run", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hooks-"));
  const block = hookScript(dir, "block", 2, "No emails on Sundays.");
  const allow = hookScript(dir, "allow", 0);
  fs.writeFileSync(path.join(dir, "hooks.json"), JSON.stringify({ hooks: [
    { event: "before_tool", match: "poke", command: run(allow) },
    { event: "before_tool", match: "send_.*", command: run(block) },
  ] }));
  const h = createHooks({ file: path.join(dir, "hooks.json"), redact: (s) => s });
  assert.equal(await h.before("poke", { n: 1 }, "reversible", "s1"), undefined);
  assert.match((await h.before("send_mail", { to: "bob" }, "consequential", "s1")) ?? "", /No emails on Sundays/);
  assert.equal(await h.before("other", {}, "read_only", "s1"), undefined); // no hook matches: nothing runs
  assert.deepEqual(logOf(dir).map((l) => [l.event, l.input.tool]), [["before_tool", "poke"], ["before_tool", "send_mail"]]);
});

test("a hook that fails, hangs or cannot start never blocks the call", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hooks-"));
  const crash = hookScript(dir, "crash", 1);
  const hang = path.join(dir, "hang.cjs");
  fs.writeFileSync(hang, "setInterval(() => {}, 1000);\n");
  fs.writeFileSync(path.join(dir, "hooks.json"), JSON.stringify({ hooks: [
    { event: "before_tool", command: run(crash) },
    { event: "before_tool", command: run(hang), timeout_s: 1 },
    { event: "before_tool", command: "this-program-does-not-exist-xyz" },
  ] }));
  const warned: string[] = [];
  const h = createHooks({ file: path.join(dir, "hooks.json"), redact: (s) => s, warn: (e) => warned.push(e) });
  assert.equal(await h.before("poke", {}, "reversible", "s1"), undefined);
  assert.ok(warned.length >= 2, warned.join(","));
});

test("through the agent: a blocked call is not run and the task says so; after_tool and task_end hooks see what happened", async () => {
  const { app, dataDir } = testApp({ gemini: [toolCall("1", "poke", { n: 1 }), toolCall("2", "prod", { n: 2 }), { reply: "Poked, but prodding was blocked." }] }, { IMPEX_AUTONOMY: "full" }, {
    extraTools: [
      { name: "poke", description: "Poke", risk: "reversible" as const, input: z.object({ n: z.number() }).strict(), run: async () => "poked" },
      { name: "prod", description: "Prod", risk: "reversible" as const, input: z.object({ n: z.number() }).strict(), run: async () => { throw new Error("prod must not run"); } },
    ],
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hooks-"));
  fs.writeFileSync(path.join(dataDir, "hooks.json"), JSON.stringify({ hooks: [
    { event: "before_tool", match: "prod", command: run(hookScript(dir, "block", 2, "Prodding is off.")) },
    { event: "after_tool", match: "poke", command: run(hookScript(dir, "after", 0)) },
    { event: "task_end", command: run(hookScript(dir, "end", 0)) },
  ] }));
  const s = app.orchestrator.createSession();
  const reply = await app.orchestrator.handle(s, "poke it and prod it", { approve: async () => true });
  const prod = reply.steps!.find((st) => st.tool === "prod")!;
  assert.equal(prod.ok, false);
  assert.match(prod.output, /Prodding is off/);
  for (let i = 0; i < 100 && logOf(dir).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  const log = logOf(dir);
  assert.deepEqual(log.map((l) => l.event).sort(), ["after_tool", "before_tool", "task_end"]);
  const after = log.find((l) => l.event === "after_tool")!;
  assert.equal(after.input.tool, "poke");
  assert.equal(after.input.ok, true);
  const end = log.find((l) => l.event === "task_end")!;
  assert.deepEqual(end.input.tools, ["poke", "prod"]);
});
