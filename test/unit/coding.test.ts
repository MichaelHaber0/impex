// ADR-0029: the software engineering tools, and IMPEX changing its own code safely.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCommand, codeTools, gitDiscards, gitKind, globToRegex, isOwnSource, isOwnState, outline, splitArgs, walk, type CodeOptions } from "../../src/tools/builtin/code.ts";
import type { PcExecResult } from "../../src/tools/builtin/pc.ts";
import { createJournal, restoreSet } from "../../src/self/journal.ts";
import { cleanEnv, installHelper, takeMarker, writeMarker } from "../../src/self/restart.ts";
import { selfTools, testSummary } from "../../src/self/tools.ts";
import { LOADED_FROM_FILES } from "../../src/config/env-file.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { hostExec } from "../../src/tools/builtin/pc.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { checkTool } from "../../src/governor.ts";
import { CODING_PROMPT, SELF_CODE_PROMPT } from "../../src/orchestrator.ts";
import { SEED_SKILLS } from "../../src/memory/skill-library.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const tmp = (name = "impex-code-") => fs.mkdtempSync(path.join(os.tmpdir(), name));
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const write = (root: string, rel: string, text: string) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, "utf8");
  return file;
};
const ok = (stdout = "", code = 0, stderr = ""): PcExecResult => ({ stdout, stderr, code });

function project() {
  const root = tmp();
  write(root, "src/math.ts", ["export function add(a: number, b: number): number {", "  return a + b;", "}", "", "export class Calculator {", "  total = 0;", "  push(n: number): void {", "    this.total = add(this.total, n);", "  }", "}", ""].join("\n"));
  write(root, "src/app.py", "import os\n\nclass Shop:\n    def price(self, n):\n        return n * 2\n\ndef main():\n    print(Shop().price(2))\n");
  write(root, "README.md", "# Demo\n\nUses add() from math.\n");
  write(root, "node_modules/lib/index.js", "function add() {}\n");
  write(root, ".git/config", "add = secret\n");
  write(root, "dist/out.js", "add();\n");
  return root;
}

function tools(o: Partial<CodeOptions> & { workspace: string }) {
  const list = codeTools(o);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const get = (name: string) => list.find((t) => t.name === name) as Tool<any>;
  const run = async (name: string, input: unknown) => {
    const out = await get(name).run(input, ctx());
    return typeof out === "string" ? out : out.text;
  };
  return { get, run };
}

test("globs and the file walk: source files only, never dependencies, builds or git", () => {
  assert.ok(globToRegex("*.ts").test("math.ts") && !globToRegex("*.ts").test("math.tsx"));
  assert.ok(globToRegex("src/**/*.test.ts").test("src/a/b/x.test.ts") && globToRegex("src/**/*.ts").test("src/x.ts"));
  assert.ok(globToRegex("*.{js,ts}").test("a.js") && !globToRegex("*.{js,ts}").test("a.py"));
  const root = project();
  assert.deepEqual(walk(root).files.map((f) => f.rel), ["README.md", "src/app.py", "src/math.ts"]);
  assert.deepEqual(walk(root, { glob: "*.py" }).files.map((f) => f.rel), ["src/app.py"]);
  assert.deepEqual(walk(root, { glob: "src/*.ts" }).files.map((f) => f.rel), ["src/math.ts"]);
});

test("code_search finds text and patterns with line numbers, and says so plainly when there is nothing", async () => {
  const root = project();
  const t = tools({ workspace: root });
  const found = await t.run("code_search", { pattern: "add\\(", path: root });
  assert.match(found, /3 matches in 2 files/);
  assert.match(found, /src\/math\.ts:1: export function add\(a: number, b: number\): number \{/);
  assert.match(found, /src\/math\.ts:8: this\.total = add\(this\.total, n\);/);
  assert.match(found, /README\.md:3: Uses add\(\) from math\./);
  assert.doesNotMatch(found, /node_modules|dist|\.git/);
  const ctxLines = await t.run("code_search", { pattern: "return a", path: root, glob: "*.ts", context: 1 });
  assert.match(ctxLines, /src\/math\.ts-1- export function add[\s\S]*src\/math\.ts:2: return a \+ b;[\s\S]*src\/math\.ts-3- \}/);
  assert.match(await t.run("code_search", { pattern: "class", path: root, files_only: true }), /src\/app\.py \(1\)\nsrc\/math\.ts \(1\)/);
  assert.match(await t.run("code_search", { pattern: "SHOP", path: root, ignore_case: true }), /src\/app\.py:3: class Shop:/);
  assert.match(await t.run("code_search", { pattern: "a(", path: root }), /match/); // not a valid pattern: taken as plain text
  assert.match(await t.run("code_search", { pattern: "nothingLikeThis", path: root }), /No match for "nothingLikeThis".*3 files searched/);
  assert.match(await t.run("code_search", { pattern: "add", path: root, max_results: 1 }), /1\+ match[\s\S]*More matches exist/);
});

test("code_outline maps a folder and lists a file's declarations in several languages", async () => {
  const root = project();
  const t = tools({ workspace: root });
  const tree = await t.run("code_outline", { path: root });
  assert.match(tree, /3 source files/);
  assert.match(tree, /src\/: app\.py \(9\), math\.ts \(11\)/);
  const ts = await t.run("code_outline", { path: path.join(root, "src/math.ts") });
  assert.match(ts, /1: export function add\(a: number, b: number\): number \{/);
  assert.match(ts, /5: export class Calculator \{/);
  assert.match(ts, /7: {3}push\(n: number\): void \{/);
  assert.deepEqual(outline("import os\n\nclass Shop:\n    def price(self, n):\n        return n\n\nasync def main():\n    pass\n", "a.py"), ["3: class Shop:", "4:     def price(self, n):", "7: async def main():"]);
  assert.deepEqual(outline("package main\n\nfunc (s *Shop) Price(n int) int {\n\treturn n\n}\n\ntype Shop struct {}\n", "a.go"), ["3: func (s *Shop) Price(n int) int {", "7: type Shop struct {}"]);
  assert.deepEqual(outline("pub struct Shop;\nimpl Shop {\n    pub fn price(&self) -> u32 { 2 }\n}\n", "a.rs"), ["1: pub struct Shop;", "2: impl Shop {", "3:     pub fn price(&self) -> u32 { 2 }"]);
  assert.deepEqual(outline("public class Shop {\n    public int price(int n) {\n        return n;\n    }\n}\n", "Shop.java").length, 2);
});

test("read_code numbers the lines and pages through a long file", async () => {
  const root = tmp();
  const file = write(root, "big.txt", Array.from({ length: 450 }, (_, i) => `line ${i + 1}`).join("\n"));
  const t = tools({ workspace: root });
  const first = await t.run("read_code", { path: file });
  assert.match(first, /\(lines 1-200 of 450\)\n1\| line 1\n2\| line 2/);
  assert.match(first, /\[250 more lines: read_code with start_line 201\]$/);
  const mid = await t.run("read_code", { path: file, start_line: 440, end_line: 2000 });
  assert.match(mid, /\(lines 440-450 of 450\)\n440\| line 440/);
  assert.equal(t.get("read_code").riskFor!({ path: path.join(root, ".env") }), "consequential"); // a file of secrets asks
  assert.equal(t.get("read_code").riskFor!({ path: file }), "read_only");
});

test("edit_code replaces exactly one place, keeps the file's line endings, and explains a miss", async () => {
  const root = tmp();
  const file = write(root, "a.ts", "const a = 1;\r\nconst b = 2;\r\nconst c = a + b;\r\nconst d = a + b;\r\n");
  const t = tools({ workspace: root });
  const done = await t.run("edit_code", { path: file, old_text: "const b = 2;", new_text: "const b = 3;\nconst e = 5;" });
  assert.match(done, /Edited .*a\.ts at line 2\. It now reads:\n1\| const a = 1;\n2\| const b = 3;\n3\| const e = 5;/);
  assert.equal(fs.readFileSync(file, "utf8"), "const a = 1;\r\nconst b = 3;\r\nconst e = 5;\r\nconst c = a + b;\r\nconst d = a + b;\r\n");
  await assert.rejects(t.run("edit_code", { path: file, old_text: "a + b;", new_text: "a * b;" }), /matches 2 places .*\(lines 4, 5\)/);
  await t.run("edit_code", { path: file, old_text: "a + b;", new_text: "a * b;", replace_all: true });
  assert.match(fs.readFileSync(file, "utf8"), /const c = a \* b;\r\nconst d = a \* b;/);
  await assert.rejects(t.run("edit_code", { path: file, old_text: "const  a = 1;", new_text: "x" }), /was not found/);
  await assert.rejects(t.run("edit_code", { path: file, old_text: "    const e = 5", new_text: "x" }), /A similar line is at line 3: read_code lines 1-14/);
  await assert.rejects(t.run("edit_code", { path: file, old_text: "const a = 1;", new_text: "const a = 1;" }), /nothing to change/);
  await assert.rejects(t.run("edit_code", { path: path.join(root, "none.ts"), old_text: "a", new_text: "b" }), /Use write_code to create it/);
  // Text copied together with read_code's line numbers still matches.
  await t.run("edit_code", { path: file, old_text: "1| const a = 1;\n2| const b = 3;", new_text: "1| const a = 10;\n2| const b = 3;" });
  assert.match(fs.readFileSync(file, "utf8"), /^const a = 10;\r\nconst b = 3;\r\n/);
});

test("write_code creates files and will not silently replace one", async () => {
  const root = tmp();
  const t = tools({ workspace: root });
  const file = path.join(root, "pkg", "new.py");
  assert.match(await t.run("write_code", { path: file, content: "print(1)\n" }), /Created .*new\.py \(2 lines\)/);
  await assert.rejects(t.run("write_code", { path: file, content: "print(2)\n" }), /already exists\. Change it with edit_code/);
  assert.equal(fs.readFileSync(file, "utf8"), "print(1)\n");
  assert.match(await t.run("write_code", { path: file, content: "print(2)\n", overwrite: true }), /Replaced/);
  assert.equal(fs.readFileSync(file, "utf8"), "print(2)\n");
});

test("a task's file cannot create a new top-level folder in IMPEX's own folder", async () => {
  // 2026-12-07 build exercise: write_code resolved a workspace task's path against the process folder and
  // left w-5eopvafu7hcd/check-safety.cjs in the checkout.
  const self = tmp("impex-self-");
  write(self, "src/app.ts", "export const x = 1;\n");
  const t = tools({ workspace: path.join(self, "workspace"), selfRoot: self });
  const stray = path.join(self, "w-5eopvafu7hcd", "check-safety.cjs");
  await assert.rejects(t.run("write_code", { path: stray, content: "// check\n" }), /new folder "w-5eopvafu7hcd".*workspace_write/);
  assert.equal(fs.existsSync(path.join(self, "w-5eopvafu7hcd")), false);
  // An existing folder still takes a new file, a new file at the top is unchanged, and another project on
  // the PC (an absolute path outside IMPEX's folder) is still written.
  await t.run("write_code", { path: path.join(self, "src", "new.ts"), content: "export const y = 2;\n" });
  assert.equal(fs.readFileSync(path.join(self, "src", "new.ts"), "utf8"), "export const y = 2;\n");
  await t.run("write_code", { path: path.join(self, "NOTE.md"), content: "hi\n" });
  assert.equal(fs.readFileSync(path.join(self, "NOTE.md"), "utf8"), "hi\n");
  const other = tmp("impex-project-");
  await t.run("write_code", { path: path.join(other, "app.js"), content: "1;\n" });
  assert.equal(fs.readFileSync(path.join(other, "app.js"), "utf8"), "1;\n");
});

test("a data folder moved outside IMPEX's folder (IMPEX_DATA_DIR, S-06) is still never written by the code tools", async () => {
  const workspace = tmp("impex-ws-");
  const self = tmp("impex-self-");
  const dataDir = tmp("impex-local-data-");
  write(dataDir, "directives.json", "[]");
  const t = tools({ workspace, selfRoot: self, dataDir });
  for (const rel of ["directives.json", "settings.json", path.join("sessions", "x.json")]) {
    await assert.rejects(t.run("write_code", { path: path.join(dataDir, rel), content: "{}", overwrite: true }), /own state or secrets/, rel);
  }
  assert.equal(fs.readFileSync(path.join(dataDir, "directives.json"), "utf8"), "[]");
  await t.run("write_code", { path: path.join(workspace, "ok.txt"), content: "fine" }); // elsewhere is unchanged
  assert.equal(fs.readFileSync(path.join(workspace, "ok.txt"), "utf8"), "fine");
});

test("risk: writing is reversible only in the workspace; IMPEX's state and secrets are never written", async () => {
  const workspace = tmp("impex-ws-");
  const self = tmp("impex-self-");
  write(self, "src/app.ts", "export const x = 1;\n");
  write(self, "data/settings.json", "{}");
  write(self, ".env", "KEY=1\n");
  const journalled: string[] = [];
  const t = tools({ workspace, selfRoot: self, onBeforeWrite: (f) => void journalled.push(path.relative(self, f)) });
  const edit = t.get("edit_code");
  assert.equal(edit.riskFor!({ path: path.join(workspace, "a.ts") }), "reversible");
  assert.equal(edit.riskFor!({ path: path.join(self, "src/app.ts") }), "consequential");
  assert.equal(edit.riskFor!({ path: path.join(workspace, ".env") }), "consequential");
  // Granted and in the workspace: runs. Granted but elsewhere: still asks. After untrusted text was read: asks.
  const grants = new Set(["edit_code"]);
  assert.equal(checkTool(edit, grants, { input: { path: path.join(workspace, "a.ts") } }).decision, "allow");
  assert.equal(checkTool(edit, grants, { input: { path: path.join(self, "src/app.ts") } }).decision, "ask");
  assert.equal(checkTool(edit, grants, { input: { path: path.join(workspace, "a.ts") }, tainted: true }).decision, "ask");
  // IMPEX's own source: allowed (it asked first), and journalled before it changes.
  await t.run("edit_code", { path: path.join(self, "src/app.ts"), old_text: "x = 1", new_text: "x = 2" });
  assert.deepEqual(journalled, [path.join("src", "app.ts")]);
  // Its state and secrets: refused outright, whatever was approved.
  for (const rel of ["data/settings.json", ".env", "node_modules/zod/index.js", ".git/config", "package-lock.json"]) {
    await assert.rejects(t.run("write_code", { path: path.join(self, rel), content: "{}", overwrite: true }), /own state or secrets/, rel);
  }
  assert.equal(fs.readFileSync(path.join(self, "data/settings.json"), "utf8"), "{}");
  assert.equal(isOwnState(self, path.join(self, ".env.example")), false);
  // Reading its own source is reading trusted text; reading anything else may carry someone's instructions.
  assert.equal(isOwnSource(self, path.join(self, "src/app.ts")), true);
  assert.equal(isOwnSource(self, path.join(self, "data/log.jsonl")), false);
  assert.equal(isOwnSource(self, path.join(self, "node_modules/x/index.js")), false);
  assert.equal(t.get("read_code").untrustedFor!({ path: path.join(self, "src/app.ts") }), false);
  assert.equal(t.get("read_code").untrustedFor!({ path: path.join(workspace, "a.ts") }), true);
  assert.equal(t.get("code_search").untrustedFor!({ pattern: "x", path: path.join(self, "src") }), false);
  assert.equal(t.get("code_search").untrustedFor!({ pattern: "x", path: workspace }), true);
});

test("run_checks works out the project's own command and reports PASSED or FAILED", async () => {
  const node = tmp();
  write(node, "package.json", JSON.stringify({ scripts: { test: "vitest run", lint: "eslint ." } }));
  write(node, "tsconfig.json", "{}");
  assert.deepEqual(checkCommand(node, "test", undefined), { command: "npm test --silent" });
  assert.deepEqual(checkCommand(node, "test", "cart total"), { command: "npm test --silent -- 'cart total'" });
  assert.deepEqual(checkCommand(node, "typecheck", undefined), { command: "npx --no-install tsc --noEmit" });
  assert.deepEqual(checkCommand(node, "build", undefined), { error: 'package.json has no "build" script.' });
  const py = tmp();
  write(py, "pyproject.toml", "[project]\n");
  assert.deepEqual(checkCommand(py, "test", "price", undefined, "win32"), { command: "python -m pytest -q -k 'price'" });
  assert.deepEqual(checkCommand(py, "test", undefined, undefined, "linux"), { command: "python3 -m pytest -q" });
  // Plain folders with test files and no project file (2026-11-26: Deep code could not run them).
  const loosePy = tmp();
  write(loosePy, "test_expenses.py", "def test_x(): pass\n");
  assert.deepEqual(checkCommand(loosePy, "test", undefined, undefined, "linux"), { command: "python3 -m pytest -q" });
  assert.deepEqual(checkCommand(loosePy, "typecheck", undefined, undefined, "linux"), { command: "python3 -m compileall -q ." });
  const looseNode = tmp();
  write(looseNode, "todo.js", "export {};\n");
  write(looseNode, "todo.test.js", "import 'node:test';\n");
  assert.deepEqual(checkCommand(looseNode, "test", undefined), { command: "node --test" });
  const rust = tmp();
  write(rust, "Cargo.toml", "[package]\n");
  assert.deepEqual(checkCommand(rust, "lint", undefined), { command: "cargo clippy" });
  assert.match((checkCommand(tmp(), "test", undefined) as { error: string }).error, /No known project type/);
  // IMPEX's own folder: its node:test files, run directly.
  assert.deepEqual(checkCommand(node, "test", "router", node, "win32"), { command: 'node --import ./test/temp-sandbox.ts --test --test-timeout=120000 "test/unit/*router*.test.ts"' });
  const ran: Array<{ command: string; cwd?: string }> = [];
  const t = tools({ workspace: node, exec: async (command, o) => (ran.push({ command, ...(o.cwd ? { cwd: o.cwd } : {}) }), command.includes("lint") ? ok("3 problems", 1) : ok("12 passed")) });
  assert.match(await t.run("run_checks", { path: node }), /^PASSED: npm test --silent\n12 passed$/);
  assert.match(await t.run("run_checks", { path: node, kind: "lint" }), /^FAILED \(exit code 1\): npm run lint --silent\n3 problems$/);
  assert.deepEqual(ran[0], { command: "npm test --silent", cwd: node });
  assert.equal(t.get("run_checks").riskFor!({ path: path.join(node, "sub") }), "reversible");
  assert.equal(t.get("run_checks").riskFor!({ path: os.tmpdir() }), "consequential");
  assert.equal(t.get("shell").risk, "consequential");
});

test("a plain Node build checks nested files and propagates a syntax failure", async () => {
  const root = tmp();
  write(root, "a.mjs", "export const a = 1;");
  write(root, "src with spaces/b.cjs", "const b = ;");
  const command = checkCommand(root, "build", undefined);
  assert.ok("command" in command);
  // The shell and nested Node processes can take longer to start on a loaded Windows runner.
  const run = () => hostExec()(command.command, { cwd: root, signal: ctx().signal, timeoutMs: 30_000 });
  const failed = await run();
  assert.notEqual(failed.code, 0);
  assert.match(failed.stderr, /b\.cjs[\s\S]*SyntaxError/);
  write(root, "src with spaces/b.cjs", "const b = 2;");
  assert.equal((await run()).code, 0);
});

test("git: looking is free, committing asks outside the workspace, the network always asks", async () => {
  assert.deepEqual(splitArgs('commit -am "fix: the total" --no-edit'), ["commit", "-am", "fix: the total", "--no-edit"]);
  assert.deepEqual(splitArgs("log --format='%h %s' -3"), ["log", "--format=%h %s", "-3"]);
  for (const a of ["status --short", "diff -- src/a.ts", "log --oneline -5", "show HEAD", "branch -a", "stash list", "remote -v", "tag"]) assert.equal(gitKind(splitArgs(a)), "read", a);
  for (const a of ["commit -m x", "add -A", "checkout -b feature", "branch feature", "branch -D old", "reset --hard", "stash", "tag v1", "merge main"]) assert.equal(gitKind(splitArgs(a)), "write", a);
  for (const a of ["push", "pull --rebase", "fetch origin", "clone https://example.com/x.git", "remote add o https://x"]) assert.equal(gitKind(splitArgs(a)), "network", a);
  for (const a of ["-c core.pager=evil log", "config user.name x", "fetch --upload-pack=evil", "--git-dir=/x status"]) assert.equal(gitKind(splitArgs(a)), "refused", a);
  for (const a of ["grep -Ocalc.exe x", "grep --open-files-in-pager=calc x", "diff --output=out.txt", "log --output out.txt", "diff --ext-diff", "show --textconv HEAD", "diff --no-index a b"]) assert.equal(gitKind(splitArgs(a)), "refused", a); // audit B-13
  assert.equal(gitKind(splitArgs("reflog expire --expire=now --all")), "write");
  assert.equal(gitKind(splitArgs("reflog delete HEAD@{1}")), "write");
  assert.equal(gitKind(splitArgs("reflog -n 5")), "read");
  assert.equal(gitKind(splitArgs("reflog show HEAD")), "read");
  const workspace = tmp("impex-ws-");
  const calls: string[][] = [];
  const t = tools({ workspace, git: async (args) => (calls.push(args), ok(" M src/a.ts\n")) });
  const git = t.get("git");
  assert.equal(git.riskFor!({ args: "status" }), "read_only");
  assert.equal(git.riskFor!({ args: "git status" }), "read_only");
  assert.equal(git.riskFor!({ args: "commit -m x", cwd: workspace }), "reversible");
  assert.equal(git.riskFor!({ args: "commit -m x", cwd: os.tmpdir() }), "consequential");
  assert.equal(git.riskFor!({ args: "push", cwd: workspace }), "consequential");
  assert.equal(git.riskFor!({ args: "git push", cwd: workspace }), "consequential");
  assert.equal(await t.run("git", { args: "git status --short", cwd: workspace }), "M src/a.ts");
  assert.deepEqual(calls[0], ["--no-pager", "status", "--short"]);
  await assert.rejects(t.run("git", { args: "-c alias.x=!calc x" }), /not allowed here/);
  const registry = createToolRegistry(codeTools({ workspace, git: async () => ok("fatal: branch not found", 128) }));
  assert.equal((await registry.execute({ id: "failed-git", name: "git", input: { args: "show missing" } }, ctx())).isError, true);
});

test("the undo journal puts changed files back and removes files that were new", () => {
  const root = tmp("impex-self-");
  const dir = path.join(tmp("impex-data-"), "self-backups");
  const a = write(root, "src/a.ts", "one\n");
  const j = createJournal(root, dir);
  assert.deepEqual(j.pending(), []);
  j.before(a);
  fs.writeFileSync(a, "two\n");
  j.before(a); // only the first state of a change set is kept
  fs.writeFileSync(a, "three\n");
  const fresh = path.join(root, "src", "new.ts");
  j.before(fresh);
  fs.writeFileSync(fresh, "new\n");
  assert.deepEqual(j.pending(), ["src/a.ts", "src/new.ts"]);
  // A new process sees the same open change set.
  assert.deepEqual(createJournal(root, dir).pending(), ["src/a.ts", "src/new.ts"]);
  assert.deepEqual(j.undo(), ["src/a.ts", "src/new.ts"]);
  assert.equal(fs.readFileSync(a, "utf8"), "one\n");
  assert.equal(fs.existsSync(fresh), false);
  assert.deepEqual(j.pending(), []);
  assert.deepEqual(j.undo(), []);
  // A change IMPEX restarted into is closed, and can still be undone once.
  j.before(a);
  fs.writeFileSync(a, "four\n");
  j.commit("made it four");
  assert.deepEqual(j.pending(), []);
  assert.deepEqual(j.undo(), ["src/a.ts"]);
  assert.equal(fs.readFileSync(a, "utf8"), "one\n");
  assert.deepEqual(restoreSet(root, path.join(dir, "nothing-here")), []);
});

test("self tools: a change must pass typecheck, tests and a start-up before IMPEX may restart into it", async () => {
  const root = tmp("impex-self-");
  const file = write(root, "src/a.ts", "export const a = 1;\n");
  const journal = createJournal(root, path.join(tmp("impex-data-"), "self-backups"));
  const state = { types: ok(), tests: ok("ℹ tests 548\nℹ pass 548\nℹ fail 0\n"), boot: { ok: true, detail: "the changed program started and answered" } };
  const restarts: string[] = [];
  let canRestart = true;
  const list = selfTools({
    root, journal,
    run: async (_file, args) => (args.includes("--noEmit") ? state.types : state.tests),
    boot: async () => state.boot,
    restarter: () => (canRestart ? async (note) => (restarts.push(note), "Restarting in a moment.") : undefined),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = async (name: string, input: unknown = {}) => {
    const result = await (list.find((t) => t.name === name) as Tool<any>).run(input, ctx());
    return typeof result === "string" ? result : result.text;
  };
  assert.match(await run("self_info"), new RegExp(`Your source code is at ${root.replace(/\\/g, "\\\\")}[\\s\\S]*Nothing is changed and waiting for a restart\\.`));
  journal.before(file);
  fs.writeFileSync(file, "export const a = 2;\n");
  assert.match(await run("self_info"), /Changed and not yet restarted into: src\/a\.ts\./);
  await assert.rejects(run("self_restart", { note: "a is 2 now" }), /Run self_check, and restart only when it says PASSED/);
  state.types = ok("src/a.ts(1,1): error TS1005", 2);
  assert.match(await run("self_check"), /^FAILED at the typecheck:\nsrc\/a\.ts\(1,1\): error TS1005/);
  assert.equal((await createToolRegistry(list).execute({ id: "check", name: "self_check", input: {} }, ctx())).isError, true);
  state.types = ok();
  state.tests = ok("✖ router: something (2ms)\nℹ tests 548\nℹ pass 547\nℹ fail 1\n", 1);
  assert.match(await run("self_check"), /^FAILED at the tests \(548 tests, 547 passed, 1 failed\):\n✖ router: something/);
  state.tests = ok("ℹ tests 548\nℹ pass 548\nℹ fail 0\n");
  state.boot = { ok: false, detail: "it stopped with exit code 1\nSyntaxError: Unexpected token" };
  assert.match(await run("self_check"), /^FAILED at start-up: it stopped with exit code 1\nSyntaxError/);
  await assert.rejects(run("self_restart", { note: "a is 2 now" }), /Run self_check/);
  state.boot = { ok: true, detail: "the changed program started and answered" };
  assert.match(await run("self_check", { tests: "router" }), /PASSED so far.*Run self_check without a filter before self_restart/);
  // A filter that matches no test file runs 0 tests and exits 0: not a pass (OpenCode review of PR 80).
  const all = state.tests;
  state.tests = ok("ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\n");
  await assert.rejects(run("self_check", { tests: "zzz" }), /^Error: No test ran: no test file matches "zzz" \(test\/unit\/\*zzz\*\.test\.ts\)\. The typecheck passed\./);
  await assert.rejects(run("self_check"), /No test ran: no test file under test\/unit\/\*\*\/\*\.test\.ts\. The typecheck passed\.$/);
  state.tests = all;
  await assert.rejects(run("self_restart", { note: "a is 2 now" }), /Run self_check/);
  assert.match(await run("self_check"), /^PASSED: typecheck, 548 tests, 548 passed, and the changed program started and answered\. You may now self_restart\.$/);
  // A file changed after the check: the check no longer covers what is on disk.
  fs.writeFileSync(file, "export const a = 3; // changed again\n");
  await assert.rejects(run("self_restart", { note: "a is 3 now" }), /The code changed since the last passing self_check/);
  assert.match(await run("self_check"), /^PASSED/);
  canRestart = false;
  await assert.rejects(run("self_restart", { note: "a is 3 now" }), /cannot restart itself in this mode/);
  canRestart = true;
  assert.equal(await run("self_restart", { note: "a is 3 now" }), "Restarting in a moment.");
  assert.deepEqual(restarts, ["a is 3 now"]);
  assert.match(await run("self_undo"), /Restored 1 file: src\/a\.ts\. They had not been restarted into/);
  assert.equal(fs.readFileSync(file, "utf8"), "export const a = 1;\n");
  assert.match(await run("self_undo"), /Nothing to undo/);
  assert.equal(testSummary("ℹ tests 12\nℹ pass 12\nℹ fail 0"), "12 tests, 12 passed");
});

test("E-111: self_check and ui_check run the typecheck and tests without IMPEX's own settings and keys", async () => {
  const root = tmp("impex-self-");
  const journal = createJournal(root, path.join(tmp("impex-data-"), "self-backups"));
  const seen: Array<Record<string, string>> = [];
  const list = selfTools({
    root, journal,
    run: async (_file, args, o) => (seen.push(o.env), args.includes("--noEmit") ? ok() : ok("ℹ tests 3\nℹ pass 3\nℹ fail 0\n")),
    boot: async () => ({ ok: true, detail: "it started" }),
  });
  const saved = { setting: process.env.IMPEX_SELFCHECK_PROBE, key: process.env.SELFCHECK_PROBE_API_KEY };
  process.env.IMPEX_SELFCHECK_PROBE = "full";
  process.env.SELFCHECK_PROBE_API_KEY = "not-a-real-key";
  try {
    for (const name of ["self_check", "ui_check"]) await (list.find((t) => t.name === name) as Tool<any>).run({}, ctx()); // eslint-disable-line @typescript-eslint/no-explicit-any
  } finally {
    if (saved.setting === undefined) delete process.env.IMPEX_SELFCHECK_PROBE; else process.env.IMPEX_SELFCHECK_PROBE = saved.setting;
    if (saved.key === undefined) delete process.env.SELFCHECK_PROBE_API_KEY; else process.env.SELFCHECK_PROBE_API_KEY = saved.key;
  }
  assert.equal(seen.length, 3); // typecheck, tests, the app's page test
  for (const env of seen) {
    assert.ok(env && typeof env === "object", "every run gets its own environment");
    assert.equal(env.IMPEX_SELFCHECK_PROBE, undefined, "IMPEX's settings stay out (the tests that start the app read them)");
    assert.equal(env.SELFCHECK_PROBE_API_KEY, undefined, "keys stay out");
    if (process.env.PATH !== undefined) assert.ok(Object.keys(env).some((k) => k.toUpperCase() === "PATH"), "the PATH stays (Path on Windows)");
  }
});

test("restart: the marker, the clean environment, and a kept copy of the restart helper", () => {
  const data = tmp("impex-data-");
  assert.equal(takeMarker(data), undefined);
  writeMarker(data, { note: "new button", at: "2026-11-15T12:00:00.000Z" });
  assert.deepEqual(takeMarker(data), { note: "new button", at: "2026-11-15T12:00:00.000Z" });
  assert.equal(takeMarker(data), undefined); // read once
  LOADED_FROM_FILES.add("IMPEX_TEST_FROM_ENV_FILE");
  const env = cleanEnv({ PATH: "x", IMPEX_TEST_FROM_ENV_FILE: "secret", IMPEX_RELAUNCH: "{}", EMPTY: undefined });
  LOADED_FROM_FILES.delete("IMPEX_TEST_FROM_ENV_FILE");
  assert.deepEqual(env, { PATH: "x" }); // what .env gave is read afresh by the successor
  const helper = installHelper(path.resolve(import.meta.dirname, "../.."), data)!;
  assert.ok(fs.existsSync(helper) && fs.existsSync(path.join(path.dirname(helper), "..", "self", "journal.ts")));
  assert.match(fs.readFileSync(helper, "utf8"), /restoreSet/);
});

// The code tools come with PC control on Windows and with server control on Linux (src/app.ts), so both run here; until
// 2026-12-09 (E-171) these two ran on Windows only, and Linux CI never checked the self-edit switch.
const CODE_TOOLS_HERE = process.platform === "win32" || process.platform === "linux" ? false : "the code tools need Windows or Linux";

test("in the app: coding requests load the code tools and the engineering prompt; self-edit loads both groups", { skip: CODE_TOOLS_HERE }, async () => {
  const self = tmp("impex-self-");
  const file = write(self, "src/hello.ts", "export const hello = 'hi';\n");
  const { app, groq, gemini } = testApp(
    {
      groq: [
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "read_code", input: { path: file } }] },
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p", name: "update_plan", input: { steps: [{ title: "Change the greeting", status: "done", note: "ok" }] } }] }, // plan before building
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "c2", name: "edit_code", input: { path: file, old_text: "'hi'", new_text: "'hello'" } }] },
        // Changed code is done only after a passing check (ADR-0094): without this step the code gate sends the model back,
        // the script has no answer for it and the router falls to Gemini (E-60).
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "c3", name: "run_checks", input: { path: self } }] },
        { reply: "Changed the greeting in src/hello.ts line 1." },
      ],
      gemini: [{ reply: '{"skill": null}' }], // the reflection after a three-step task (self-improvement is on) goes to the first free model
    },
    { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" },
    { selfRoot: self, pcExec: async () => ok(), git: async () => ok(), selfRun: async () => ok(), selfBoot: async () => ({ ok: true, detail: "ok" }) },
  );
  const groups = app.tools.groups();
  assert.deepEqual(groups.find((g) => g.name === "code")!.tools, ["github_search", "github_read", "install_repo", "download_file", "code_search", "code_outline", "read_code", "edit_code", "write_code", "run_checks", "shell", "git", "project_memory", "process_start", "process_output", "process_stop", "process_list", "ultracode"]); // background processes (ADR-0095); the Ultra code team comes with the code tools (ADR-0081)
  assert.deepEqual(groups.find((g) => g.name === "self")!.tools, ["self_info", "self_check", "ui_check", "self_restart", "self_undo", "self_checkpoints", "self_restore"]);
  assert.deepEqual(groupsFor("fix the bug in my python script", groups), ["code"]);
  assert.deepEqual(groupsFor("add a dark mode button to yourself", groups).sort(), ["code", "self"]);
  assert.deepEqual(groupsFor("what's the weather tomorrow", groups).includes("code"), false);
  const asked: string[] = [];
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "change your own code so hello says hello", { approve: async (r) => (asked.push(r.tool), true) });
  assert.equal(reply.text, "Changed the greeting in src/hello.ts line 1.");
  assert.equal(fs.readFileSync(file, "utf8"), "export const hello = 'hello';\n");
  assert.deepEqual(asked, ["edit_code"]); // reading its own code is free; changing it asks Michael
  assert.deepEqual(app.self!.journal.pending(), ["src/hello.ts"]); // and the old file is kept for undo
  const system = groq.calls[0]!.system;
  assert.ok(system.includes(CODING_PROMPT) && system.includes(SELF_CODE_PROMPT));
  assert.ok(groq.calls[0]!.tools!.some((t) => t.name === "edit_code") && groq.calls[0]!.tools!.some((t) => t.name === "self_check"));
  assert.equal(app.recentTasks(1)[0]!.tainted, undefined); // its own source is trusted text
  assert.deepEqual(app.recentTasks(1)[0]!.models, ["groq/openai/gpt-oss-120b"]); // the task itself never fell back
  assert.ok(gemini.calls.length <= 1 && gemini.calls.every((c) => c.system.startsWith("You review a task"))); // only the reflection
  assert.equal(app.busy(), false);
  // Coding skills come with self-improvement.
  for (const name of ["fix-a-bug", "build-a-feature", "change-my-own-code", "review-code", "learn-a-codebase"]) assert.ok(app.skills.get(name), name);
  assert.ok(SEED_SKILLS.length >= 27);
  app.close();
});

test("without self-improvement the code tools leave IMPEX's own source alone", { skip: CODE_TOOLS_HERE }, async () => {
  const self = tmp("impex-self-");
  const file = write(self, "src/hello.ts", "export const hello = 'hi';\n");
  const { app } = testApp({}, { IMPEX_PC_CONTROL: "on" }, { selfRoot: self, pcExec: async () => ok() });
  assert.equal(app.tools.get("self_check"), undefined);
  assert.equal(app.self, undefined);
  const r = await app.tools.execute({ id: "1", name: "edit_code", input: { path: file, old_text: "'hi'", new_text: "'yo'" } }, ctx());
  assert.equal(r.isError, true);
  assert.match(r.text, /Changing IMPEX's own code is switched off/);
  assert.equal(fs.readFileSync(file, "utf8"), "export const hello = 'hi';\n");
  app.close();
});

test("project memory stays with the project and coding tasks prefer the coding models (ADR-0033)", async () => {
  const root = tmp();
  const t = tools({ workspace: root });
  assert.match(await t.run("project_memory", { path: root }), /No engineering notes/);
  assert.match(await t.run("project_memory", { path: root, note: "Tests run with   npm test; the parser bug was an off-by-one in tokens()." }), /Noted in/);
  assert.match(await t.run("project_memory", { path: root }), /- \d{4}-\d{2}-\d{2}: Tests run with npm test; the parser bug was an off-by-one in tokens\(\)\./);
  assert.equal(t.get("project_memory").riskFor!({ path: root }), "read_only");
  assert.equal(t.get("project_memory").riskFor!({ path: root, note: "abc" }), "reversible");
  write(root, "package.json", "{}");
  assert.deepEqual(checkCommand(root, "audit", undefined), { command: "npm audit --omit=dev" });
  const { CODE_FAMILIES } = await import("../../src/models/router.ts");
  for (const id of ["qwen3-coder-480b", "codestral-latest", "openai/gpt-oss-120b", "DeepSeek-V4-Flash-0731"]) assert.ok(CODE_FAMILIES.test(id), id);
  for (const id of ["openai/gpt-oss-20b", "gemini-3.8-flash", "qwen/qwen3.8-27b"]) assert.equal(CODE_FAMILIES.test(id), false, id);
});

test("programs IMPEX starts never see its keys, and checkpoints can be listed and restored (ADR-0035)", async () => {
  const { childEnv } = await import("../../src/tools/builtin/pc.ts"), { GIT_WALL } = await import("../../src/shared/child-env.ts");
  const env = childEnv({ PATH: "p", GROQ_API_KEY: "k", TELEGRAM_BOT_TOKEN: "t", IMPEX_API_PORT: "1", FROM_FILE: "x", HOME: "h" }, new Set(["FROM_FILE"]));
  assert.deepEqual(env, { PATH: "p", HOME: "h", ...GIT_WALL }); // and git's own no to a push into IMPEX's repository (E-2091)
  const { checkpoint, listCheckpoints, restoreCheckpoint } = await import("../../src/self/checkpoint.ts");
  const { spawnSync } = await import("node:child_process");
  const repo = tmp("impex-git-");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  write(repo, "src/a.ts", "one\n");
  const first = checkpoint(repo, "first", () => Date.UTC(2026, 10, 16, 1))!;
  write(repo, "src/a.ts", "two\n");
  assert.deepEqual(listCheckpoints(repo).map((c) => c.label), ["first"]);
  const r = restoreCheckpoint(repo, first, () => Date.UTC(2026, 10, 16, 2));
  assert.equal(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8").replace(/\r\n/g, "\n"), "one\n"); // git may write Windows line endings
  assert.ok(r.saved);
  assert.equal(listCheckpoints(repo).length, 2);
  assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout.includes("src/"), true); // the branch was never touched
});

test("git: commands that discard everyone's uncommitted work are refused; naming your own files is fine", () => {
  for (const a of ["checkout .", "checkout -- .", "restore .", "restore --staged --worktree .", "checkout -- src", "reset --hard", "reset --hard HEAD~1", "clean -fd", "stash", "stash push -m x", "stash drop", "checkout -f main"]) assert.ok(gitDiscards(splitArgs(a)), a);
  for (const a of ["checkout src/chat/hub.ts", "restore src/a.ts test/b.test.ts", "checkout -b feature", "reset HEAD src/a.ts", "stash list", "stash pop", "status", "commit -m x"]) assert.equal(gitDiscards(splitArgs(a)), undefined, a);
});

test("a failed ui_check is a failed step, not a success with FAILED in its text (audit B-15)", async () => {
  const root = tmp("impex-self-");
  write(root, "src/a.ts", "export const a = 1;\n");
  const journal = createJournal(root, path.join(tmp("impex-data-"), "self-backups"));
  const list = selfTools({ root, journal, run: async () => ({ stdout: "not ok 1 - the \"Connectors\" button: clicking it does nothing\n", stderr: "", code: 1 }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await (list.find((t) => t.name === "ui_check") as Tool<any>).run({}, ctx());
  assert.equal(typeof result, "object");
  assert.equal((result as { failed?: boolean }).failed, true);
  assert.match((result as { text: string }).text, /^FAILED/);
});

test("a checkpoint still works when the folder holds a nested git repository with no commit (audit B-21)", async () => {
  const { checkpoint, listCheckpoints } = await import("../../src/self/checkpoint.ts");
  const { spawnSync } = await import("node:child_process");
  const repo = tmp("impex-git-");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  write(repo, "src/a.ts", "one\n");
  const nested = path.join(repo, "Third Party Tool");
  fs.mkdirSync(nested);
  spawnSync("git", ["init", "-q"], { cwd: nested });
  fs.writeFileSync(path.join(nested, "x.js"), "x");
  const name = checkpoint(repo, "with a nested repo", () => Date.UTC(2026, 10, 16, 2));
  assert.ok(name);
  assert.equal(listCheckpoints(repo).length, 1);
  const files = spawnSync("git", ["ls-tree", "-r", "--name-only", `refs/impex/checkpoints/${name}`], { cwd: repo, encoding: "utf8" }).stdout;
  assert.match(files, /src\/a\.ts/);
});
