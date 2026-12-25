// The rerun of the coding tasks on 2026-12-23 (docs/evals/coding-live-2026-12-22.md): the program was right in all 12 hidden
// checks and its tests passed, yet the task was called incomplete because of three calls that had changed nothing. E-1643:
// the first repair went by the words of later commands, and an independent review found failed work called done with it (a
// second file for a first that was never written, `ls` for a `tar` that failed). What a file holds and what a command did decide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTask, type StepRecord, type TaskOptions } from "../../src/brain/agent.ts";
import { doings, kindOf, onlyShows } from "../../src/brain/command-kind.ts";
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
async function run(calls: (dir: string) => Array<[string, unknown]>, files: Record<string, string> = {}): Promise<{ steps: StepRecord[]; status: string; text: string; told: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e1587-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const ws = path.join(dir, "workspace");
  fs.mkdirSync(ws);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(ws, name), text);
  const script: FakeStep[] = [...calls(ws).map(([name, input], i): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `t${i}`, name, input }] })), { reply: "Wrote the notes." }];
  const fake = new FakeProvider("groq", script);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([fake]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const opts: TaskOptions = {
    router, tools: createToolRegistry(codeTools({ workspace: ws })), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 12, maxTimeMs: 20_000, maxCostUsd: 1 }, autonomy: "full",
  };
  const r = await runTask(opts, [], "Write two notes files");
  return { steps: r.record.steps, status: r.record.status, text: r.text, told: fake.calls.at(-1)!.messages.map((m) => (m.role === "tool" ? m.text : "")).filter(Boolean).at(-1) ?? "" }; // told: the answer to the last call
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

test("E-1643: a second file does not stand for the first that was never written", async () => {
  const start: [string, unknown] = ["update_plan", { steps: [{ title: "Write the notes", status: "in_progress" }] }], end: [string, unknown] = ["update_plan", { steps: [{ title: "Write the notes", status: "done", note: "wrote them" }] }];
  // Refused before the plan was there, then only the other file was written.
  const lost = await run((ws) => [["write_code", { path: path.join(ws, "first.md"), content: "# First\nabout apples" }], start, ["write_code", { path: path.join(ws, "second.md"), content: "# Second\nabout pears" }], end]);
  assert.equal(lost.status, "incomplete", lost.text);
  // The same text under another name, or the same file with another text: that is the first one.
  for (const then of [["other.md", "# First\nabout apples"], ["first.txt", "about plums"]] as const) {
    const made = await run((ws) => [["write_code", { path: path.join(ws, "first.md"), content: "# First\nabout apples" }], start, ["write_code", { path: path.join(ws, then[0]), content: then[1] }], end]);
    assert.equal(made.status, "done", made.text);
  }
  const refused = failed("create_artifact", { title: "Offer for Rosa", content: "line one\nline two" }, "Invalid input for create_artifact", { rejected: true });
  assert.equal(unsettledActions([refused, step("create_artifact", { file: "agenda.md", title: "Agenda", content: "nine\nten" })]).length, 1);
  assert.deepEqual(unsettledActions([refused, step("workspace_write", { path: "offer.md", content: "line one\nline two\nline three" })]), []);
  assert.equal(unsettledActions([failed("email_draft", { to: "a@x.test", body: "Hi" }, "Invalid input", { rejected: true }), step("email_draft", { to: "b@x.test", subject: "S", body: "Hi" })]).length, 1);
});

test("E-1643: another file of the same project does not stand for the first either, nor another edit for one without its path", () => {
  const workspace = "w-aaaaaaaaaaaa", refused = (tool: string, input: object) => failed(tool, { workspace, ...input }, `Invalid input for ${tool}`, { rejected: true });
  const open = (first: ReturnType<typeof failed>, tool: string, input: object) => unsettledActions([first, step(tool, { workspace, ...input })]).length;
  assert.equal(open(refused("workspace_write", { path: "a.md" }), "workspace_write", { path: "b.md", content: "about pears" }), 1); // its text was missing
  assert.equal(open(refused("workspace_make", { path: "prices.xlsx" }), "workspace_make", { path: "costs.xlsx", table: { columns: ["cost"], rows: [[1]] } }), 1);
  assert.equal(open(refused("workspace_write", { path: "a.md" }), "workspace_write", { path: "a.md", content: "about apples" }), 0);
  // An edit without its path (E-1795) is made by one that leaves the same text, whether it names less of the line or more.
  const edit = refused("workspace_edit", { find: "Square,2.9%", replace: "Square,3.3%" });
  for (const [find, replace] of [["Square,2.9%", "Square,3.3%"], ["2.9%", "3.3%"], ["Square,2.9%,yes", "Square,3.3%,yes"]]) assert.equal(open(edit, "workspace_edit", { path: "data.csv", find, replace }), 0, find);
  for (const [find, replace] of [["Square", "Block"], ["2.9%", ""], ["Stripe,2.9%", "Stripe,3.1%"]]) assert.equal(open(edit, "workspace_edit", { path: "data.csv", find, replace }), 1, find);
});

/** One line of the shell of this computer that puts a text into a file. */
const put = (text: string, file: string) => (process.platform === "win32" ? `Set-Content -Path '${file}' -Value '${text}'` : `printf '%s\\n' '${text}' > '${file}'`);

test("E-1588, E-1643: a file that a file tool could not write is written once it holds the text, whoever wrote it", async () => {
  const words = "apples pears plums quinces cherries", start: [string, unknown] = ["update_plan", { steps: [{ title: "Write the notes", status: "in_progress" }] }], end: [string, unknown] = ["update_plan", { steps: [{ title: "Write the notes", status: "done", note: "wrote notes.md" }] }];
  const old = { "notes.md": "old text\n", "old.md": "old text\n" };
  const go = async (then: (ws: string) => Array<[string, unknown]>, first: (ws: string) => [string, unknown] = (ws) => ["write_code", { path: path.join(ws, "notes.md"), content: `${words}\n` }]) => {
    const r = await run((ws) => [start, first(ws), ...then(ws), end], old);
    assert.equal(r.steps.find((s) => /^(?:write|edit)_code$/.test(s.tool))!.ok, false);
    return r;
  };
  const edit = (from: string) => (ws: string): [string, unknown] => ["edit_code", { path: path.join(ws, "notes.md"), old_text: from, new_text: words }];
  const same = await go((ws) => [["shell", { command: put(words, path.join(ws, "notes.md")) }]]);
  assert.match(same.steps.find((s) => s.tool === "write_code")!.output, /already exists/);
  assert.equal(same.status, "done", same.text);
  assert.equal((await go((ws) => [["shell", { command: put(`${words} figs`, path.join(ws, "notes.md")) }]])).status, "done", "its text, a little changed");
  assert.equal((await go((ws) => [["shell", { command: put(words, path.join(ws, "notes.md")) }]], edit("text that is not there"))).status, "done", "an edit whose old text was not found");
  // A command that says it writes that file, and a file that still lacks the text.
  const copy = (ws: string, from: string, to: string) => `cp '${path.join(ws, from)}' '${path.join(ws, to)}'`; // PowerShell has cp too
  for (const [then, first] of [
    [(ws: string) => copy(ws, "notes.md", "backup.md")], [(ws: string) => copy(ws, "old.md", "notes.md")], [(ws: string) => put("something else", path.join(ws, "notes.md"))], [(ws: string) => put(words, path.join(ws, "other.md"))],
    [(ws: string) => copy(ws, "old.md", "notes.md"), edit("text that is not there")],
    ...(process.platform === "win32" ? [] : [[(ws: string) => `sed -i 's/nothing like it/${words}/' '${path.join(ws, "notes.md")}'`], [(ws: string) => `echo "cat > '${path.join(ws, "notes.md")}' ${words}"`]] as const),
  ] as Array<[(ws: string) => string, ((ws: string) => [string, unknown])?]>) {
    const r = await go((ws) => [["shell", { command: then(ws) }]], first);
    assert.equal(r.steps.find((s) => s.tool === "shell")!.ok, true, r.steps.map((s) => s.output).join("\n"));
    assert.equal(r.status, "incomplete", JSON.stringify(r.steps.find((s) => s.tool === "shell")!.input));
    assert.match(r.text, /(?:write|edit)_code failed/);
  }
  // Written and then lost again: the last state counts.
  assert.equal((await go((ws) => [["shell", { command: put(words, path.join(ws, "notes.md")) }], ["shell", { command: copy(ws, "old.md", "notes.md") }]])).status, "incomplete");
});

test("E-1588: a plan step that names the edit is not held back once the file holds the change", async () => {
  const title = "Correct notes.md with edit_code", closed = async (text: string) => (await run((ws) => [
    ["update_plan", { steps: [{ title, status: "in_progress" }] }],
    ["edit_code", { path: path.join(ws, "notes.md"), old_text: "text that is not there", new_text: "apples pears plums" }],
    ["shell", { command: put(text, path.join(ws, "notes.md")) }],
    ["update_plan", { steps: [{ title, status: "done", note: "it is in the file" }] }],
  ], { "notes.md": "old text\n" })).told;
  assert.match(await closed("something else"), /Step 1 stays in progress: the newest result of edit_code is a failure/);
  assert.doesNotMatch(await closed("apples pears plums"), /stays in progress/);
});

test("E-1993: a file that never ends or that nobody writes to does not hold up the look at a failed call", { skip: process.platform !== "linux" }, () => {
  const pipe = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "e1993-")), "a.ts");
  execFileSync("mkfifo", [pipe]);
  // In a program of its own: before the fix the first took all memory and the second stood still.
  const look = `const { createFailedChanges } = await import(${JSON.stringify(new URL("../../src/brain/made-good.ts", import.meta.url).href)});
    const step = { tool: "write_code", ok: false, output: "refused", input: { path: process.argv[1], content: "hello world" } };
    const changes = createFailedChanges(); changes.add(step); changes.settle(); console.log(step.madeGood === true);`;
  for (const file of ["/dev/zero", pipe]) assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", look, file], { encoding: "utf8", timeout: 20_000 }).trim(), "false", file);
});

test("E-1588: an edit that asks for no change leaves nothing undone, when the file was changed otherwise", () => {
  const same = failed("edit_code", { path: "a.js", old_text: "return 1;", new_text: "return 1;" }, "Tool edit_code failed: old_text and new_text are the same: nothing to change.");
  const other = step("edit_code", { path: "/w/a.js", old_text: "a", new_text: "b" });
  assert.deepEqual(unsettledActions([other, same]), []);
  assert.equal(taskEvidence([step("edit_code", { path: "README.md", old_text: "a", new_text: "b" }), { ...same, input: { ...same.input as object, path: "README.md" } }]).ok, true);
  assert.equal(unsettledActions([same]).length, 1, "it wanted a change, and none was ever made");
  assert.equal(unsettledActions([failed("edit_code", { path: "a.js", old_text: "return 1;", new_text: "return 2;" }, "Tool edit_code failed: old_text was not found in a.js.")]).length, 1);
});

const no = { ok: false, output: "exit code 1" };
const seen = [step("edit_code", { path: "README.md", old_text: "a", new_text: "b" }), sh("node report.js"), sh("ls"), step("read_code", { path: "/home/u/workspace/orders.csv" }, { risk: "read_only", output: "id,name" })];

test("E-1642: a command that only looks leaves nothing undone when it fails and something else then worked", () => {
  const file = "/home/u/workspace/orders.csv";
  const looks = [
    "ls -la; echo '---'; cat orders.csv 2>/dev/null || find . -name 'orders.csv'", `cat ${file}`, `sed -n '1,40p' ${file}`, `head -c 200 ${file} > /dev/null 2>&1`, "git log --oneline -5", "node --version",
    `Get-ChildItem -Path C:\\ws -Recurse | Select-Object -First 5; cat ${file}`, `Get-Content ${file} -TotalCount 20 2>$null`, `cd /home/u/workspace && cat orders.csv | cut -d, -f1 | sort -u`,
  ];
  for (const command of looks) {
    assert.equal(kindOf(command).kind, "look", command);
    for (const input of [no, { ok: false, unknown: true, output: "timed out after 60s" }]) {
      for (const then of seen.slice(0, 3)) assert.deepEqual(unsettledActions([sh(command, input), then]), [], `${command}, then ${then.tool}`);
      // It was the last word: what was to be found out is not known.
      for (const after of [[], [sh("cd /home/u"), sh("echo done")], [step("read_code", { path: "/home/u/workspace/other.md" }, { risk: "read_only" })]]) assert.equal(unsettledActions([sh(command, input), ...after]).length, 1, command);
    }
  }
  assert.deepEqual(unsettledActions([sh(`cat ${file}`, no), seen[3]!]), [], "read with a reading tool");
  assert.equal(unsettledActions([sh("cat other.csv", no), seen[3]!]).length, 1, "another file");
  // A search that found nothing has its answer.
  for (const command of [`cd /home/u/workspace && grep -rn "TODO" . | head -20`, 'grep -rn "TODO" src', "rg -n TODO", "ls src | grep TODO"]) {
    const over = unsettledActions([sh(command, no)]).length === 0;
    assert.equal(over, !/head/.test(command), command); // behind `head` the code is head's: something failed
    assert.equal(unsettledActions([sh(command, { ok: false, output: "exit code 1\nstderr:\ngrep: src: No such file or directory" })]).length, 1, command);
    assert.equal(unsettledActions([sh(command, { ok: false, output: "exit code 2" })]).length, 1, command);
  }
  assert.deepEqual(unsettledActions([step("workspace_run", { workspace: "default", entry: "find", args: [".", "-name", "orders.csv"] }, { ok: false, rejected: true, risk: "reversible", output: "Invalid input for workspace_run: workspace" }), sh("ls")]), []);
  assert.equal(unsettledActions([sh("cat .env", { ok: false, denied: true, output: "Denied: secrets" }), sh("ls -la")])[0]?.state, "refused");
  assert.equal(unsettledActions([sh("cat .env", { ok: false, approved: false, denied: true, output: "Denied" }), sh("ls -la")])[0]?.state, "declined");
});

test("E-1643: only a command that did something makes one that failed good", () => {
  const does = [
    "rm -rf build", "node report.js", "npm install", "cat a.csv > b.csv", "cat a.csv | tee b.csv", "find . -name '*.tmp' -delete", "find . -name '*.js' -exec rm {} +", "sort -o a.txt a.txt", "sed -i 's/a/b/' a.txt", "sed -n 'w out.txt' a.txt", "echo $(rm a.txt)", ...(process.platform === "win32" ? [] : ["cat `rm a.txt`"]), // a backtick runs nothing in PowerShell
    "ls && node send.js", "if [ -f a ]; then rm a; fi", "Get-Content a.txt | Set-Content b.txt", "Get-ChildItem | ForEach-Object { Remove-Item $_ }", "Get-ChildItem | Remove-Item", "awk '{print > \"b\"}' a", "tree -o out.txt", "cat a | sh", "X=1 ls | xargs rm", "tar czf out.tgz dist", "git push", "",
  ];
  for (const command of does) {
    if (command) assert.equal(kindOf(command).kind, "act", command);
    assert.equal(unsettledActions([sh(command, no)]).length, 1, command);
    // A look, an answer and mere talk do not make the archive that `tar` could not.
    assert.equal(unsettledActions([sh(command, no), sh("ls -la"), sh("test -f out.tgz"), sh("cd /tmp"), sh("echo done"), sh("cat package.json | head -3")]).length, 1, command);
    assert.equal(unsettledActions([sh(command, no), sh("node build.js")]).length, command === "git push" ? 1 : 0, command); // another way to the same end, as before; not for what others are to find
    assert.equal(unsettledActions([sh(command, no), sh("node build.js", no), sh("npm test 2>&1 | tail -3", { exits: { pipe: [1, 0] } })]).length, 3, command);
  }
  // To list an archive is not to make it.
  for (const command of ["tar -tzf out.tgz", "tar tf out.tgz", "tar --list -f out.tgz", "unzip -l out.zip", "zipinfo out.zip", "gzip -l a.gz", "7z l out.7z"]) {
    assert.equal(kindOf(command).kind, "look", command);
    for (const making of ["tar czf out.tgz dist", "zip -r out.zip dist", "7z a out.7z dist", "gzip a"]) assert.equal(unsettledActions([sh(making, no), sh(command)]).length, 1, `${making}, ${command}`);
  }
  for (const command of ["tar -czf out.tgz dist", "tar xzf t.tgz", "tar -xf out.tar", "tar -uf t.tar a", "unzip out.zip", "gzip a.txt", "7z x out.7z", "tar -cf list.tar t"]) assert.equal(kindOf(command).kind, "act", command);
  // An answer about the work: `test -f report.csv` failed, so the report is not there. Only the same question answered otherwise, or work, settles it.
  for (const command of ["test -f report.csv", "[ -s out.tgz ] && echo ok", "diff a.txt b.txt", "cmp a b", "grep -q total out.txt", "jq -e .ok r.json", "git diff --exit-code"]) {
    assert.equal(kindOf(command).kind, "check", command);
    assert.equal(unsettledActions([sh(command, no), sh("ls -la"), sh("cat report.csv")]).length, 1, command);
    assert.deepEqual(unsettledActions([sh(command, no), sh(command)]), [], command);
    assert.deepEqual(unsettledActions([sh(command, no), sh("node report.js")]), [], command);
  }
  for (const command of ["cd /tmp", "echo done", "cd web && echo in"]) assert.equal(kindOf(command).kind, "talk", command);
  // Passing tests show that a try of the tested code is over, not that something was built, packed or sent.
  const tests = [sh("npm test"), sh("node --test 2>&1 | tail -5", { exits: { pipe: [0, 0] } })];
  for (const t of tests) {
    for (const command of ["node src/cli.js sample.log", "npm install", "mkdir -p src", "sed -i 's/a/b/' src/a.js"]) assert.deepEqual(unsettledActions([sh(command, no), t]), [], command);
    for (const command of ["mv util.js lib/", "cp app.js dist/", "rm old.js", "git push", "tar czf out.tgz dist", "npm run build", "npm publish", "node src/cli.js && git push", "curl -d @a.json https://x.test"]) assert.equal(unsettledActions([sh(command, no), t]).length, 1, command);
  }
  // The other command tool: only when it did all of the same.
  const pc = (command: string) => step("run_command", { command }, { risk: "consequential" });
  assert.deepEqual(unsettledActions([sh("cd /w && tar czf out.tgz dist && ls -la out.tgz", no), pc("tar czf /w/out.tgz -C /w dist")]), []);
  assert.equal(unsettledActions([sh("tar czf out.tgz dist", no), pc("node build.js")]).length, 1);
  assert.equal(unsettledActions([sh("npm run build && tar czf out.tgz dist", no), pc("tar czf out.tgz dist")]).length, 1);
  assert.equal(unsettledActions([sh("git push", { ok: false, denied: true, output: "Denied" }), pc("git push")])[0]?.state, "refused", "what was not allowed is not done with another tool");
  assert.deepEqual(unsettledActions([step("shell", {}, { ok: false, rejected: true, risk: "consequential", output: "Invalid input for shell: command" }), pc("node build.js")]), [], "a call without a command");
  assert.deepEqual(doings("cd /w && CI=1 npm test && git push origin main | tee log.txt; ls"), ["npm test", "git push", "tee log.txt"]);
  assert.equal(unsettledActions([step("workspace_run", { workspace: "w-1", entry: "report.js" }, { ok: false, rejected: true, risk: "reversible", output: "Invalid input for workspace_run" }), sh("ls")]).length, 1);
});

test("E-1643: tests that failed are made good by tests that pass, by nothing else", () => {
  const red: Partial<StepRecord> = { ok: false, output: "exit code 1\nFAILED (failures=1)" };
  for (const failing of [sh("python3 -m unittest", red), sh("npm test 2>&1 | tail -20", { exits: { pipe: [1, 0] } }), sh("cd web && npx tsc --noEmit", red)]) {
    const wrote = sh("cat > calc.py <<'EOF'\nx = 1\nEOF");
    assert.equal(unsettledActions([wrote, failing, sh("mkdir -p tmp"), sh("node -e 'console.log(1)'"), sh("touch notes.txt")]).length, 1);
    assert.deepEqual(unsettledActions([wrote, failing, sh("python3 -m unittest")]), []);
  }
  // Also when the search behind them found nothing, whether or not the shell could say how they ended.
  for (const more of [{ exits: { pipe: [1, 1] } }, {}]) {
    const failing = sh("python3 -m unittest calc 2>&1 | grep -c OK", { ok: false, output: "exit code 1\n0", ...more });
    assert.equal(unsettledActions([failing, sh("awk -F, '{print $1}' data.csv > report.csv"), sh("node build.js")]).length, 1);
    assert.deepEqual(unsettledActions([failing, sh("python3 -m unittest calc")]), []);
  }
  assert.deepEqual(unsettledActions([sh("npm test 2>&1 | grep -i fail", { ok: false, output: "exit code 1", exits: { pipe: [0, 1] } })]), [], "none failed");
  // No test ran at all: a project without a test script, a Python without the module. Then the next try stands for it, as before.
  for (const output of ['exit code 1\nstderr:\nnpm error Missing script: "test"\nnpm error\nnpm error To see a list of scripts, run:', '\n> x@1.0.0 test\n> echo "Error: no test specified" && exit 1\n\nError: no test specified'.replace(/^/, "exit code 1\n"), "exit code 1\nstderr:\n/usr/bin/python3: No module named pytest"]) {
    const command = output.includes("pytest") ? "python3 -m pytest" : "npm test";
    assert.deepEqual(unsettledActions([sh(command, { ok: false, output }), sh("node build.js")]), [], output);
  }
});

test("E-1643: a command that failed is made good by what does the same: git's own tool, a file tool, or a command about the same thing", () => {
  const git = (args: string, s: Partial<StepRecord> = {}) => step("git", { args }, s);
  const no: Partial<StepRecord> = { ok: false, output: "exit code 1" };
  // Commits and pushes: only another one, by whichever tool.
  assert.deepEqual(unsettledActions([sh("git commit -m 'add notes'", no), git("add notes.md"), git('commit -m "add notes"')]), []);
  assert.deepEqual(unsettledActions([git("commit -m x", no), sh("git add -A && git commit -m x")]), []);
  for (const later of [git("add notes.md"), sh("node build.js"), sh("curl -o a.svg https://x.test/a.svg")]) assert.equal(unsettledActions([sh("git commit -m x", no), later]).length, 1);
  assert.equal(unsettledActions([git("push origin main", no), git("add notes.md"), git("commit -m x")]).length, 1);
  assert.deepEqual(unsettledActions([git("checkout -b fix", no), git("switch fix")]), []);
  assert.deepEqual(unsettledActions([sh("git add -A && git commit -m x", { ok: false, output: "exit code 1\nOn branch main\nnothing to commit, working tree clean" })]), []);
  assert.equal(unsettledActions([sh("git commit -m x", { ok: false, output: "exit code 1\nOn branch main\nUntracked files:\n\tnotes.md\nnothing added to commit but untracked files present" })]).length, 1);
  // A line that only changes a file: a file tool can do that too. A build or a deployment that names it is not that.
  const edit = step("edit_code", { path: "/w/settings.json", old_text: "3000", new_text: "8080" });
  for (const line of ["jq '.port=8080' setting.json > settings.tmp && mv settings.tmp settings.json", "sed -i 's/300/808/' settings.json", process.platform === "win32" ? `@'\nopen("settings.json", "w").write(x)\n'@ | python -` : `python3 - <<'EOF'\nopen("settings.json", "w").write(x)\nEOF`, "node -e 'require(\"fs\").writeFileSync(\"settings.json\", x)'"]) {
    assert.deepEqual(unsettledActions([sh(line, no), edit, sh("grep -q 8080 settings.json")]), [], line);
    assert.equal(unsettledActions([sh(line, no), step("edit_code", { path: "/w/other.json", old_text: "1", new_text: "2" })]).length, 1, line);
  }
  for (const line of ["node deploy.js settings.json", "tar czf out.tgz settings.json", "sed -i 's/a/b/' settings.json && npm publish"]) assert.equal(unsettledActions([sh(line, no), edit, sh("cat settings.json")]).length, 1, line);
  // Where it is plain what a line was about, a later one must name that, or be a script, which may do anything.
  for (const [line, other, same] of [["tar czf out.tgz dist", "curl -o logo.svg https://x.test/logo.svg", "zip -r out.zip dist"], ["curl -fsS https://x.test/logo.png -o logo.svg", "mkdir -p lib; mv util.js lib/", "wget -O logo.svg https://x.test/logo.svg"], ["node report.js > report.csv", "cp util.js lib/", "awk '{print $1}' data.csv > report.csv"]] as const) {
    assert.equal(unsettledActions([sh(line, no), sh(other)]).length, 1, line);
    for (const good of [same, "python3 make.py"]) assert.deepEqual(unsettledActions([sh(line, no), sh(good)]), [], `${line} / ${good}`);
  }
});

test("E-1643: an edit that asks for no change, and a tool that does not exist, change nothing", async () => {
  const plan = (status: string): [string, unknown] => ["update_plan", { steps: [{ title: "Set the port", status, ...(status === "done" ? { note: "set" } : {}) }] }];
  const files = { "settings.json": '{ "port": 3000 }\n' };
  const same = await run((ws) => [plan("in_progress"), ["edit_code", { path: path.join(ws, "settings.json"), old_text: "3000", new_text: "3000" }], plan("done")], files);
  assert.equal(same.status, "incomplete", same.text);
  const invented = await run((ws) => [plan("in_progress"), ["edit_file", { path: path.join(ws, "settings.json"), old_text: "3000", new_text: "8080" }], plan("done")], files);
  assert.equal(invented.status, "incomplete", invented.text);
  assert.match(invented.text, /edit_file/);
  const then = await run((ws) => [plan("in_progress"), ["edit_file", { path: path.join(ws, "settings.json"), old_text: "3000", new_text: "8080" }], ["edit_code", { path: path.join(ws, "settings.json"), old_text: "3000", new_text: "8080" }], plan("done")], files);
  assert.equal(then.status, "done", then.text);
  // By the record alone: settled by a command that names the file, by the same command in a tool that exists; a look is no change.
  const unknown = (tool: string, input: unknown): StepRecord => ({ tool, input, ok: false, rejected: true, errorClass: "invalid", output: `Unknown tool: ${tool}. Use only tools from your tool list.`, latencyMs: 0 });
  assert.deepEqual(unsettledActions([unknown("str_replace_editor", { path: "/w/a.js", new_str: "x" }), sh("sed -i 's/a/x/' a.js")]), []);
  assert.equal(unsettledActions([unknown("create_file", { path: "/w/a.js", content: "x" }), sh("mkdir -p tmp"), sh("cat a.js")]).length, 1);
  for (const [line, reads] of [["node -e 'JSON.parse(require(\"fs\").readFileSync(\"a.json\"))'", true], ["python3 -c 'print(open(\"a.json\").read())'", true], ["python3 -c 'open(\"a.json\", \"w\").write(x)'", false], ["node -e 'require(\"fs\").writeFileSync(\"a.json\", x)'", false], ["node fix.js a.json", false]] as const) {
    assert.equal(onlyShows(line), reads, line);
    assert.equal(unsettledActions([unknown("edit_file", { path: "/w/a.json", new_text: "x" }), sh(line)]).length, reads ? 1 : 0, line);
    assert.equal(unsettledActions([sh("node make.js", no), sh(line)]).length, reads ? 1 : 0, line);
  }
  assert.deepEqual(unsettledActions([sh("node -e 'require(\"./a\")'", no), sh("node -e 'require(\"./lib/a\")'")]), [], "the same question, asked rightly");
  assert.deepEqual(unsettledActions([unknown("Bash", { command: "npm install" }), sh("npm install")]), []);
  assert.deepEqual(unsettledActions([unknown("Bash", { command: "ls -la" }), sh("ls -la")]), []);
  assert.deepEqual(unsettledActions([unknown("list_files", { path: "/w" }), unknown("get_weather", {}), unknown("read_file_content", { path: "a" })]), []);
  assert.equal(unsettledActions([unknown("send_email", { to: "a@b.test", subject: "Hi" }), step("email_draft", { to: "c@d.test", subject: "Hi" })]).length, 1);
  assert.deepEqual(unsettledActions([unknown("send_email", { to: "a@b.test", subject: "Hi" }), step("email_draft", { to: "a@b.test", subject: "Hi" })]), []);
});

test("E-1643: a program that failed in front of a pipe did not work, though the line ended well", () => {
  const piped = (command: string, pipe: number[], more: Partial<StepRecord> = {}) => sh(command, { ok: pipe.at(-1) === 0, output: `exit code ${pipe.at(-1)}`, exits: { pipe }, ...more });
  for (const command of ["git commit -m 'add notes' | tail -1", "tar -czf out.tgz dist 2>&1 | tail -2", "python3 report.py 2>&1 | tail -3", "npm run build 2>&1 | tail -20", "cd web && git push 2>&1 | tee push.log", "cp a.txt b/ 2>&1 | cat", "curl -d @a.json https://x.test/api | jq .id"]) {
    assert.equal(unsettledActions([piped(command, [1, 0])]).length, 1, command);
    assert.deepEqual(unsettledActions([piped(command, [0, 0])]), [], command);
    assert.deepEqual(unsettledActions([piped(command, [1, 0]), piped(command, [0, 0])]), [], command);
    // `head` had seen enough, or a time limit ended it: no failure of what it did.
    for (const code of [141, 120, 7, 124, 143]) assert.deepEqual(unsettledActions([piped(command, [code, 0])]), [], `${command} ${code}`);
  }
  // It does not make an earlier failure good either: the commit is still missing.
  const commit = step("git", { args: "commit -m x" }, no);
  assert.equal(unsettledActions([commit, piped("git commit -m x | tail -1", [1, 0]), sh("git status --short")]).length, 2);
  assert.deepEqual(unsettledActions([commit, piped("git add -A && git commit -m x | tail -1", [0, 0])]), []);
  // What only reads, passes text on or fetches a page leaves nothing undone.
  for (const command of ["grep -rn foo src | head -5", "cat a.txt | wc -l", "git log --oneline | head -3", "diff a b | head", "awk '{print $1}' a.txt | sort", "sed 's/a/b/' a.txt | head", "ls *.js | xargs grep -l foo | head", "curl -s https://x.test/a | head -50", "node -e 'console.log(require(\"./a.json\").b)' | head", "test -f a.txt | cat"]) {
    assert.deepEqual(unsettledActions([piped(command, command.split("|").map((_, i, all) => (i === all.length - 1 ? 0 : 1)))]), [], command);
  }
  // The other way round: the work was done, and only a search behind it found nothing.
  for (const command of ["git push 2>&1 | grep -i error", "npm run build 2>&1 | grep -i warn", "tar czf out.tgz dist 2>&1 | grep -v removing"]) {
    assert.deepEqual(unsettledActions([piped(command, [0, 1])]), [], command);
    assert.equal(unsettledActions([piped(command, [1, 1])]).length, 1, command);
    assert.equal(unsettledActions([piped(command, [0, 2])]).length, 1, command); // the search itself failed
  }
  // Nothing says it for a program further in front.
  assert.deepEqual(unsettledActions([piped("git commit -m x | tail -1; ls | head", [0, 0])]), []);
  if (process.platform === "win32") {
    const ps = (command: string, program: number) => sh(command, { output: "exit code 0", exits: { program } });
    assert.equal(unsettledActions([ps("git commit -m x | Select-Object -Last 1", 1)]).length, 1);
    assert.deepEqual(unsettledActions([ps("git commit -m x | Select-Object -Last 1", 0), ps("git log --oneline | Select-Object -First 3", 1)]), []);
  }
});
