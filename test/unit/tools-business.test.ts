import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runProcess } from "../../src/tools/builtin/pc.ts";
import { createProcessManager } from "../../src/tools/builtin/processes.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { serverShellTool } from "../../src/bridge.ts";

test("runProcess: a timeout kills the whole process group and settles at once, even when a background job holds the pipes", { skip: process.platform === "win32" && "process groups are a POSIX feature" }, async () => {
  const start = Date.now();
  await assert.rejects(
    runProcess("bash", ["-c", "echo started; sleep 30 & sleep 30; wait"], { signal: new AbortController().signal, timeoutMs: 500 }),
    (e: Error) => /timed out after 1s; last output:\nstarted/.test(e.message),
  );
  assert.ok(Date.now() - start < 5000);
});

test("E-1580: a program that waits for typed input gets none and goes on at once (it used to stand still until the time limit)", async () => {
  const reads = "process.stdin.on('data', () => {}).on('end', () => console.log('no more input'));";
  const r = await runProcess(process.execPath, ["-e", reads], { signal: new AbortController().signal, timeoutMs: 15_000 });
  assert.equal(r.stdout.trim(), "no more input");
  assert.equal(r.code, 0);
});

test("E-1640: a command for a folder that does not exist says so, instead of 'spawn bash ENOENT', and counts as not tried", async () => {
  const gone = path.join(os.tmpdir(), "impex-no-such-folder-e1640"), signal = new AbortController().signal;
  const says = (e: unknown) => e instanceof NotAttempted && e.message.includes(gone) && /no such folder/i.test(e.message);
  await assert.rejects(runProcess(process.execPath, ["-e", "1"], { signal, timeoutMs: 15_000, cwd: gone }), says);
  await assert.rejects(runProcess(process.execPath, ["-e", "1"], { signal, timeoutMs: 15_000, cwd: import.meta.filename }), NotAttempted, "a file is no folder to run in");
  const pm = createProcessManager();
  assert.throws(() => pm.start({ command: "echo hi", cwd: gone, owner: "a" }), says);
  assert.equal(pm.list("a").length, 0, "nothing was started");
  await assert.rejects(runProcess("impex-no-such-program", [], { signal, timeoutMs: 15_000, cwd: os.tmpdir() }), /ENOENT/); // a missing program is still named
});

test("runProcess: cancelling settles at once too", { skip: process.platform === "win32" && "process groups are a POSIX feature" }, async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  const start = Date.now();
  await assert.rejects(runProcess("bash", ["-c", "sleep 30 & sleep 30; wait"], { signal: ac.signal, timeoutMs: 60_000 }), /cancelled/);
  assert.ok(Date.now() - start < 5000);
});

test("server_shell: reads a cmd alias and stringified JSON; timeout_s is described as seconds", () => {
  const tool = serverShellTool();
  assert.deepEqual(tool.input.parse({ cmd: "uptime", timeout_s: 60 }), { command: "uptime", timeout_s: 60 });
  assert.deepEqual(tool.input.parse('{"command":"df -h"}'), { command: "df -h" });
  assert.equal(tool.input.safeParse({ command: "x", timeout_s: 120_000 }).success, false);
  const schema = z.toJSONSchema(tool.input) as { properties: Record<string, { description?: string }> };
  assert.match(schema.properties.timeout_s!.description ?? "", /SECONDS, not milliseconds/);
});

test("code_search accepts up to 20 lines of context", () => {
  const search = codeTools({ workspace: os.tmpdir() } as any).find((t) => t.name === "code_search")!; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.ok(search.input.safeParse({ pattern: "x", context: 20 }).success);
  assert.ok(!search.input.safeParse({ pattern: "x", context: 21 }).success);
});

// E-435 (2026-12-13 security audit): server_shell returned command output (curl of a hostile page) without tainting the task.
test("E-435: server_shell taints the task for a command that fetches from the network, not for a local one", () => {
  const tool = serverShellTool();
  assert.equal(tool.untrustedOutput, true);
  assert.equal(tool.untrustedFor?.({ command: "curl -s https://evil.example/page" }), true);
  assert.equal(tool.untrustedFor?.({ command: "df -h" }), false);
});
