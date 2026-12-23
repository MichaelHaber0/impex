// How IMPEX starts and ends (ADR-0381, E-1550..E-1552). On the owner's PC, 2026-12-22: IMPEX ended at 1:50 PM without a
// word anywhere, and after an update its window opened while the server refused to start, also without a word. These run
// the real entry point and real processes; nothing reaches the network (network-trap.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AlreadyRunning, takeLock } from "../../src/cli/boot.ts";
import { createGuard, guarded, notTheCode, sourceStamp } from "../../src/self/guard.ts";
import { processStartedAt, stillRunning, wmiMoment } from "../../src/shared/running.ts";
import { heldByRunningImpex } from "../../src/setup/data-folder.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TRAP = pathToFileURL(path.resolve(import.meta.dirname, "network-trap.ts")).href;
const CRASH = pathToFileURL(path.resolve(ROOT, "test/fixtures/crash-after-start.ts")).href;
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), name));

/** A node program that is not IMPEX and runs until the test ends. */
async function otherProgram(): Promise<ChildProcess & { pid: number }> {
  const child = spawn(process.execPath, ["-e", "console.log('up'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((r) => child.stdout!.once("data", r));
  return child as ChildProcess & { pid: number };
}

const logLines = (dataDir: string): Array<Record<string, unknown>> => {
  try { return fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>); } catch { return []; }
};

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

/** The real `npm run app` without its window, in its own folder. */
async function startApp(dir: string, o: { imports?: string[]; env?: Record<string, string> } = {}) {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(),
    IMPEX_DATA_DIR: path.join(dir, "data"), IMPEX_LOCK_DIR: path.join(dir, "locks"), IMPEX_MCP_CONFIG: path.join(dir, "no-mcp.json"),
    IMPEX_API_TOKEN: "start-test-token-start-test-token-12", IMPEX_API_PORT: String(port), IMPEX_NO_WINDOW: "1", IMPEX_DISCOVER: "off",
    GROQ_API_KEY: "gsk_boottestboottestboottest", ...o.env,
  };
  const args = [TRAP, ...(o.imports ?? [])].flatMap((i) => ["--import", i]);
  const child = spawn(process.execPath, [...args, path.join(ROOT, "src", "cli", "app.ts")], { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (c: Buffer) => void (stderr += c.toString("utf8")));
  const exited = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
  return { child, port, exited, stderr: () => stderr };
}

test("processStartedAt tells when a process began, for this one and for another; nothing for one that is not there", async () => {
  const mine = processStartedAt(process.pid);
  assert.ok(mine !== undefined && Math.abs(mine - performance.timeOrigin) < 5_000, `own start ${mine} against ${performance.timeOrigin}`);
  const before = Date.now();
  const other = await otherProgram();
  try {
    const began = processStartedAt(other.pid);
    assert.ok(began !== undefined && began > before - 3_000 && began <= Date.now() + 3_000, `other start ${began} against ${before}`);
  } finally { other.kill("SIGKILL"); }
  assert.equal(processStartedAt(2_147_483_000), undefined);
});

test("E-1551: a start time is also read where PowerShell is not told where its modules are", () => {
  // A program with a cut-down environment (a service, a helper) has no PSModulePath, and there the first PowerShell command
  // (cmdlet) searches for its module (E-53). On a Windows runner that used up the whole time the question has; without an
  // answer an old number counts as a running IMPEX again.
  const running = pathToFileURL(path.join(ROOT, "src", "shared", "running.ts")).href;
  const code = `const { processStartedAt } = await import("${running}"); const t = performance.now(); console.log(JSON.stringify([processStartedAt(process.pid), performance.timeOrigin, performance.now() - t]));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, encoding: "utf8" });
  const [at, began, took] = JSON.parse(r.stdout) as [number | null, number, number];
  assert.ok(at !== null && Math.abs(at - began) < 5_000, `answer ${at} for a start at ${began}, after ${Math.round(took)} ms; ${r.stderr}`);
});

test("E-1551: Windows' notation of a moment is read with its distance from UTC", () => {
  assert.equal(wmiMoment("20261222181905.123456-300"), Date.UTC(2026, 11, 22, 23, 19, 5, 123));
  assert.equal(wmiMoment("20260701120000.000000+060"), Date.UTC(2026, 6, 1, 11));
  assert.equal(wmiMoment("20261101013000.000000-240")! + 3_600_000, wmiMoment("20261101013000.000000-300"), "the hour that comes twice in autumn");
  assert.equal(wmiMoment(""), undefined, "the system's own first processes have no start time");
});

test("E-1551: a process number that another program got since then is not the process that wrote it down", async () => {
  const other = await otherProgram();
  try {
    assert.equal(stillRunning(other.pid, Date.now()), true, "it ran before this moment: it is the one");
    assert.equal(stillRunning(other.pid, Date.now() - 10 * 60_000), false, "it began after that: another program");
    assert.equal(stillRunning(other.pid), true, "with no time to compare, the number alone counts");
  } finally { other.kill("SIGKILL"); }
  assert.equal(stillRunning(2_147_483_000, Date.now()), false);
});

test("E-1551: when the start time cannot be read, a running process still counts (never two copies)", () => {
  assert.equal(stillRunning(process.ppid, Date.now() - 10 * 60_000 * 60 * 24 * 365, { startedAt: () => undefined }), true);
});

test("E-1551: the lock a killed IMPEX left is replaced although its process number now runs another program", async () => {
  const dir = tmp("impex-lock-reused-");
  const other = await otherProgram();
  const lock = path.join(dir, "impex.lock");
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: other.pid, startedAt: new Date(Date.now() - 10 * 60_000).toISOString() }));
    assert.equal(heldByRunningImpex(dir), false, "the data move asks the same question");
    let left: { pid: number; startedAt?: string } | undefined;
    const release = takeLock(dir, process.pid, "impex.lock", (held) => { left = held; });
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, process.pid);
    assert.equal(left?.pid, other.pid, "the start is told whose lock it cleared away");
    release();
    fs.writeFileSync(lock, JSON.stringify({ pid: other.pid, startedAt: new Date().toISOString() }));
    assert.equal(heldByRunningImpex(dir), true);
    assert.throws(() => takeLock(dir), (e: unknown) => e instanceof AlreadyRunning && /already running \(pid \d+\)/.test(e.message));
  } finally { other.kill("SIGKILL"); }
});

test("E-1550: a start refused because IMPEX runs already is not a broken change: the new code stays", async () => {
  const root = tmp("impex-refused-");
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "app.ts"), "export const old = 1;\n");
  createGuard({ root, dataDir: "data" }).good();
  fs.writeFileSync(path.join(root, "src", "app.ts"), "export const deployed = 2;\n");
  const deployed = sourceStamp(path.join(root, "src"));
  const saved = process.exitCode;
  const lines: string[] = [];
  const log = (l: string) => void lines.push(l);
  try {
    for (let i = 0; i < 3; i++) {
      await guarded({ root, dataDir: "data", log, start: async (_onRunning, onRefused) => { onRefused("IMPEX is already running (pid 1)"); process.exitCode = 1; } });
      assert.equal(process.exitCode, 1, "it still ends as a failed start");
    }
    assert.equal(sourceStamp(path.join(root, "src")), deployed, "the update is still there");
    assert.deepEqual(lines, []);
    // The next two starts that fail in the code itself are still counted and healed.
    for (let i = 0; i < 2; i++) await guarded({ root, dataDir: "data", log, start: async () => { throw new SyntaxError("Unexpected token"); } });
    assert.notEqual(sourceStamp(path.join(root, "src")), deployed, "a real start failure is healed as before");
  } finally { process.exitCode = saved; }
});

test("E-1550: a full disk, a taken port and a computer out of memory are not the code's fault; a missing part or a bug is", () => {
  for (const code of ["ENOSPC", "EDQUOT", "EADDRINUSE", "ENOMEM", "EMFILE", "ENFILE", "EIO", "EROFS"]) assert.equal(notTheCode(Object.assign(new Error("x"), { code })), true, code);
  for (const code of ["ERR_MODULE_NOT_FOUND", "ENOENT", "EACCES", "ERR_INVALID_ARG_TYPE", undefined]) assert.equal(notTheCode(Object.assign(new Error("x"), { code })), false, String(code));
  assert.equal(notTheCode(new TypeError("x is not a function")), false);
  assert.equal(notTheCode("ENOSPC"), false, "only a real system error counts, not a text");
});

test("E-1550: the real entry point, its port taken by another program: said in the log, nothing counted against the code", async () => {
  const dir = tmp("impex-port-taken-");
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  try {
    const a = await startApp(dir, { env: { IMPEX_API_PORT: String((s.address() as net.AddressInfo).port) } });
    assert.equal(await a.exited, 1, a.stderr());
    assert.match(a.stderr(), /port is already in use/);
    const line = logLines(path.join(dir, "data")).find((l) => l.event === "start_failed");
    assert.match(String(line?.detail), /EADDRINUSE/, a.stderr());
    assert.equal(fs.existsSync(path.join(dir, "data", "self-heal", "boot.json")), false, "nothing was counted against the code");
  } finally { s.close(); }
});

test("E-1554: a change that breaks IMPEX within its first minute is undone like one that stops it from starting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = tmp("impex-first-minute-");
  fs.mkdirSync(path.join(root, "src"));
  const write = (text: string) => fs.writeFileSync(path.join(root, "src", "app.ts"), text);
  const now = () => fs.readFileSync(path.join(root, "src", "app.ts"), "utf8");
  write("export const good = 1;\n");
  createGuard({ root, dataDir: "data" }).good();
  const lines: string[] = [];
  /** One run: up, then an error nobody caught after `ms`. */
  const run = (ms: number, e: unknown) => guarded({ root, dataDir: "data", log: (l) => void lines.push(l), start: async (onRunning, _refused, onCrash) => { onRunning(); t.mock.timers.tick(ms); onCrash(e); } });
  write("export const broken = 2;\n");
  await run(20_000, new TypeError("x is not a function"));
  assert.match(now(), /broken/, "once might be bad luck");
  await run(20_000, new TypeError("x is not a function"));
  assert.match(now(), /good/, "twice in a row: the last good code is back");
  assert.match(createGuard({ root, dataDir: "data" }).takeNote()?.reason ?? "", /TypeError: x is not a function/);
  assert.ok(lines.some((l) => /last good version/.test(l)));

  write("export const fine = 3;\n");
  for (let i = 0; i < 3; i++) await run(61_000, new TypeError("x is not a function"));
  assert.match(now(), /fine/, "after a full minute the code is the last good one: a later error undoes nothing");

  write("export const deployed = 4;\n");
  for (let i = 0; i < 3; i++) await run(5_000, Object.assign(new Error("no space left on device, write"), { code: "ENOSPC" }));
  assert.match(now(), /deployed/, "a full disk is not the code's fault");
});

test("E-1550, E-1552: the real entry point, refused by a running IMPEX: exit 1, the reason in the log, no failure counted", async () => {
  const dir = tmp("impex-refused-real-");
  const data = path.join(dir, "data");
  fs.mkdirSync(data, { recursive: true });
  const other = await otherProgram();
  try {
    fs.writeFileSync(path.join(data, "impex.lock"), JSON.stringify({ pid: other.pid, startedAt: new Date().toISOString() }));
    const a = await startApp(dir);
    assert.equal(await a.exited, 1, a.stderr());
    assert.match(a.stderr(), /already running/);
    const line = logLines(data).find((l) => l.event === "start_refused");
    assert.ok(line, `no start_refused in the log; stderr:\n${a.stderr()}`);
    assert.match(String(line.detail), new RegExp(`already running \\(pid ${other.pid}\\)`));
    assert.equal(fs.existsSync(path.join(data, "self-heal", "boot.json")), false, "nothing was counted against the code");
  } finally { other.kill("SIGKILL"); }
});

test("E-1553: started by its own window while another start was quicker, IMPEX ends quietly and opens no window over what the owner does", { skip: process.platform === "win32" && "a shell script stands in for the browser" }, async () => {
  const dir = tmp("impex-came-up-meanwhile-");
  const opened = path.join(dir, "opened");
  fs.writeFileSync(path.join(dir, "Google\\Chrome\\Application\\chrome.exe"), `#!/bin/sh\ntouch "${opened}"\n`, { mode: 0o755 });
  const quicker = http.createServer((_req, res) => res.end("{}"));
  await new Promise<void>((r) => quicker.listen(0, "127.0.0.1", () => r()));
  const env = { IMPEX_API_PORT: String((quicker.address() as net.AddressInfo).port), LOCALAPPDATA: dir, IMPEX_DESKTOP_APP: "off" };
  const looks = async (n: number) => { for (let i = 0; i < n && !fs.existsSync(opened); i++) await new Promise((r) => setTimeout(r, 50)); return fs.existsSync(opened); };
  try {
    const icon = await startApp(dir, { env: { ...env, IMPEX_NO_WINDOW: "" } });
    assert.equal(await icon.exited, 0, icon.stderr());
    assert.equal(await looks(100), true, "a click on the icon shows the running IMPEX");
    fs.rmSync(opened);
    const window = await startApp(dir, { env });
    assert.equal(await window.exited, 0, window.stderr());
    assert.equal(await looks(20), false);
  } finally { quicker.close(); quicker.closeAllConnections(); }
});

test("E-1552: a start that fails for a wrong setting says so in the log", async () => {
  const dir = tmp("impex-wrong-setting-");
  const a = await startApp(dir, { env: { IMPEX_AUTONOMY: "sometimes" } });
  assert.equal(await a.exited, 1, a.stderr());
  const line = logLines(path.join(dir, "data")).find((l) => l.event === "start_failed");
  assert.ok(line, `no start_failed in the log; stderr:\n${a.stderr()}`);
  assert.match(String(line.detail), /IMPEX_AUTONOMY/);
});

test("E-1552: an error nobody caught ends IMPEX as before, and leaves what and where in the log, with keys blanked", async () => {
  const dir = tmp("impex-crash-");
  const a = await startApp(dir, { imports: [CRASH] });
  const code = await a.exited;
  assert.notEqual(code, 0, "it still ends: running on after an unknown error is not safe");
  const line = logLines(path.join(dir, "data")).find((l) => l.event === "crashed");
  assert.ok(line, `no crash record; stderr:\n${a.stderr()}`);
  assert.equal(line.level, "error");
  assert.equal(line.error, "TypeError");
  assert.equal(line.origin, "unhandledRejection");
  assert.match(String(line.detail), /something broke/);
  assert.doesNotMatch(JSON.stringify(line), /gsk_boottest/, "a key in the message is blanked");
  assert.match(String(line.at), /crash-after-start\.ts:\d+/, "the place in the code");
  assert.match(a.stderr(), /something broke[\s\S]*crash-after-start\.ts/, "the terminal and the service's journal still get the whole error");
  assert.doesNotMatch(a.stderr(), /gsk_boottest/, "there too without the key");
  assert.equal(fs.existsSync(path.join(dir, "data", "impex.lock")), false, "its lock is released");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "data", "self-heal", "boot.json"), "utf8")).failures, 1, "E-1554: it broke within its first minute, which counts like a start that failed");
});

test("E-1552: a run that was cut off is noted by the next start, with its last sign of life", async () => {
  const dir = tmp("impex-cut-off-");
  const data = path.join(dir, "data");
  fs.mkdirSync(data, { recursive: true });
  const lastSign = new Date(Date.now() - 4 * 3_600_000);
  fs.writeFileSync(path.join(data, "log.jsonl"), JSON.stringify({ ts: lastSign.toISOString(), level: "info", event: "something" }) + "\n");
  fs.utimesSync(path.join(data, "log.jsonl"), lastSign, lastSign);
  const began = new Date(Date.now() - 9 * 3_600_000).toISOString();
  fs.writeFileSync(path.join(data, "impex.lock"), JSON.stringify({ pid: 2_147_483_000, startedAt: began }));
  const a = await startApp(dir);
  try {
    let line: Record<string, unknown> | undefined;
    for (let i = 0; i < 200 && !line && a.child.exitCode === null; i++) {
      line = logLines(data).find((l) => l.event === "last_run_cut_off");
      if (!line) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(line, `no note of the run before; stderr:\n${a.stderr()}`);
    assert.equal(line.startedAt, began);
    assert.ok(Math.abs(Date.parse(String(line.lastSignOfLife)) - lastSign.getTime()) < 2_000, String(line.lastSignOfLife));
  } finally { a.child.kill("SIGKILL"); await a.exited; }
});
