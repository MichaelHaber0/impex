// E-374 (ADR-0285): a goal that wrote a program is not done until something showed the program working, not only running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { StepRecord } from "../../src/brain/agent.ts";
import { exercisesProgram } from "../../src/brain/code-modes.ts";
import { writesSource } from "../../src/brain/evidence.ts";
import { MAX_PROGRAM_REFUSALS, programState } from "../../src/goals/acceptance.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const step = (o: Partial<StepRecord>): StepRecord => ({ tool: "x", input: {}, ok: true, output: "", latencyMs: 1, risk: "reversible", ...o });
const cmd = (command: string, output: string, ok = true, tool = "run_command") => step({ tool, input: { command }, output, ok });

test("starting a program or seeing its process is not a run that exercised it (run 4)", () => {
  for (const c of [
    "Start-Process .\\dist\\VoidRunner.exe; Start-Sleep 8; Get-Process VoidRunner",
    "start \"\" dist\\VoidRunner.exe",
    "nohup python main.py > run.log 2>&1 &",
    "python main.py &",
    "tasklist | findstr VoidRunner",
    "pgrep -f main.py",
  ]) assert.equal(exercisesProgram(cmd(c, "exit code 0\nHandles  NPM(K)  VoidRunner")), false, c);
  assert.equal(exercisesProgram(cmd("python -m py_compile main.py", "exit code 0")), false, "a syntax check does not run the program");
  assert.equal(exercisesProgram(cmd("npx tsc --noEmit", "exit code 0")), false, "a typecheck does not run the program");
  assert.equal(exercisesProgram(cmd("pyinstaller --onefile main.py", "exit code 0\nBuilding EXE")), false, "a build does not run the program");
  assert.equal(exercisesProgram(cmd("pip install pygame", "exit code 0\nSuccessfully installed")), false);
  assert.equal(exercisesProgram(step({ tool: "run_checks", input: { kind: "typecheck" }, output: "PASSED: tsc" })), false);
});

test("a passing test run, or the program run in the foreground to a clean end, exercised it", () => {
  assert.equal(exercisesProgram(cmd("pytest -q", "exit code 0\n12 passed")), true);
  assert.equal(exercisesProgram(cmd("cd game && python -m unittest", "exit code 0\nOK")), true);
  assert.equal(exercisesProgram(cmd("npm test", "exit code 0\n# pass 5", true, "shell")), true);
  assert.equal(exercisesProgram(step({ tool: "run_checks", input: { kind: "test" }, output: "PASSED: node --test" })), true);
  assert.equal(exercisesProgram(cmd("$env:SDL_VIDEODRIVER='dummy'; python main.py --selftest 120", "exit code 0\nframe 120: state=playing score=40")), true);
  assert.equal(exercisesProgram(cmd("& \"C:\\Users\\m\\Desktop\\VoidRunner\\VoidRunner.exe\" --selftest", "exit code 0\nselftest ok: menu -> play -> pause")), true);
  assert.equal(exercisesProgram(cmd("node cli.js --help", "exit code 0\nUsage: cli [options]")), true);
  assert.equal(exercisesProgram(cmd("bash backup.sh --dry-run", "exit code 0\nwould copy 12 files", true, "shell")), true);
  assert.equal(exercisesProgram(cmd("powershell -File .\\tidy.ps1 -WhatIf", "exit code 0\nWhat if: Moving 3 files")), true);
});

test("a run that crashed, failed, printed nothing or ran only part of the tests does not count", () => {
  assert.equal(exercisesProgram(cmd("python main.py", "exit code 0\nTraceback (most recent call last):\n  File \"main.py\"")), false);
  assert.equal(exercisesProgram(cmd("python main.py", "exit code 1\nboom", false)), false);
  assert.equal(exercisesProgram(cmd("python main.py", "exit code 0")), false, "nothing came back to show what it did");
  assert.equal(exercisesProgram(cmd("pytest; echo done", "exit code 0\n1 failed\ndone")), false, "the exit code is echo's, not the tests'");
  assert.equal(exercisesProgram(step({ tool: "run_checks", input: { kind: "test" }, output: "FAILED (exit code 1): node --test", ok: false })), false);
});

test("program state: a source change needs a later exercise; one before the change does not count", () => {
  const write = (p: string) => step({ tool: "write_file", input: { path: p, content: "x" } });
  assert.equal(writesSource(write("src/main.py")), true);
  assert.equal(writesSource(write("notes/plan.md")), false, "a document is not program source");
  assert.equal(writesSource(step({ tool: "edit_code", input: { path: "game.ts" }, ok: false })), false, "a failed edit changed nothing");
  const run = cmd("pytest", "exit code 0\n3 passed");
  assert.equal(programState(undefined, [run]), undefined, "no program written: nothing to check");
  assert.equal(programState(undefined, [write("main.py")]), "unexercised");
  assert.equal(programState(undefined, [write("main.py"), run]), "exercised");
  assert.equal(programState(undefined, [run, write("main.py")]), "unexercised");
  assert.equal(programState("unexercised", [run]), "exercised", "carried over from an earlier session");
  assert.equal(programState("exercised", [write("ui.py")]), "unexercised");
});

// ---------------------------------------------------------------- the goal worker

const signal = new AbortController().signal;
function tools(): Tool<any>[] {
  const writeFile: Tool<{ path: string; content: string }> = {
    name: "write_file", description: "Write a file", risk: "reversible",
    input: z.object({ path: z.string(), content: z.string() }).strict(),
    run: async ({ path }) => `Wrote ${path}.`,
  };
  const runCommand: Tool<{ command: string }> = {
    name: "run_command", description: "Run a command", risk: "reversible",
    input: z.object({ command: z.string() }).strict(),
    run: async ({ command }) => (/Start-Process/.test(command) ? "exit code 0\n  Id ProcessName\n4242 VoidRunner" : "exit code 0\nselftest ok: menu -> play -> pause -> game over at 90 s"),
  };
  return [writeFile, runCommand];
}
const turn = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const write = turn("w", "write_file", { path: "VoidRunner/main.py", content: "import pygame" });
const started = turn("s", "run_command", { command: "Start-Process .\\dist\\VoidRunner.exe; Start-Sleep 8; Get-Process VoidRunner" });
const selftest = turn("t", "run_command", { command: "$env:SDL_VIDEODRIVER='dummy'; python VoidRunner/main.py --selftest 600" });
const done: FakeStep = { reply: "Built and verified: the game is running.\nGOAL: done" };
const plan = turn("p", "update_plan", { goal: "a playable game", steps: [{ title: "Write main.py", status: "in_progress" }, { title: "Check that it runs", status: "pending" }] });
const FULL = { IMPEX_AUTONOMY: "full" };

test("the goal worker refuses 'done' for a program only started, then ends blocked rather than done (run 4)", async () => {
  const { app } = testApp({ gemini: [plan, write, ...Array.from({ length: 20 }, (_, i) => (i % 2 ? done : started))] }, FULL, { extraTools: tools() });
  const goal = app.goals.add({ title: "Void Runner", objective: "Build a small shooter game", maxRounds: 5 });
  for (let i = 0; i < MAX_PROGRAM_REFUSALS; i++) {
    await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
    const g = app.goals.get(goal.id)!;
    assert.equal(g.status, "active", `round ${i + 1}`);
    assert.match(g.notes, /"GOAL: done" was refused\. The program was changed and never run/);
    assert.equal(g.program, "unexercised");
  }
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
  const g = app.goals.get(goal.id)!;
  assert.equal(g.status, "blocked");
  assert.match(g.notes, /Not verified: the program was never run/);
  app.close();
});

test("the same goal is done once a foreground self-test run exercised the program after its last change", async () => {
  const { app } = testApp({ gemini: [plan, write, started, selftest, done] }, FULL, { extraTools: tools() });
  const goal = app.goals.add({ title: "Void Runner", objective: "Build a small shooter game", maxRounds: 3 });
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
  const g = app.goals.get(goal.id)!;
  assert.equal(g.program, "exercised");
  assert.equal(g.status, "done");
  app.close();
});
