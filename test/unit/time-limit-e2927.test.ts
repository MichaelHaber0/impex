// E-2927: a test run, a build or an install gets minutes without being asked, and a command stopped at its limit says which
// limit it was and how far it can go.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LONG_RUN_S, outOfTime, timeLimit } from "../../src/shell/time-limit.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { pcTools, type PcExec } from "../../src/tools/builtin/pc.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";

test("a test run, a build or an install may take ten minutes; anything else keeps the usual limit; what the call asks for wins", () => {
  for (const command of ["npm test", "cd app && npm test 2>&1 | tail -20", "npx vitest run", "npx tsc --noEmit", "python -m pytest -q", "pytest tests/", "cargo test", "npm install", "npm ci", "pip install pygame",
    "python -m pip install -r requirements.txt", "git clone https://example.com/x.git", "npm run build", "dotnet test", "go test ./..."]) {
    assert.equal(timeLimit(command, undefined, 60), LONG_RUN_S, command);
    assert.equal(timeLimit(command, 30, 60), 30, command);
    assert.equal(timeLimit(command, 900, 120), 900, command);
  }
  for (const command of ["dir", "git status", "Get-ChildItem -Recurse", "node app.js", "python game.py", "echo installed", "npm run dev", "ping example.com", "ssh host uptime"]) {
    assert.equal(timeLimit(command, undefined, 60), 60, command);
    assert.equal(timeLimit(command, undefined, 120), 120, command);
  }
});

test("a command that never ends by itself does not hold a job for ten minutes, whatever stands before it", () => {
  for (const command of ["npx tsc -w", "npx vitest --watch", "npm run build:watch", "npm test -- --watchAll", "npm ci && npm start", "npm run build && npm run dev", "yarn install; yarn serve"]) assert.equal(timeLimit(command, undefined, 60), 60, command);
  for (const command of ["npm test -- --watch=false", "npm test -- --no-watch", "npm test -w packages/app", "npm run build -- --watchAll=false"]) assert.equal(timeLimit(command, undefined, 60), LONG_RUN_S, command);
});

test("a command stopped at its limit says which limit and how far it can go; any other failure is left as it is", () => {
  const stopped = (s: number) => new Error(`timed out after ${s}s; last output:\n42 tests so far`);
  assert.match((outOfTime(stopped(60), 60, undefined, 600) as Error).message, /^timed out after 60s; last output:\n42 tests so far\n\[Stopped at 60 s, the limit when timeout_s is not given\. timeout_s can be up to 600\.\]$/);
  assert.match((outOfTime(stopped(600), 600, undefined, 900) as Error).message, /\[Stopped at 600 s, the limit for a test run, a build or an install\. timeout_s can be up to 900\.\]$/);
  assert.match((outOfTime(stopped(180), 180, 180, 600) as Error).message, /\[Stopped at 180 s\. timeout_s can be up to 600\.\]$/);
  assert.match((outOfTime(stopped(600), 600, 600, 600) as Error).message, /\[Stopped at 600 s\. That is the most this tool waits: run a smaller part of it\.\]$/);
  const other = new Error("spawn bash ENOENT");
  assert.equal(outOfTime(other, 60, undefined, 600), other);
  assert.equal((outOfTime(new Error("cancelled"), 60, undefined, 600) as Error).message, "cancelled");
  assert.equal(outOfTime("text", 60, undefined, 600), "text");
});

function tools(platform: NodeJS.Platform, exec?: PcExec) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-time-"));
  const ctx = { signal: new AbortController().signal, now: () => 42, fetch: globalThis.fetch };
  const pc = createToolRegistry(pcTools({ workspace: path.join(dir, "workspace"), shotsDir: path.join(dir, "shots"), now: () => 42, platform, ...(exec ? { exec } : {}) }));
  const code = createToolRegistry(codeTools({ workspace: path.join(dir, "workspace"), platform, ...(exec ? { exec } : {}) }));
  return { run: (input: object) => pc.execute({ id: "1", name: "run_command", input }, ctx), shell: (input: object) => code.execute({ id: "1", name: "shell", input }, ctx) };
}

test("run_command and shell give a test run ten minutes and a listing the usual one or two", async () => {
  for (const platform of ["win32", "linux"] as const) {
    const limits: number[] = [];
    const t = tools(platform, async (_script, o) => { limits.push(o.timeoutMs); return { stdout: "", stderr: "", code: 0 }; });
    await t.run({ command: "npm test" });
    await t.run({ command: "git status" });
    await t.run({ command: "npm test", timeout_s: 45 });
    await t.shell({ command: "npx vitest run" });
    await t.shell({ command: "git status" });
    await t.shell({ command: "npm install", timeout_s: 900 });
    assert.deepEqual(limits, [600_000, 60_000, 45_000, 600_000, 120_000, 900_000], platform);
  }
});

test("a command that really runs out of time says so with its limit", { skip: process.platform === "win32" ? "bash only" : false }, async () => {
  const t = tools(process.platform);
  for (const r of [await t.run({ command: "echo started; sleep 20", timeout_s: 1 }), await t.shell({ command: "echo started; sleep 20", timeout_s: 1 })]) {
    assert.equal(r.isError, true);
    assert.match(r.text, /timed out after 1s; last output:\nstarted\n\[Stopped at 1 s\. timeout_s can be up to (?:600|900)\.\]/);
  }
});
