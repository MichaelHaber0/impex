// claude_fix / tell_claude (bug B-12): Claude Code runs with no secret, may edit only src/ and test/, and IMPEX
// checks the change itself before it restarts on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeArgs, claudeEnv, claudeFixTool, runClaude, saveClaudeReport, tellClaudeTool } from "../../src/self/claude.ts";
import { groupsFor } from "../../src/brain/intent.ts";

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-claude-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.mkdirSync(path.join(root, "test"));
  fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(root, "test", "a.test.ts"), "// test\n");
  fs.writeFileSync(path.join(root, "package.json"), "{}\n");
  const git = (...args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "add", "-A");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "init");
  return root;
}

const ctx = { signal: new AbortController().signal } as any; // eslint-disable-line @typescript-eslint/no-explicit-any

test("B-12: Claude Code gets no key from IMPEX's environment, only its own sign-in token", () => {
  const env = claudeEnv({ PATH: "/usr/bin", HOME: "/home/m", GROQ_API_KEY: "g", GMAIL_REFRESH_TOKEN: "r", IMPEX_API_TOKEN: "i", CLAUDE_CODE_OAUTH_TOKEN: "c" }, new Set());
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "c");
  for (const k of ["GROQ_API_KEY", "GMAIL_REFRESH_TOKEN", "IMPEX_API_TOKEN"]) assert.equal(env[k], undefined, k);
});

test("B-12: edits only under src/ and test/, no reading .env or data/, no cat, and no blanket acceptEdits", () => {
  const args = claudeArgs("task");
  const at = (flag: string) => args[args.indexOf(flag) + 1]!;
  assert.equal(at("--permission-mode"), "default");
  const allowed = at("--allowedTools").split(",");
  assert.ok(!allowed.includes("Edit") && !allowed.includes("Write"));
  assert.ok(allowed.includes("Edit(./src/**)") && allowed.includes("Edit(./test/**)"));
  assert.ok(!allowed.some((t) => t.startsWith("Bash(cat")));
  const denied = at("--disallowedTools").split(",");
  for (const d of ["Read(./.env*)", "Read(./data/**)", "Edit(./data/**)", "Edit(./.env*)", "Bash(cat:*)"]) assert.ok(denied.includes(d), d);
});

test("B-12: a change that fails IMPEX's own check is rolled back and IMPEX does not restart", async () => {
  const root = repo();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-claude-data-"));
  const tool = claudeFixTool({
    root, dataDir,
    run: {
      available: () => true,
      launch: async () => { fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = ;\n"); return "Fixed it."; },
      verify: async () => ({ ok: false, detail: "the typecheck failed" }),
    },
  });
  const out = String(await tool.run({ task: "fix the thing" }, ctx));
  assert.match(out, /rolled back/);
  assert.match(out, /does not restart/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8"), "export const a = 1;\n");
});

test("a verified Claude fix reports readiness and leaves activation to an operator", async () => {
  const root = repo();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-claude-data-"));
  const tool = claudeFixTool({
    root, dataDir,
    run: {
      available: () => true,
      launch: async () => { fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 2;\n"); return "Fixed it."; },
      verify: async () => ({ ok: true, detail: "checked" }),
    },
  });
  const out = await tool.run({ task: "fix the thing" }, ctx);
  assert.match(String(out), /The running process is unchanged\. An operator can restart IMPEX/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8"), "export const a = 2;\n");
});

test("B-12: a change outside src/ and test/ is reported and blocks the restart; a clean checked change may restart", async () => {
  const root = repo();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-claude-data-"));
  const outside = await runClaude(root, "task", {
    dataDir, available: () => true, verify: async () => ({ ok: true, detail: "ok" }),
    launch: async () => {
      fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 2;\n");
      fs.writeFileSync(path.join(root, "package.json"), '{"scripts":{}}\n');
      return "Done.";
    },
  });
  assert.equal(outside.restart, false);
  assert.match(outside.summary, /outside src\/ and test\/[\s\S]*package\.json/);

  const root2 = repo();
  let checked = 0;
  const clean = await runClaude(root2, "task", {
    dataDir, available: () => true, verify: async () => (checked++, { ok: true, detail: "ok" }),
    launch: async () => { fs.writeFileSync(path.join(root2, "test", "b.test.ts"), "// new\n"); return "Added a test."; },
  });
  assert.equal(clean.changed, true);
  assert.equal(clean.restart, true);
  assert.equal(checked, 1);

  const none = await runClaude(root2, "task", { dataDir, available: () => true, verify: async () => assert.fail("nothing to check"), launch: async () => "Nothing to do." });
  assert.equal(none.changed, false);
  assert.equal(none.restart, false);
});

test("two reports saved in the same millisecond are both kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-reports-"));
  const a = saveClaudeReport(dir, "one", "first", 1_000);
  const b = saveClaudeReport(dir, "two", "second", 1_000);
  assert.notEqual(a, b);
  assert.match(fs.readFileSync(a, "utf8"), /first/);
  assert.match(fs.readFileSync(b, "utf8"), /second/);
  // Sorted by name, they come in the order they were written (readers take the newest last).
  assert.deepEqual(fs.readdirSync(path.join(dir, "claude-reports")).sort(), [path.basename(a), path.basename(b)]);
});

// Moved here from the tests of the retired Saunders outreach (ADR-0108), which carried it.
test("tell Claude: every message is saved for Claude; a fix runs only where Claude Code may run", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tell-"));
  const tool = tellClaudeTool({ root: dir, dataDir: dir, canRun: () => false });
  const ctx = { signal: new AbortController().signal } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.match(String(await tool.run({ message: "The weekly report looks great", fix: false }, ctx)), /Saved for Claude/);
  assert.match(String(await tool.run({ message: "The report shows 0 sent but 3 went out", fix: true }, ctx)), /can't run here right now/);
  const reports = fs.readdirSync(path.join(dir, "claude-reports"));
  assert.equal(reports.length, 2);
  assert.match(fs.readFileSync(path.join(dir, "claude-reports", reports.sort()[1]!), "utf8"), /# Fix request from Michael[\s\S]*0 sent but 3 went out/);
  assert.ok(groupsFor("tell claude the weekly report is wrong", [{ name: "self", description: "", tools: [] }]).includes("self"));
});
