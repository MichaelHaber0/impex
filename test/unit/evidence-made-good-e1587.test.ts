// The rerun of the coding tasks on 2026-12-23 (docs/evals/coding-live-2026-12-22.md): the program was right in all 12 hidden
// checks and its tests passed, yet the task was called incomplete because of three calls that had changed nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTask, type StepRecord, type TaskOptions } from "../../src/brain/agent.ts";
import { taskEvidence, unsettledActions } from "../../src/brain/evidence.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const step = (tool: string, input: unknown, s: Partial<StepRecord> = {}): StepRecord => ({ tool, input, ok: true, output: "exit code 0", latencyMs: 0, risk: "reversible", ...s });
const failed = (tool: string, input: unknown, output: string, s: Partial<StepRecord> = {}) => step(tool, input, { ok: false, output, ...s });
const sh = (command: string, s: Partial<StepRecord> = {}) => step("shell", { command }, { risk: "consequential", ...s });

/** Runs a task whose model answers with these calls, one by one, on the real code tools in a fresh folder. */
async function run(calls: (dir: string) => Array<[string, unknown]>): Promise<{ steps: StepRecord[]; status: string; text: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e1587-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const ws = path.join(dir, "workspace");
  fs.mkdirSync(ws);
  const script: FakeStep[] = [...calls(ws).map(([name, input], i): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `t${i}`, name, input }] })), { reply: "Wrote the notes." }];
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([new FakeProvider("groq", script)]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const opts: TaskOptions = {
    router, tools: createToolRegistry(codeTools({ workspace: ws })), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 12, maxTimeMs: 20_000, maxCostUsd: 1 }, autonomy: "full",
  };
  const r = await runTask(opts, [], "Write two notes files");
  return { steps: r.record.steps, status: r.record.status, text: r.text };
}

test("E-1587: a call the agent itself refuses for its input is recorded as one that did nothing", async () => {
  const r = await run((ws) => [
    ["update_plan", { steps: [{ title: "Write the notes", status: "in_progress" }] }],
    ["write_code", { content: "one" }], // no path
    ["write_code", { path: path.join(ws, "a.md"), content: "one" }],
    ["update_plan", { steps: [{ title: "Write the notes", status: "done", note: "wrote a.md" }] }],
  ]);
  const [bad, good] = r.steps.filter((s) => s.tool === "write_code");
  assert.deepEqual([bad!.ok, bad!.rejected, bad!.errorClass], [false, true, "invalid"], bad!.output);
  assert.equal(good!.ok, true, good!.output);
  assert.equal(r.status, "done", r.text);
  assert.doesNotMatch(r.text, /write_code failed/);
});

test("E-1587: a change held back until there is a plan is no change left undone, wherever the plan then puts it", async () => {
  const r = await run((ws) => [
    ["write_code", { path: path.join(ws, "notes.md"), content: "one" }], // "plan before you build"
    ["update_plan", { steps: [{ title: "Write the notes", status: "in_progress" }] }],
    ["write_code", { path: path.join(ws, "docs", "one.md"), content: "one" }],
    ["update_plan", { steps: [{ title: "Write the notes", status: "done", note: "wrote docs/one.md" }] }],
  ]);
  assert.match(r.steps[0]!.output, /^Not run yet: plan before you build/);
  assert.equal(r.steps[0]!.rejected, true);
  assert.equal(r.status, "done", r.text);
});

test("E-1587: a refused call that nothing put right is still said", async () => {
  const r = await run((ws) => [
    ["update_plan", { steps: [{ title: "Write the notes", status: "in_progress" }] }],
    ["write_code", { path: path.join(ws, "a.md"), content: "one" }],
    ["write_code", { content: "two" }], // no path, and never sent again
    ["update_plan", { steps: [{ title: "Write the notes", status: "done", note: "wrote a.md" }] }],
  ]);
  assert.equal(r.status, "incomplete");
  assert.match(r.text, /write_code failed/);
});

/** `<<` starts a text in bash, `@'` one in PowerShell; the other shell cannot run such a line at all. */
const runsHere = (command: string): boolean => !(process.platform === "win32" ? /<<|\(false\)/ : /@['"]\n/).test(command);

test("E-1588: a file that a file tool could not write, and a command then wrote, is written", () => {
  const file = "/home/u/workspace/logstat/test/cli.test.js";
  const exists = failed("write_code", { path: file, content: "new" }, `Tool write_code failed: ${file} already exists. Change it with edit_code, or pass overwrite: true to replace all of it.`);
  const wrote = [
    `cat > ${file} << 'TEST'\nconst test = require('node:test');\nTEST`,
    "cd /home/u/workspace/logstat && cat > test/cli.test.js <<'EOF'\nx\nEOF\nnode --test 2>&1 | tail -5",
    `echo "x" >> "${file}"`,
    "cd /home/u/workspace/logstat; echo x > test/cli.test.js",
    `printf 'x' | tee ${file}`,
    `sed -i 's/a/b/' ${file}`,
    "cp /home/u/workspace/draft.js /home/u/workspace/logstat/test/cli.test.js",
    "mv draft.js logstat/test/cli.test.js",
    `Set-Content -Path ${file} -Value $text`,
    `$text | Out-File ${file} -Encoding utf8`,
    `echo x>${file}`,
    `mkdir -p /home/u/workspace/logstat/test && cat > ${file} <<'EOF'\nx\nEOF\nnode --test ${file} 2>&1 | tail -5 || true`,
    `cp -t /home/u/workspace/logstat/test drafts/cli.test.js`,
    `perl -pi -e 's/a/b/' ${file}`,
    `@'\nit's x\n'@ | Set-Content ${file}`,
    `Set-Content ${file} @"\nx > y.js\n"@; node --test ${file}`,
  ];
  for (const command of wrote.filter(runsHere)) assert.deepEqual(unsettledActions([exists, sh(command)]), [], command);
  assert.deepEqual(unsettledActions([exists, step("run_command", { command: wrote[2] }, { risk: "consequential" })]), [], "run_command too");
  // An edit whose text was not found, and a write outside the code tools, are the same kind of failure.
  assert.deepEqual(unsettledActions([failed("edit_code", { path: file, old_text: "a", new_text: "b" }, "Tool edit_code failed: old_text was not found"), sh(wrote[4]!)]), []);
  assert.deepEqual(unsettledActions([failed("write_file", { path: file, content: "a" }, "Tool write_file failed: EBUSY"), sh(wrote[2]!)]), []);
});

test("E-1588: a command that did not write that very file settles nothing", () => {
  const file = "/home/u/workspace/logstat/test/cli.test.js";
  const exists = failed("write_code", { path: file, content: "new" }, `Tool write_code failed: ${file} already exists.`);
  const others = [
    `cat ${file}`, `cat ${file} > /home/u/copy.js`, `node --test ${file} 2>&1 | tail -5`, `node ${file} 2>/dev/null`,
    "cat > /home/u/workspace/logstat/cli.js <<'EOF'\nx\nEOF", `cp ${file} /home/u/backup.js`, `mv ${file} /home/u/old.js`, `rm ${file}`, `sed -n '1,20p' ${file}`,
    `cat > /home/u/notes.md <<'EOF'\nthen run: cat > ${file}\nEOF`, `echo "cat > ${file}"`, `# cat > ${file}`,
    `(cd /home/u/workspace/logstat/test && ls); cat > cli.test.js <<'EOF'\nx\nEOF`, `cd "$SOMEWHERE" && cat > cli.test.js <<'EOF'\nx\nEOF`, `test -d /home/u/x && cd /home/u/workspace/logstat/test; cat > cli.test.js <<'EOF'\nx\nEOF`,
    `test -f ${file} || echo x > ${file}`, `test -f /home/u/x && echo x > ${file}; echo done`, `if [ -d x ]; then echo x > ${file}; fi`, `(false) && { echo x > ${file}; }; true`,
    `@'\nthen run: Set-Content ${file}\n'@ | Set-Content /home/u/notes.md`, `perl -MList::Util=sum -ne 'print' ${file}`, `cat < ${file} > /dev/null`, `node ${file} 2>>${file}.log`,
  ];
  for (const command of others.filter(runsHere)) assert.equal(unsettledActions([exists, sh(command)]).length, 1, command);
  const write = `echo x > ${file}`;
  assert.deepEqual(unsettledActions([exists, sh(write, { ok: false, output: "exit code 1" })]).map((u) => u.tool), ["write_code", "shell"], "a command that failed");
  assert.equal(unsettledActions([exists, sh("cd /home/u/workspace/logstat/test && echo x > cli.test.js; ls", { output: "exit code 0\nsh: 1: cd: can't cd to /home/u/workspace/logstat/test: No such file or directory" })]).length, 1, "it says that it failed");
  assert.equal(unsettledActions([sh(write), exists]).length, 1, "a command before it");
  assert.equal(unsettledActions([{ ...exists, denied: true }, sh(write)])[0]?.state, "refused", "a change that was not allowed stays refused");
  assert.equal(unsettledActions([{ ...exists, unknown: true }, sh(write)])[0]?.state, "unknown", "one that may have happened stays");
  assert.equal(unsettledActions([failed("email_draft", { to: "a@x.test", path: file }, "Tool email_draft failed: no"), sh(write)]).length, 1, "only for a change of a file");
});

test("E-1588: an edit that asks for no change leaves nothing undone", () => {
  const same = failed("edit_code", { path: "a.js", old_text: "return 1;", new_text: "return 1;" }, "Tool edit_code failed: old_text and new_text are the same: nothing to change.");
  assert.deepEqual(unsettledActions([same]), []);
  assert.equal(taskEvidence([step("edit_code", { path: "README.md", old_text: "a", new_text: "b" }), same]).ok, true);
  assert.equal(unsettledActions([failed("edit_code", { path: "a.js", old_text: "return 1;", new_text: "return 2;" }, "Tool edit_code failed: old_text was not found in a.js.")]).length, 1);
});

test("E-1642: a command that only looks at something leaves nothing undone when it fails", () => {
  const file = "/home/u/workspace/orders.csv";
  const looks = [
    "ls -la; echo '---'; cat orders.csv 2>/dev/null || find . -name 'orders.csv'", `cat ${file}`, `cd /home/u/workspace && grep -rn "TODO" . | head -20`, `sed -n '1,40p' ${file}`, `head -c 200 ${file} > /dev/null 2>&1`,
    `Get-ChildItem -Path C:\\ws -Recurse | Select-Object -First 5`, `Get-Content ${file} -TotalCount 20 2>$null`, `test -f ${file} && wc -l ${file}`, "find / -name orders.csv",
  ];
  for (const command of looks) {
    assert.deepEqual(unsettledActions([sh(command, { ok: false, output: "exit code 1" })]), [], command);
    assert.deepEqual(unsettledActions([step("run_command", { command }, { ok: false, risk: "consequential", unknown: true, output: "timed out after 60s" })]), [], `${command} (timed out)`);
  }
  assert.deepEqual(unsettledActions([step("workspace_run", { workspace: "default", entry: "find", args: [".", "-name", "orders.csv"] }, { ok: false, rejected: true, risk: "reversible", output: "Invalid input for workspace_run: workspace" })]), []);
});

test("E-1642: a failed command that would have changed or started something is still said, and so is a refused look", () => {
  const does = [
    "rm -rf build", "node report.js", "npm install", "cat a.csv > b.csv", "cat a.csv | tee b.csv", "find . -name '*.tmp' -delete", "find . -name '*.js' -exec rm {} +", "sort -o a.txt a.txt", "sed -i 's/a/b/' a.txt", "sed -n 'w out.txt' a.txt", "echo $(rm a.txt)", "cat `rm a.txt`",
    "ls && node send.js", "if [ -f a ]; then rm a; fi", "cd /tmp", "echo done", "Get-Content a.txt | Set-Content b.txt", "Get-ChildItem | ForEach-Object { Remove-Item $_ }", "Get-ChildItem | Remove-Item", "awk '{print > \"b\"}' a", "tree -o out.txt", "cat a | sh", "X=1 ls | xargs rm",
  ];
  for (const command of does) assert.equal(unsettledActions([sh(command, { ok: false, output: "exit code 1" })]).length, 1, command);
  assert.equal(unsettledActions([sh("cat .env", { ok: false, denied: true, output: "Denied: secrets" })])[0]?.state, "refused");
  assert.equal(unsettledActions([sh("cat .env", { ok: false, approved: false, denied: true, output: "Denied" })])[0]?.state, "declined");
  assert.equal(unsettledActions([step("workspace_run", { workspace: "w-1", entry: "report.js" }, { ok: false, rejected: true, risk: "reversible", output: "Invalid input for workspace_run" })]).length, 1);
});
