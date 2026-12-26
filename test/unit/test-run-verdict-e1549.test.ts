// E-1549: in the live coding run of 2026-12-22 a job that passed all of its 14 tests ended "incomplete". IMPEX's record did
// not count its last test run (`node --test 2>&1 | tail -10`: such a line exits 0 whatever the tests did). E-1643: the first
// repair believed the summary the tests print, and an independent review showed three ways in which that called failed
// checks passed. Now the shell itself says what each program of the line ended with.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

test("E-1643: the shell says how a piped test run ended, and nothing else of the command changes", { skip: windows && "bash" }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e1643-")), home = process.env.HOME;
  // `exit` in a login shell runs ~/.bash_logout, as every user of Ubuntu has one: what the answer says must not come from there.
  fs.writeFileSync(path.join(dir, ".bash_logout"), "true | true | true\n");
  process.env.HOME = dir;
  t.after(() => { if (home === undefined) delete process.env.HOME; else process.env.HOME = home; });
  // A stand-in for the test runner: "node --test N" prints two lines and ends with N.
  const node = 'node() { printf "one\\ntwo $2\\n"; return "${2:-0}"; }; ';
  const go = (command: string) => hostExec()(command, { signal: new AbortController().signal, timeoutMs: 20_000, cwd: dir });
  for (const [command, pipe] of [
    ["node --test 1 | tail -1", [1, 0]], ["node --test 0 2>&1 | tail -1", [0, 0]], ["node --test 3 | cat | tail -1; ", [3, 0, 0]], ["node --test 1 | tail -1 # tail", [1, 0]],
    ["cd . && node --test 1 | tail -1\n", [1, 0]], ["cat > t.txt <<'EOF'\na | b\nEOF\nnode --test 1 | tail -1", [1, 0]], ["(cd . && node --test 1) | tail -1", [1, 0]],
    ["node --test 1 | tail -1; echo done", [0]], ["node --test 1 | grep nothing", [1, 1]], ["set -e; node --test 1 | tail -1; false; echo no", [1]], ["cd nowhere || exit; node --test 1 | tail -1", [0, 0, 0]], ["cd . || exit 1; node --test 1 | tail -1", [1, 0]],
    ["node --test 1 | tail -1; printf end", [0]], ["set -o pipefail; node --test 5 | tail -1", [5, 0]], ["exec 1>/dev/null; node --test 1 | tail -1", undefined], ["trap 'echo mine' EXIT; node --test 1 | tail -1", undefined],
    ["node --test 1 | tail -1 | (exit 9", undefined], ["IFS=,; node --test 1 | tail -1", [1, 0]], ["node --test 1 | cat - \\", [1, 1]],
  ] as Array<[string, number[] | undefined]>) {
    const asked = askExits(node + command, false), plain = await go(node + command), said = await go(asked.script), read = asked.read(said.stdout);
    assert.notEqual(asked.script, node + command, command);
    assert.deepEqual([said.code, read.stdout], [plain.code, plain.stdout], command);
    assert.equal(said.stderr.replace(/line \d+/g, ""), plain.stderr.replace(/line \d+/g, ""), command);
    assert.deepEqual(read.exits, pipe && { pipe }, command);
  }
  // A line without a pipe runs as it was written, and one that an `exit` may end well: the answer would be about ~/.bash_logout.
  for (const command of ["npm test", "npm test && echo ok", "ls", "git push; echo done", "npm test | tail -3; exit 0", "npm test | tail -3\nexit", "npm test | tail; exit ${PIPESTATUS[0]}", "if ls; then exit; fi; npm test | tail", "cd /w || exit 0; npm test | tail"]) assert.equal(askExits(command, false).script, command);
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
    ["cd /w || { echo no; exit 1; }; npm test | tail -3", [0, 0], true], ["cd /w || { echo no; exit 1; }; npm test", undefined, true], ["cd /w || exit; npm test", undefined, !windows], ["npm test; exit 1 | cat; exit $?", undefined, false],
    // A `set -e` that may not have run, or was taken back, stops nothing.
    ["cd web && set -e; npm test; echo done", undefined, false], ["set -e; [ -f a ] && set +e; npm test; echo done", undefined, false], ["set -e; if ls; then set +e; fi; npm test; echo done", undefined, false], ["cd web && set -o pipefail && npm test | tail -3", [0, 0], true], ["sleep 0 | set -eo pipefail\nnpm test | tail -3\necho done", [0], false], ["set -e | cat; npm test; echo done", [0], false],
    // An exit with 0 before the tests: they may never have run.
    ["cd /w || exit 0; npm test", undefined, false], ["if [ ! -d web ]; then exit 0; fi; npm test", undefined, false], ["if [ ! -d web ]; then echo none; exit; fi\nnpm test", undefined, false], ["case $1 in a) exit 0;; esac; npm test", undefined, false],
    ["builtin exit 0; npm test", undefined, false], ["cd /w || { echo no; exit; }; npm test | tail -3", [0, 0], false], ["cd /w || exit 0; npm test | tail -3", [0, 0], false], ["cd /w || { npm test; }", undefined, false], ["npm test || exit 256", undefined, false],
    // Nothing shows it: the shell was not asked, another program ran last, the reader failed, the pipe broke, it may never have run.
    ["npm test | tail -20", undefined, false], ["npm test | tail -20; echo done", [0], false], ["npm test | tail -20 && echo done", [0], false], ["npm test || true", [0], false], ["npm test | tial -20", [0, 127], false],
    ["ls | wc -l && exit 0; npm test | tail -3", [0, 0], false], ["ls | wc -l || npm test | tail -3", [0, 0], false], [". ./env.sh; npm test | tail -3", [0, 0], false], ["npm test | tail -3 &", [0, 0], false],
    ["if ls; then\nnpm test | tail -3\nfi", [0, 0], false], ["npm test | tail -9; cd b && npm test | tail -9", [0, 0], false], ["ls | wc -l; t() {\nnpm test | tail -3\n}", [0, 0], false],
  ] as Array<[string, number[] | undefined, boolean]>) assert.equal(passes(run(command, 0, pipe)), want, `${command} ${pipe}`);
  // A broken pipe is no failed test: nothing shows it. A typecheck behind it still decides for itself.
  for (const code of [141, 7, 120]) assert.match(deepCodeGate([edited, run("npm test | head -5", 0, [code, 0])]).why!, /which hides whether it passed/);
  assert.equal(passes(run("npm test | tail -9; npx tsc --noEmit", 2, [2])), false);
  assert.equal(passes(run("npm test", 1)), false);
  // The line failed and its last pipeline did not: it was left before that one, and ~/.bash_logout has the last word.
  assert.equal(passes(run("cd /w || exit 1; npm test | tail -3", 1, [0, 0])), false);
  // The line failed because a search behind the tests found nothing: they still count by their own code.
  for (const [command, pipe, want] of [
    ["npm test 2>&1 | grep -i fail", [0, 1], true], ["cd /w && npm test 2>&1 | grep -i fail", [0, 1], true], ["npm test 2>&1 | grep -c OK", [1, 1], false], ["npm test 2>&1 | grep -i fail", [0, 2], false],
    // Unless it may have stopped before them: at a pipeline just as long, or in a group.
    ["ls | grep x && npm test | grep fail", [0, 1], false], ["set -e; ls | grep x; npm test | grep fail", [0, 1], false], ["{ ls | grep x; } && npm test | grep fail", [0, 1], false], ["npm test | grep fail && echo bad", [0, 1], false],
  ] as Array<[string, number[], boolean]>) assert.equal(passes(run(command, 1, pipe)), want, `${command} ${pipe}`);
  assert.equal(passes(run("npm test || exit 1 | cat", 0, [1, 0])), false, "an `exit` in a pipe ends only its own part");
  // PowerShell: `$?` is true or false there, so `exit $?` ends with 0 after a failure, and `set -e` is only an error message.
  for (const command of ["npm test; exit $?", 'npm test; exit "$?"', "set -e; npm test; echo done"]) assert.equal(passes(run(command, 0)), !windows, command);
  for (const command of ["npm test; exit $LASTEXITCODE", "npm test"]) assert.equal(passes(run(command, 0)), true, command);
});

test("E-1643: PowerShell tells the code of its last program, which is the tests' only when no other program is in the line", () => {
  const ps = (command: string, program: number) => passes(run(command, 0, undefined, { exits: { program } as Exits }));
  for (const command of ["npm test 2>&1 | Select-Object -Last 20", "npm test; echo done", "Set-Location web; npm test 2>&1 | Out-String", "$env:CI = '1'; npm test | select -Last 5", "npm test 2>&1 | Tee-Object log.txt | Select-String fail"]) {
    assert.equal(ps(command, 0), true, command);
    assert.equal(ps(command, 1), false, command);
  }
  for (const command of ["node build.js; npm test | select -Last 5", "npm test; git status", "npm test | ForEach-Object { node x.js }", "npm test | Out-File (git rev-parse HEAD)", "npm test; pytest", "npm test; $global:LASTEXITCODE = 0",
    // What a variable takes in shows nothing of how it ended.
    "$out = npx eslint .; $env:CI = '1'; npx jest --ci", "[string]$out = npm test 2>&1; npx jest | select -Last 5"]) assert.equal(ps(command, 0), false, command);
  // A block that `&` calls ends with 0 whatever ran in it: only the program's own code tells. (In bash the `&` is another thing.)
  for (const command of windows ? ["& { npm test }", "& { Set-Location web; npm test }"] : []) {
    assert.equal(passes(run(command, 0)), false, command);
    assert.equal(ps(command, 1), false, command);
    assert.equal(ps(command, 0), true, command);
  }
  // A program in brackets is a value, and a line with a value ends with 0 (E-1994).
  for (const command of windows ? ["(npm test 2>&1)[-3..-1]", "(npm test) -match 'fail'", "(npm test).Count", "(npm test 2>&1)"] : []) {
    assert.notEqual(askExits(command, true).script, command, command);
    assert.equal(passes(run(command, 0)), false, command);
    assert.equal(ps(command, 1), false, command);
    assert.equal(ps(command, 0), true, command);
  }
  // PowerShell 7 knows no `exit` behind "||", so what follows it runs; and .NET has a way out of its own.
  for (const command of windows ? ["npm test || exit 1; exit 0", "npm test || exit 1\nnpx jest --ci", "[Environment]::Exit(0); npm test"] : []) {
    assert.equal(passes(run(command, 0)), false, command);
    assert.equal(ps(command, 0), false, command);
  }
  assert.equal(passes(run("npm test || exit 1", 0)), true);
  for (const command of ["if (Test-Path web) { cd web }; npm test", "& { npm test }; npm test"]) assert.equal(passes(run(command, 1)), false, command);
  assert.equal(passes(run("if (Test-Path web) { cd web }; npm test", 0)), windows, "bash knows no such line");
});

test("E-1643: the question to PowerShell changes neither what a line prints nor how it ends", (t) => {
  let shells = 0;
  for (const shell of ["pwsh", ...(windows ? ["powershell"] : [])]) {
    const go = (script: string) => spawnSync(shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`$ProgressPreference='SilentlyContinue';${script}`, "utf16le").toString("base64")], { encoding: "utf8", timeout: 60_000, windowsHide: true, env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off", NO_COLOR: "1" } });
    if (go("exit 0").error) continue; // not installed
    shells++;
    for (const [command, program] of [
      // PowerShell holds a table back until the line ends: an `exit 1` behind it would throw it away.
      ["node -e 'process.exit(3)'; Get-Item nope | Measure-Object -Line # npm test", 3], ["node -e 'process.exit(0)'; 'a b' | Measure-Object -Word; Get-Item nope # npm test", 0],
      ["'a' | Measure-Object -Line; node -e 'process.exit(5)' # npm test", 5], ["& { node -e 'process.exit(4)' } # npm test", 4], ["node -e 'process.exit(0)'; echo done # npm test", 0], ["echo a; echo b # npm test", undefined],
    ] as const) {
      const asked = askExits(command, true), plain = go(command), said = go(asked.script), read = asked.read(said.stdout);
      const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
      assert.notEqual(asked.script, command, command);
      assert.deepEqual([said.status, lines(read.stdout)], [plain.status, lines(plain.stdout)], `${shell}: ${command}`);
      assert.deepEqual(read.exits, program === undefined ? undefined : { program }, `${shell}: ${command}`);
    }
  }
  if (!shells) t.skip("no PowerShell here");
});

test("E-1643: a test within a group, a loop or behind a \"!\" counts only where its end is the end of the line", { skip: windows && "bash" }, () => {
  // Every one of these ends with 0 though the test failed, or never ran (tried in a real bash).
  for (const [command, pipe] of [
    // An `exit` in a pipe, in the background or in brackets ends only a shell of its own.
    ["npm test; exit $? | cat"], ["npm test || exit 1 &"], ["npm test; exit $? &"], ["npm test || exit 1 && echo ok &"], ["{ npm test || exit 1; } | tail -3", [1, 0]], ["{ npm test; exit $?; } | tail -3"], ["{ npm test || exit 1; } &"], ["{ npm test || exit 1; } && echo ok &"],
    ["ls | { npm test || exit 1; }; echo done", [0]], ["npm test; ( exit $? ; ); echo done"], ["(npm test || exit 1); echo done"], ["npm test; { exit $? | cat; }; echo done", [0]], ["npm test || { exit 1 & }"], ["{ npm test; exit $?; } && { ls; pwd; } & sleep 0; echo done"],
    // One command may open two groups, and the ")" of a `case` pattern closes none.
    ["{ { npm test; exit $?; } | tail -3; }; echo done", [0]], ["( { npm test; exit $?; } | tail -3 ); echo done"], ["{ case a in a) ls;; esac; npm test; exit $?; } | cat; echo done", [0]], ["( case a in a) ls;; esac; npm test; exit $? ); echo done"],
    // A "!" turns the result round.
    ["! ls | npm test", [0, 1]], ["! { ls; npm test; }"], ["! ls | { cd .; npm test; }", [0, 1]], ["( ! ls | npm test )", [0]], ["ls | { ! ( cd .; npm test ); }", [0, 0]],
    // `set` in a group is gone behind it, and "set -e" does nothing in one whose result is asked for.
    ["{ set -o pipefail; npm test; } | cat", [1, 0]], ["{ set -e; npm test; echo x; } | cat", [1, 0]], ["{ set -e; npm test; echo x; } || true"], ["set -e; { npm test; echo x; } || true"], ["set -e; { npm test; echo x; } && echo y"],
    ["set -o pipefail; (set +o pipefail; npm test | tail -3)", [0]], ["set -e; f() { set +e; }; f; npm test; echo ok"], ["set -e; f() { cd .; npm test; echo z; }; f || true"], ["if false; then cd .\nset -e; fi; npm test; echo done"],
    // It may never have run, or not have been the last round.
    ["ls || npm test"], ["ls || { cd .; npm test; }"], ["ls || ls | npm test", [0, 0]], ["ls || (cd . && npm test)"], ["if exit 0; then ls; fi; npm test"], ["until ! exit 0; do ls; done; npm test"],
    ["f() { cd .; npm test; }"], ["f()\n{ cd .; npm test; }"], ["function f { cd .; npm test; }"], ["set -e; if false; then echo a\nnpm test; fi"], ["set -e; if ls; then echo a; else cd .\nnpm test; fi"], ["set -e; if ls x; then if ls; then cd .; fi\nnpm test; fi"], ["set -e; if ! if ls; then ls; fi; then cd .\nnpm test; fi"], ["set -e; while false; do cd .; npm test; done"], ["set -e; until ls; do cd .; npm test; done"],
    ["set -e; for f in $NONE; do cd .; npm test; done"], ["set -e; case x in y) cd .; npm test; echo;; esac"], ["set -e\nwhile ls; npm test; do sleep 0; break; done"], ["{ trap 'exit 0' EXIT; npm test; }"], ["if trap 'exit 0' EXIT; then ls; fi; npm test"],
    // A value that a name gets is a command, too, and the last one here.
    ["{ npm test; }; ( x=1 )"], ["ls | ( npm test; x=1 )", [0, 0]], ["npm test | tail -3; ( x=1 )", [1, 0]],
    // The shell tells the codes of its own last pipeline, not those of one in brackets.
    ["echo a | ( (set -e; npm test) | cat )", [0, 0]],
  ] as Array<[string, number[]?]>) assert.equal(passes(run(command, 0, pipe)), false, command);
  for (const [command, pipe] of [
    ["{ npm test || exit 1; } && echo ok"], ["npm test || exit 1; node s.js & sleep 1"], ["{ npm test || exit 1; }; echo done | cat", [0, 0]], ["{ npm test; exit $?; }"], ["cd . && { npm test || exit 1; }; echo done"], ["ls | cat; npm test || exit 1; echo done", [0]],
    ["if ls; then echo ok; fi; npm test"], ["for f in a b; do echo $f; done; npm test && echo ok"], ["set -e; (cd . && ls); npm test; echo done"], ["set -euo pipefail\nfor d in a b; do echo $d; done\nnpm test | tail -3\necho done", [0]],
    ["{ { npm test; }; }"], ["( ( npm test ) )"], ["case a in a) ls;; *) (cd .; ls);; esac; npm test; exit $?"], ["for d in a b; do (cd $d; pwd); done; npm test"], ["set -e; case a in a) ls;; esac; (ls; pwd); npm test; echo done"], ["while read l; do echo $l; done < a.txt; npm test"], ["if [ -f x ]; then echo done; fi && npm test"], ["f() { ls; }; f; npm test"], ["(cd web && npm test)"], ["{ cd web && npm test; }"], ["! grep -q TODO a.js; npm test"],
  ] as Array<[string, number[]?]>) assert.equal(passes(run(command, 0, pipe)), true, command);
});

test("E-1643: a test that the line itself gives a shell to run is not overlooked behind one that passed", () => {
  const overlooked = windows
    ? ["'npm test' | iex; pytest -q", "iex 'npm test'; pytest -q", "Set-Content t.ps1 'npm test'; ./t.ps1; pytest -q", "@'\nnpm test\n'@ | Out-File t.ps1\n. ./t.ps1\npytest -q", "@'\nnpm test\n'@ | pwsh -NoProfile -Command -\npytest -q",
      "$r = iex 'npm test'; pytest -q", "if ($a) { iex 'npm test' }; pytest -q"]
    : ["bash <<'X'\nnpm test\nX\npytest -q", "echo 'npm test' | bash\npytest -q", "cat <<X | sh -x\nnpm test\nX\npytest -q", "bash -s a b <<X\nnpm test\nX\npytest -q", "source <(echo 'npm test'); pytest -q", "docker compose exec app npm test; pytest -q",
      "cat > t.sh <<'X'\nnpm test\nX\nsh t.sh; pytest -q", "echo 'npm test' > t.sh; . ./t.sh; pytest -q", "echo 'npm test' | tee -a t.sh; ./t.sh; pytest -q",
      "x=$(eval \"npm test\"); pytest -q", "if bash -c 'npm test'; then ls; fi; pytest -q", "echo \"$(sh -c 'npm test')\"; pytest -q", "(CI=1 bash -c 'npm test'); pytest -q"];
  for (const command of overlooked) {
    assert.equal(passes(run(command, 0)), false, command);
    assert.match(deepCodeGate([edited, run(command, 0)]).why!, /which hides whether it passed/, command);
  }
  // As a text that is only written or shown, it runs nothing.
  const shown = windows ? ["Write-Output 'npm test'; pytest -q", "Set-Content notes.txt 'npm test'; gc notes.txt; pytest -q", "Set-Content t.ps1 'npm test'; ./other.ps1; pytest -q"]
    : ["cat > README.md <<'X'\nRun npm test.\nX\npytest -q", "echo 'npm test' > notes.txt; cat notes.txt; pytest -q", "git commit -m 'npm test is green'; pytest -q", "git commit -m 'do sh and npm test (bash npm test)'; pytest -q", "cat > t.sh <<'X'\nnpm test\nX\nbash other.sh; pytest -q", "echo hi | bash; pytest -q"];
  for (const command of shown) assert.equal(passes(run(command, 0)), true, command);
});

test("E-1643: a PowerShell line whose first word must come first is not asked", () => {
  for (const command of ["using namespace System.IO; [File]::ReadAllText('a') | Select-String b", "param($a) $a | Out-String", "#requires -Version 5\nls | select Name", "begin { 1 } end { 2 | Out-String }"]) assert.equal(askExits(command, true).script, command);
  for (const command of ["git push | Out-String", "ls | select Name", "node a.js; npm test"]) assert.notEqual(askExits(command, true).script, command);
  assert.equal(askExits("git push; echo done", true).script, "git push; echo done");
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
  assert.equal(exitsNote(0, { pipe: [141, 0] }), "", "`head` had seen enough");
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

test("E-1643: the shell is asked about every pipe: a commit that failed in front of `tail` is not done", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "e1643-git-")), git = (...args: string[]) => spawnSync("git", args, { cwd: ws, encoding: "utf8" });
  git("init", "-q"); git("config", "user.email", "t@example.test"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(ws, "notes.md"), "a\n");
  const tools = [...codeTools({ workspace: ws }), ...pcTools({ workspace: ws, shotsDir: ws })].filter((t) => t.name === "shell" || t.name === "run_command");
  const registry = createToolRegistry(tools), last = windows ? "Select-Object -Last 1" : "tail -1";
  const go = async (tool: string, command: string): Promise<StepRecord> => {
    const r = await registry.execute({ id: "1", name: tool, input: { command, cwd: ws } }, { signal: new AbortController().signal, now: Date.now, fetch });
    return step(tool, r.text.slice(0, 500), { command, cwd: ws }, { ok: !r.isError, ...(r.exits ? { exits: r.exits } : {}) });
  };
  for (const tool of ["shell", "run_command"]) {
    fs.appendFileSync(path.join(ws, "notes.md"), "b\n");
    const failed = await go(tool, `git commit -m notes | ${last}`);
    assert.equal(unsettledActions([failed]).length, 1, JSON.stringify(failed));
    assert.match(failed.output, /^exit code \d+ \((?:the programs of the pipe ended with 1, 0|its last program ended with 1)\)|^exit code 1/, "the model is told");
    git("add", "-A");
    const done = await go(tool, `git commit -m notes | ${last}`);
    assert.deepEqual(unsettledActions([failed, done]), [], JSON.stringify(done));
    assert.doesNotMatch(done.output, /ended with/);
  }
  fs.rmSync(ws, { recursive: true, force: true });
});
