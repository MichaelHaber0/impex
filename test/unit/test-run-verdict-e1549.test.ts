// E-1549: in the live coding run of 2026-12-22 a job that passed all of its 14 tests ended "incomplete". IMPEX's record did
// not count its last test run (`node --test 2>&1 | tail -10`: such a line exits 0 whatever the tests did), and an empty
// `shell` call that was refused stayed "not done" although every later command, made with `run_command`, worked.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StepRecord } from "../../src/brain/agent.ts";
import { deepCodeGate, exercisesProgram, testCountsOf } from "../../src/brain/code-modes.ts";
import { taskEvidence, unsettledActions } from "../../src/brain/evidence.ts";
import { testCounts } from "../../src/brain/test-output.ts";

const step = (tool: string, output: string, input: unknown = {}, more: Partial<StepRecord> = {}): StepRecord => ({ tool, input, ok: true, output, latencyMs: 1, risk: "consequential", ...more });
const edited = step("edit_code", "Edited src/a.js", { path: "src/a.js" });
const run = (command: string, output: string, more: Partial<StepRecord> = {}) => step("run_command", output, { command }, more);

// What the runners print at the end (Node 24, jest 30, vitest 4, pytest, unittest, cargo), copied from real runs.
const node = (pass: number, fail: number, cancelled = 0, mark = "#") =>
  `${mark} tests ${pass + fail + cancelled}\n${mark} suites 0\n${mark} pass ${pass}\n${mark} fail ${fail}\n${mark} cancelled ${cancelled}\n${mark} skipped 0\n${mark} todo 0\n${mark} duration_ms 120.389108`;
const jest = (suites: string, tests: string) => `Test Suites: ${suites} total\nTests:       ${tests} total\nSnapshots:   0 total\nTime:        0.198 s, estimated 1 s\nRan all test suites.`;
const vitest = (files: string, tests: string, errors = "") => ` Test Files  ${files}\n      Tests  ${tests}\n${errors}   Start at  03:57:09\n   Duration  150ms (transform 16ms, setup 0ms)`;

test("E-1549: a runner's own closing lines are read as it prints them", () => {
  const one = (text: string) => { const c = testCounts(text); return c.length === 1 ? `${c[0]!.passed}/${c[0]!.failed}` : `${c.length} summaries`; };
  assert.equal(one(node(13, 0)), "13/0");
  assert.equal(one(node(5, 2, 0, "ℹ")), "5/2");
  assert.equal(one(node(5, 0, 1, "â„¹")), "5/1", "a test that never ended is not a pass; Windows may show the mark as three letters");
  assert.equal(one(node(3, 0).replace(/\n/g, "\r\n")), "3/0");
  assert.equal(one(`\u001b[34mℹ tests 2\u001b[39m\n\u001b[34mℹ suites 0\u001b[39m\n\u001b[34mℹ pass 2\u001b[39m\n\u001b[34mℹ fail 0\u001b[39m\n\u001b[34mℹ cancelled 0\u001b[39m`), "2/0", "in colour");
  assert.equal(one("# tests 13\n# pass 13\n# fail 0"), "13/0", "through grep: the counts add up");
  assert.equal(one(jest("1 passed, 1", "5 passed, 5")), "5/0");
  assert.equal(one(jest("2 failed, 1 passed, 3", "1 failed, 3 passed, 4")), "3/3", "a file that could not be loaded has no failed test");
  assert.equal(one(vitest("1 passed (1)", "2 passed (2)")), "2/0");
  assert.equal(one(vitest("1 failed | 2 passed (3)", "1 failed | 3 passed (4)")), "3/2");
  assert.equal(one(vitest("1 passed (1)", "2 passed (2)", "     Errors  1 error\n")), "2/1", "an error outside a test makes the run fail");
  assert.equal(one("============================== 2 passed in 0.02s ==============================="), "2/0");
  assert.equal(one("1 failed, 3 passed, 1 warning in 0.02s"), "3/1");
  assert.equal(one("======================== 4 deselected, 1 error in 0.05s ========================"), "0/1");
  assert.equal(one("Ran 2 tests in 0.000s\n\nOK (skipped=1)"), "1/0");
  assert.equal(one("Ran 2 tests in 0.001s\n\nFAILED (failures=1, errors=1)"), "0/2");
  assert.equal(one("test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s"), "1/1");
  // Cut off, or not a summary: it says nothing.
  for (const text of ["# pass 13\n# fail 0", "# fail 0\n# cancelled 0\n# skipped 0", "# tests 13\n# pass 12\n# fail 0", "Tests:       5 passed, 5 total", "      Tests  2 passed (2)", "Ran 0 tests in 0.000s\n\nNO TESTS RAN",
    "added 346 packages in 12s", "ok 13 - all pass 13", "5 passing (20ms)", "no tests ran in 0.01s", ""]) {
    assert.deepEqual(testCounts(text), [], text);
  }
  const t0 = performance.now();
  for (const text of ["# pass 1\n".repeat(20_000), "1 passed, ".repeat(20_000), "Test Files  ".repeat(20_000), "Tests: ".repeat(20_000) + "\n".repeat(20_000)]) testCounts(text);
  assert.ok(performance.now() - t0 < 1_000, `took ${Math.round(performance.now() - t0)} ms`);
});

test("E-1549: a test run whose exit code is hidden is judged by what the runner counted", () => {
  // Step 35 of the live run, word for word but for the folder.
  const live = run("cd /w/invoice && node --test 2>&1 | tail -10", "exit code 0\n...\n1..13\n" + node(13, 0));
  assert.deepEqual(deepCodeGate([edited, live]), { ok: true });
  assert.equal(taskEvidence([edited, live], "Done: all 13 tests pass.").ok, true);
  for (const command of ["npm test 2>&1 | tail -20", "npm test; echo done", "npm test || true", "npm test > out.txt 2>&1; tail -9 out.txt", "cd web && npx jest 2>&1 | tail -n 30 && echo ok"]) {
    assert.deepEqual(deepCodeGate([edited, run(command, "exit code 0\n" + (command.includes("jest") ? jest("1 passed, 1", "5 passed, 5") : node(4, 0)))]), { ok: true }, command);
    const failed = [edited, run(command, "exit code 0\n" + (command.includes("jest") ? jest("1 failed, 1", "1 failed, 4 passed, 5") : node(4, 1)))];
    assert.match(deepCodeGate(failed).why ?? "", /the last tests or typecheck after your last change failed/, command);
    assert.match(taskEvidence(failed, "All tests pass.").falseClaim ?? "", /failed/, command);
  }
  // Still no proof: nothing was counted, 0 tests, a part of the counts, one of several projects, a typecheck, two runs and one summary.
  for (const [command, output] of [
    ["npm test 2>&1 | tail -20", ""], ["npm test 2>&1 | tail -20", node(0, 0)], ["npm test 2>&1 | tail -6", "# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1"],
    ["npm test --workspaces 2>&1 | tail -9", node(4, 0)], ["npx tsc --noEmit 2>&1 | tail -9", ""], ["npx tsc --noEmit | head; npm test | tail -9", node(4, 0)],
    ["npm test | tail -3; cd b && npm test | tail -9", node(4, 0)], ["echo '# npm test'", node(4, 0)],
  ] as const) assert.equal(deepCodeGate([edited, run(command, `exit code 0\n${output}`)]).ok, false, command);
  // The summary of a run inside the tests is not the run's own: the last one decides, and two that disagree say nothing.
  assert.equal(deepCodeGate([edited, run("npm test | tail -40", `exit code 0\n${node(0, 1)}\nok 1 - reports a failure\n${node(4, 0)}`)]).ok, false);
  // An exit code that shows still decides: tests that passed do not hide a typecheck that failed after them.
  assert.equal(deepCodeGate([edited, run("npm test | tail -9; npx tsc --noEmit", `exit code 2\n${node(4, 0)}\nsrc/a.ts(1,1): error TS2322: no`, { ok: false })]).ok, false);
  assert.deepEqual(deepCodeGate([edited, run("npm test | tail -9; npx tsc --noEmit", `exit code 0\n${node(4, 0)}`)]), { ok: true });
  assert.equal(deepCodeGate([edited, run("npm test", `exit code 1\n${node(4, 1)}`, { ok: false })]).ok, false);
});

test("E-1549: the counts are taken from the whole output, not from the 500 characters that are kept", () => {
  const long = `exit code 0\n${"ok 1 - something that takes a line\n".repeat(60)}${node(60, 0)}`;
  assert.deepEqual(testCountsOf("shell", { command: "npm test 2>&1 | tail -80" }, long), [{ passed: 60, failed: 0 }]);
  assert.equal(testCountsOf("shell", { command: "cat log.txt" }, long), undefined, "only for a test run");
  assert.equal(testCountsOf("read_file", { path: "log.txt" }, long), undefined);
  const kept = run("npm test 2>&1 | tail -80", long.slice(0, 500));
  assert.equal(deepCodeGate([edited, kept]).ok, false);
  assert.deepEqual(deepCodeGate([edited, { ...kept, tests: [{ passed: 60, failed: 0 }] }]), { ok: true });
});

test("E-1549: a check run again in another way of writing replaces the one that failed", () => {
  const fail = (command: string, input = {}) => step("shell", `exit code 1\n${node(3, 1)}`, { command, ...input }, { ok: false });
  const pass = (command: string, input = {}) => step("run_command", `exit code 0\n${node(4, 0)}`, { command, ...input });
  // The fix was made with a command (sed), which is no code tool: only the newest run of the same check counts.
  const fix = step("shell", "exit code 0", { command: "sed -i s/a/b/ src/a.js" });
  for (const [first, then] of [
    [fail("npm test"), pass("npm test 2>&1 | tail -9")], [fail("npm test 2>&1 | tail -30"), pass("npm test 2>&1 | tail -9")],
    [fail("cd /w/a && npm test"), pass("npm test", { cwd: "/w/a" })], [fail("cd /w && cd a && node --test 2>&1"), pass("cd '/w/a' && CI=1 node --test | tail -9; echo ok")],
    [fail("cd /w/a && npm test 2>&1 | tail"), step("run_checks", "PASSED: npm test --silent", { path: "/w/a", kind: "test" })],
  ] as const) assert.deepEqual(deepCodeGate([edited, first, fix, then]), { ok: true }, JSON.stringify([first.input, then.input]));
  // All tests passing in that folder also settles a run of some of them, and one by another name.
  for (const [first, then] of [
    [fail("cd /w/a && node --test test/a.test.js"), pass("cd /w/a && npm test 2>&1 | tail -9")], [fail("npm test 2>&1 | tail -30"), pass("node --test")],
    [step("run_checks", "FAILED (exit code 1): npm test --silent", { path: "/w/a", kind: "test" }, { ok: false }), pass("cd /w/a; npm test --silent 2>&1 | tail -9")],
  ] as const) assert.deepEqual(deepCodeGate([edited, first, fix, then]), { ok: true }, JSON.stringify([first.input, then.input]));
  for (const [first, then] of [
    [fail("npm test"), pass("node --test test/a.test.js")], [fail("npm test"), pass("npm test -- --onlyFailures")], [fail("npm test"), pass("pytest --lf")],
    [step("self_check", "FAILED at the tests (40 tests)", {}, { ok: false }), pass("npm test")], [fail("npm test && npx tsc --noEmit"), pass("npm test")],
  ] as const) assert.equal(deepCodeGate([edited, first, fix, then]).ok, false, JSON.stringify([first.input, then.input]));
  // Another folder, other arguments (also when only the words in quotes differ) or another check: not the same one.
  for (const [first, then] of [
    [fail("cd /w/a && npm test"), pass("cd /w/b && npm test")], [fail("npm test"), pass("npm test -- --grep 'router'")],
    [fail("npm test -- --grep 'a b'"), pass("npm test -- --grep 'c d'")], [fail("npx tsc --noEmit"), pass("npm test")],
  ] as const) assert.equal(deepCodeGate([edited, first, fix, then]).ok, false, JSON.stringify([first.input, then.input]));
});

test("E-1549: a hidden result is said as what it is, to the model and in the answer", () => {
  const steps = [edited, run("npx tsc --noEmit 2>&1 | head -20", "exit code 0")];
  const why = deepCodeGate(steps).why!;
  assert.match(why, /nothing has run the tests or typecheck/);
  assert.match(why, /`npx tsc --noEmit`/);
  assert.match(why, /by itself/);
  assert.match(taskEvidence(steps).unverifiedCode!, /ran after the last code change, but nothing shows whether it passed/);
  assert.match(taskEvidence(steps, "Everything passes: the tests pass.").falseClaim ?? "", /nothing shows whether the last one passed/);
  assert.match(taskEvidence([edited]).unverifiedCode!, /no test or typecheck ran/);
  // A label with "failed" in it is no failure.
  assert.doesNotMatch(taskEvidence([edited, run("npm test || echo failed", "exit code 0")]).unverifiedCode!, /run after the last code change failed/);
});

test("E-1549: tests that failed behind a pipe do not prove that a program works", () => {
  const goal = (command: string, output: string) => exercisesProgram(run(command, `exit code 0\n${output}`));
  assert.equal(goal("node --test 2>&1 | tail -10", node(13, 0)), true);
  assert.equal(goal("node --test test/a.test.js 2>&1 | tail -10", node(12, 1)), false);
  assert.equal(goal("node --test test/a.test.js 2>&1 | head -3", "TAP version 13\n# Subtest: a"), false);
  assert.equal(goal("npm test 2>&1 | tail -4; node src/cli.js sample.log", "# todo 0\n{\"total\":6}"), true, "the program itself ran");
  assert.equal(goal("npm test", node(4, 0)), true);
});

test("E-1549: `shell` and `run_command` do the same thing, so one settles what the other left", () => {
  // Step 33 of the live run: called with no command, refused, nothing happened.
  const empty = step("shell", "Invalid input for shell: command: expected string, received undefined", {}, { ok: false, errorClass: "invalid", rejected: true });
  assert.deepEqual(unsettledActions([empty, step("run_command", "exit code 0", { command: "node --test" })]), []);
  assert.equal(unsettledActions([empty]).length, 1);
  assert.equal(unsettledActions([empty, step("write_file", "Wrote README.md", { path: "README.md" })]).length, 1, "another kind of action settles nothing");
  assert.equal(unsettledActions([{ ...empty, rejected: false, unknown: true }, step("run_command", "exit code 0", { command: "ls" })]).length, 1, "one that may have happened stays");
  assert.equal(unsettledActions([{ ...empty, input: { command: "git push" }, rejected: false, denied: true }, step("run_command", "exit code 0", { command: "git log" })])[0]?.state, "refused", "a command that was not allowed is said");
});
