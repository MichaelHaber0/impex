// E-1549: in the live coding run of 2026-12-22 a job that passed all of its 14 tests ended "incomplete". IMPEX's record did
// not count its last test run (`node --test 2>&1 | tail -10`: such a line exits 0 whatever the tests did). E-1643: the first
// repair believed the summary the tests print, and an independent review showed three ways in which that called failed
// checks passed. Now the shell itself says what each program of the line ended with.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StepRecord } from "../../src/brain/agent.ts";
import { deepCodeGate, exercisesProgram } from "../../src/brain/code-modes.ts";
import { taskEvidence, unsettledActions } from "../../src/brain/evidence.ts";
import { askExits, exitsNote, type Exits } from "../../src/shared/exit-codes.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { hostExec, pcTools } from "../../src/tools/builtin/pc.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const windows = process.platform === "win32";
const step = (tool: string, output: string, input: unknown = {}, more: Partial<StepRecord> = {}): StepRecord => ({ tool, input, ok: true, output, latencyMs: 1, risk: "consequential", ...more });
const edited = step("edit_code", "Edited src/a.js", { path: "src/a.js" });
/** A command line as the tools record it: with `pipe`, the codes of its last pipeline as bash told them. */
const run = (command: string, code: number, pipe?: number[], more: Partial<StepRecord> = {}) =>
  step("run_command", `exit code ${code}`, { command }, { ok: code === 0, ...(pipe ? { exits: { pipe } } : {}), ...more });
const passes = (...steps: StepRecord[]) => deepCodeGate([edited, ...steps]).ok;

test("E-1643: the shell says how a piped test run ended, and nothing else of the command changes", { skip: windows && "bash" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e1643-"));
  // A stand-in for the test runner: "node --test N" prints two lines and ends with N.
  const node = 'node() { printf "one\\ntwo $2\\n"; return "${2:-0}"; }; ';
  const go = (command: string) => hostExec()(command, { signal: new AbortController().signal, timeoutMs: 20_000, cwd: dir });
  for (const [command, pipe] of [
    ["node --test 1 | tail -1", [1, 0]], ["node --test 0 2>&1 | tail -1", [0, 0]], ["node --test 3 | cat | tail -1; ", [3, 0, 0]], ["node --test 1 | tail -1 # tail", [1, 0]],
    ["cd . && node --test 1 | tail -1\n", [1, 0]], ["cat > t.txt <<'EOF'\na | b\nEOF\nnode --test 1 | tail -1", [1, 0]], ["(cd . && node --test 1) | tail -1", [1, 0]],
    ["node --test 1 | tail -1; echo done", [0]], ["node --test 1 | grep nothing", [1, 1]], ["set -e; node --test 1 | tail -1; false; echo no", [1]], ["node --test 1 | tail -1; exit 4", [1, 0]],
    ["node --test 1 | tail -1; printf end", [0]], ["set -o pipefail; node --test 5 | tail -1", [5, 0]], ["exec 1>/dev/null; node --test 1 | tail -1", undefined], ["trap 'echo mine' EXIT; node --test 1 | tail -1", undefined],
    ["node --test 1 | tail -1 | (exit 9", undefined], ["IFS=,; node --test 1 | tail -1", [1, 0]], ["node --test 1 | tail -1 \\", [1, 1]],
  ] as Array<[string, number[] | undefined]>) {
    const asked = askExits(node + command, false), plain = await go(node + command), said = await go(asked.script), read = asked.read(said.stdout);
    assert.notEqual(asked.script, node + command, command);
    assert.deepEqual([said.code, read.stdout], [plain.code, plain.stdout], command);
    assert.equal(said.stderr.replace(/line \d+/g, ""), plain.stderr.replace(/line \d+/g, ""), command);
    assert.deepEqual(read.exits, pipe && { pipe }, command);
  }
  // Every other command runs as it was written.
  for (const command of ["npm test", "npm test && echo ok", "cat a | tail -1", "ls"]) assert.equal(askExits(command, false).script, command);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("E-1643: real test runs through the real tools, in the shell of this computer", async (t) => {
  // Without it `node --test` inside a test runs nothing.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (context !== undefined) process.env.NODE_TEST_CONTEXT = context; });
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "e1643-ws-"));
  const file = (name: string, text: string) => fs.writeFileSync(path.join(ws, name), text);
  file("good.test.js", 'require("node:test")("good", () => {});\n');
  file("warns.test.js", 'console.error("a warning"); require("node:test")("good", () => {});\n');
  file("bad.test.js", 'require("node:test")("bad", () => { throw new Error("no"); });\n');
  const tools = [...codeTools({ workspace: ws }), ...pcTools({ workspace: ws, shotsDir: ws })].filter((t) => t.name === "shell" || t.name === "run_command");
  const registry = createToolRegistry(tools), last = windows ? "Select-Object -Last 3" : "tail -3";
  const go = async (tool: string, command: string): Promise<StepRecord> => {
    const r = await registry.execute({ id: "1", name: tool, input: { command, cwd: ws } }, { signal: new AbortController().signal, now: Date.now, fetch });
    return step(tool, r.text.slice(0, 500), { command, cwd: ws }, { ok: !r.isError, ...(r.exits ? { exits: r.exits } : {}) });
  };
  const all = await Promise.all((["shell", "run_command"] as const).flatMap((tool) => [
    go(tool, `node --test good.test.js 2>&1 | ${last}`), go(tool, `node --test bad.test.js 2>&1 | ${last}`), go(tool, "node --test bad.test.js; echo done"), go(tool, "node --test good.test.js"),
    go(tool, `node warns.test.js 2>&1 | ${last}; node --test warns.test.js 2>&1 | ${last}`), go(tool, `node --test warns.test.js 2>&1 | ${last}`),
  ]));
  for (const six of [all.slice(0, 6), all.slice(6)]) {
    const [good, bad, talk, plain, two, warns] = six as [StepRecord, StepRecord, StepRecord, StepRecord, StepRecord, StepRecord];
    assert.equal(passes(good), true, JSON.stringify(good));
    // Windows PowerShell may call this line failed for its warning; the tests passed, and nothing is left undone.
    assert.equal(passes(warns), true, JSON.stringify(warns));
    assert.deepEqual(unsettledActions([warns]), [], JSON.stringify(warns));
    assert.equal(passes(two), !windows, JSON.stringify(two));
    assert.equal(passes(bad), false, JSON.stringify(bad));
    assert.match(deepCodeGate([edited, bad]).why!, /last tests or typecheck after your last change failed: `node --test bad.test.js`/, JSON.stringify(bad));
    assert.equal(passes(talk), false, JSON.stringify(talk)); // PowerShell tells its code, bash only that of the echo
    assert.equal(passes(plain), true);
    assert.doesNotMatch(good.output + bad.output, /\d{12}:/, "the question is not shown");
    if (bad.ok) assert.match(bad.output, /^exit code 0 \((?:the programs of the pipe ended with 1, 0|its last program ended with 1)\)/, "the model is told");
  }
  fs.rmSync(ws, { recursive: true, force: true });
});

test("E-1643: a test run behind a pipe counts by its own exit code", () => {
  for (const [command, pipe, want] of [
    ["npm test 2>&1 | tail -20", [0, 0], true], ["npm test 2>&1 | tail -20", [1, 0], false], ["npm test 2>&1 | tee log.txt | tail -5;", [0, 0, 0], true],
    ["cd /w/invoice && node --test 2>&1 | tail -10", [0, 0], true], ["(cd web && npx jest) | tail -9", [0, 0], true], ["cat in.txt | npm test | tail", [0, 1, 0], false],
    ["cd /w || exit 1; npm test | tail -3", [0, 0], true], ["npx tsc --noEmit | head -20", [2, 0], false], ["npm test && echo ok", undefined, true],
    // Nothing shows it: the shell was not asked, another program ran last, the reader failed, the pipe broke, it may never have run.
    ["npm test | tail -20", undefined, false], ["npm test | tail -20; echo done", [0], false], ["npm test | tail -20 && echo done", [0], false], ["npm test || true", [0], false], ["npm test | tial -20", [0, 127], false],
    ["ls | wc -l && exit 0; npm test | tail -3", [0, 0], false], ["ls | wc -l || npm test | tail -3", [0, 0], false], [". ./env.sh; npm test | tail -3", [0, 0], false], ["npm test | tail -3 &", [0, 0], false],
    ["if ls; then\nnpm test | tail -3\nfi", [0, 0], false], ["npm test | tail -9; cd b && npm test | tail -9", [0, 0], false], ["ls | wc -l; t() {\nnpm test | tail -3\n}", [0, 0], false],
  ] as Array<[string, number[] | undefined, boolean]>) assert.equal(passes(run(command, 0, pipe)), want, `${command} ${pipe}`);
  // A broken pipe is no failed test: nothing shows it. A typecheck behind it still decides for itself.
  for (const code of [141, 7, 120]) assert.match(deepCodeGate([edited, run("npm test | head -5", 0, [code, 0])]).why!, /which hides whether it passed/);
  assert.equal(passes(run("npm test | tail -9; npx tsc --noEmit", 2, [2])), false);
  assert.equal(passes(run("npm test", 1)), false);
});

test("E-1643: PowerShell tells the code of its last program, which is the tests' only when no other program is in the line", () => {
  const ps = (command: string, program: number) => passes(run(command, 0, undefined, { exits: { program } as Exits }));
  for (const command of ["npm test 2>&1 | Select-Object -Last 20", "npm test; echo done", "Set-Location web; npm test 2>&1 | Out-String", "$env:CI = '1'; npm test | select -Last 5", "npm test 2>&1 | Tee-Object log.txt | Select-String fail"]) {
    assert.equal(ps(command, 0), true, command);
    assert.equal(ps(command, 1), false, command);
  }
  for (const command of ["node build.js; npm test | select -Last 5", "npm test; git status", "npm test | ForEach-Object { node x.js }", "npm test | Out-File (git rev-parse HEAD)", "npm test; pytest"]) assert.equal(ps(command, 0), false, command);
});

test("E-1643: what never ran any test is no check, and no failed one either", () => {
  const ok = run("npm test", 0);
  for (const never of [
    run("npx vitest | tail -3", 0, [127, 0]), run("npm test", 127), run("node --test --test-dir=test 2>&1 | tail -6", 0, [9, 0]), run("pytest", 5), run("python3 -m pytest -q", 4),
    step("shell", "exit code 1\nstderr:\n/usr/bin/python3: No module named pytest", { command: "python3 -m pytest" }, { ok: false }),
  ]) {
    assert.equal(passes(never), false);
    assert.match(deepCodeGate([edited, never]).why!, /^nothing has run the tests or typecheck since your last change to the code$/);
    assert.equal(passes(never, ok), true, JSON.stringify(never.input));
  }
  for (const failed of [run("python3 -m unittest", 1), run("npm test", 9), run("pytest", 1), run("npx vitest | tail -3", 0, [1, 0])]) assert.equal(passes(failed, run("npm run test:unit", 0)), false, JSON.stringify(failed.input));
});

test("E-1643: only the same check makes a failed one good", () => {
  const fail = (command: string, input = {}) => run(command, 1, undefined, { tool: "shell", input: { command, ...input } });
  const pass = (command: string, input = {}) => run(command, 0, /\|/.test(command) ? [0, 0] : undefined, { input: { command, ...input } });
  // The fix was made with a command (sed), which is no code tool: only the newest run of the same check counts.
  const fix = step("shell", "exit code 0", { command: "sed -i s/a/b/ src/a.js" });
  for (const [first, then] of [
    [fail("npm test"), pass("npm test 2>&1 | tail -9")], [run("npm test 2>&1 | tail -30", 0, [1, 0]), pass("npm test 2>&1 | tail -9")], [fail("npm test --silent"), pass("npm test")],
    [fail("cd /w/a && npm test"), pass("npm test", { cwd: "/w/a" })], [fail("cd /w && cd a && node --test 2>&1"), pass("cd '/w/a' && node --test --test-reporter=spec | tail -9")],
  ] as const) assert.equal(passes(first, fix, then), true, JSON.stringify([first.input, then.input]));
  for (const [first, then] of [
    // Another file, another suite, another folder, other settings, another check: `npm test` may run none of what failed.
    [fail("node --test e2e/all.test.js"), pass("npm test")], [fail("python3 -m unittest"), pass("npm test")], [fail("npm run test:e2e"), pass("npm test")], [fail("npm run test:e2e"), step("run_checks", "PASSED: npm test --silent", { kind: "test" })],
    [fail("npm test"), pass("node --test test/a.test.js")], [fail("npm test"), pass("npm test -- --onlyFailures")], [fail("npm test"), pass("QUICK=1 npm test")], [fail("cd /w/a && npm test"), pass("cd /w/b && npm test")],
    [fail("npm test -- --grep 'a b'"), pass("npm test -- --grep 'c d'")], [fail("npx tsc --noEmit"), pass("npm test")], [fail("npm test && npx tsc --noEmit"), pass("npm test")],
    [fail("npm test"), pass("(cd /w/a && ls); npm test")], [fail("npm test"), pass("pushd /w/a; popd; npm test")], [step("self_check", "FAILED at the tests (40 tests)", {}, { ok: false }), pass("npm test")],
  ] as const) assert.equal(passes(first, fix, then), false, JSON.stringify([first.input, then.input]));
});

test("E-1549: a hidden result is said as what it is, to the model and in the answer", () => {
  const steps = [edited, run("npx tsc --noEmit 2>&1 | head -20", 0)];
  const why = deepCodeGate(steps).why!;
  assert.match(why, /nothing has run the tests or typecheck/);
  assert.match(why, /`npx tsc --noEmit`/);
  assert.match(why, /by itself/);
  assert.match(taskEvidence(steps).unverifiedCode!, /ran after the last code change, but nothing shows whether it passed/);
  assert.match(taskEvidence(steps, "Everything passes: the tests pass.").falseClaim ?? "", /nothing shows whether the last one passed/);
  assert.match(taskEvidence([edited]).unverifiedCode!, /no test or typecheck ran/);
  // A label with "failed" in it is no failure.
  assert.doesNotMatch(taskEvidence([edited, run("npm test || echo failed", 0)]).unverifiedCode!, /run after the last code change failed/);
  const failed = [edited, run("npm test 2>&1 | tail -20", 0, [1, 0])];
  assert.match(taskEvidence(failed, "All tests pass.").falseClaim ?? "", /failed/);
  assert.equal(exitsNote(0, { pipe: [1, 0] }), " (the programs of the pipe ended with 1, 0)");
  assert.deepEqual([exitsNote(1, { pipe: [1, 1] }), exitsNote(0, { pipe: [0, 0] }), exitsNote(0, { program: 0 }), exitsNote(0, undefined)], ["", "", "", ""]);
  assert.equal(exitsNote(1, { program: 0 }), " (its last program ended with 0)");
});

test("E-1549: tests that failed behind a pipe do not prove that a program works, and are not done", () => {
  assert.equal(exercisesProgram(run("node --test 2>&1 | tail -10", 0, [0, 0])), true);
  assert.equal(exercisesProgram(run("node --test test/a.test.js 2>&1 | tail -10", 0, [1, 0])), false);
  assert.equal(exercisesProgram(run("node --test test/a.test.js 2>&1 | head -3", 0)), false);
  assert.equal(exercisesProgram({ ...run("npm test 2>&1 | tail -4; node src/cli.js sample.log", 0, [0]), output: "exit code 0\n{\"total\":6}" }), true, "the program itself ran");
  // Without a change of the code nothing else would say it: the line ended well, its tests did not.
  assert.equal(unsettledActions([run("npm test 2>&1 | tail -20", 0, [1, 0])]).length, 1);
  assert.deepEqual(unsettledActions([run("npm test 2>&1 | tail -20", 0, [1, 0]), run("npm test 2>&1 | tail -20", 0, [0, 0])]), []);
});
