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
import { lastSignOfLife, placeOf } from "../../src/self/last-words.ts";
import { helperFiles, SERVICE_RESTART_CODE } from "../../src/self/restart.ts";
import { explain } from "../../src/setup/friendly.ts";
import { JsonFileUnreadable } from "../../src/shared/json-store.ts";
import { processStartedAt, psStarts, stillRunning, wmiMoment } from "../../src/shared/running.ts";
import { TURNED_AWAY_CODE } from "../../src/shared/stopping.ts";
import { heldByRunningImpex } from "../../src/setup/data-folder.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TRAP = pathToFileURL(path.resolve(import.meta.dirname, "network-trap.ts")).href;
const CRASH = pathToFileURL(path.resolve(ROOT, "test/fixtures/crash-after-start.ts")).href;
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), name));
/** For a guarded start inside this process: a failed one ends the program it runs in, and here that is the test. */
const exit = () => {};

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

test("E-2523: on a Mac ps says when a process began (there a lock of a killed IMPEX kept the app from starting once its number was given out again)", () => {
  assert.deepEqual([...psStarts("  812 Mon Dec 28 20:12:20 2026\n 6518 Fri Jan  1 00:00:01 2027    \nnonsense\n")], [[812, Date.UTC(2026, 11, 28, 20, 12, 20)], [6518, Date.UTC(2027, 0, 1, 0, 0, 1)]]);
  assert.equal(psStarts("").size, 0);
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
    fs.writeFileSync(lock, JSON.stringify({ pid: other.pid, startedAt: new Date(Date.now() - 30_000).toISOString() }));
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

test("E-1712: of two starts that find the same lock left behind, only one gets it", async () => {
  const dir = tmp("impex-lock-race-");
  const lock = path.join(dir, "impex.lock");
  const quicker = await otherProgram(); // the other start
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: 2_147_483_000, startedAt: new Date().toISOString() })); // not older than this computer's start: such a lock is not asked about
    let asked = 0;
    const alive = (pid: number, since?: number) => {
      if (asked++) return stillRunning(pid, since);
      fs.rmSync(lock); // it takes the lock while this one still asks who holds the old number (a second or more on Windows)
      fs.writeFileSync(lock, JSON.stringify({ pid: quicker.pid, startedAt: new Date().toISOString() }));
      return false;
    };
    let left: unknown;
    assert.throws(() => takeLock(dir, process.pid, "impex.lock", (held) => { left = held; }, alive), (e: unknown) => e instanceof AlreadyRunning);
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, quicker.pid, "the lock of the quicker one is still there");
    assert.equal(left, undefined, "this start cleared nothing away");
  } finally { quicker.kill("SIGKILL"); }
});

test("E-1712: a lock that is being written at this moment is not one left behind; an empty one that stays empty is", async () => {
  const dir = tmp("impex-lock-empty-");
  const lock = path.join(dir, "impex.lock");
  const code = `const fs = require("node:fs"), fd = fs.openSync(${JSON.stringify(lock)}, "wx"); console.log("open");
    setTimeout(() => { fs.writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })); fs.closeSync(fd); }, 50); setInterval(() => {}, 1000);`;
  const other = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise((r) => other.stdout.once("data", r));
    assert.throws(() => takeLock(dir), (e: unknown) => e instanceof AlreadyRunning);
  } finally { other.kill("SIGKILL"); }
  fs.writeFileSync(lock, ""); // the disk was full just then
  takeLock(dir)();
  assert.equal(fs.existsSync(lock), false);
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
      await guarded({ root, dataDir: path.join(root, "data"), log, exit, start: async (_onRunning, onFailed) => { onFailed("IMPEX is already running (pid 1)", true); process.exitCode = TURNED_AWAY_CODE; } });
      assert.equal(process.exitCode, TURNED_AWAY_CODE, "it still ends as a failed start");
    }
    assert.equal(sourceStamp(path.join(root, "src")), deployed, "the update is still there");
    assert.deepEqual(lines, []);
    // The next two starts that fail in the code itself are still counted and healed.
    for (let i = 0; i < 2; i++) await guarded({ root, dataDir: path.join(root, "data"), log, exit, start: async () => { throw new SyntaxError("Unexpected token"); } });
    assert.notEqual(sourceStamp(path.join(root, "src")), deployed, "a real start failure is healed as before");
  } finally { process.exitCode = saved; }
});

test("E-1550: a full disk, a taken port and a computer out of memory are not the code's fault; a missing part or a bug is", () => {
  for (const code of ["ENOSPC", "EDQUOT", "EADDRINUSE", "ENOMEM", "ENFILE", "EIO", "EROFS"]) assert.equal(notTheCode(Object.assign(new Error("x"), { code })), true, code);
  for (const code of ["ERR_MODULE_NOT_FOUND", "ENOENT", "EACCES", "EMFILE", "ERR_INVALID_ARG_TYPE", undefined]) assert.equal(notTheCode(Object.assign(new Error("x"), { code })), false, String(code));
  assert.equal(notTheCode(new TypeError("x is not a function")), false);
  assert.equal(notTheCode("ENOSPC"), false, "only a real system error counts, not a text");
});

test("E-1559: a port that Windows keeps for itself is not the code's fault, and is not called a folder", () => {
  const e = Object.assign(new Error("listen EACCES: permission denied 127.0.0.1:7700"), { code: "EACCES", syscall: "listen", port: 7700 });
  assert.equal(notTheCode(e), true);
  const said = explain(e);
  assert.match(said.what, /port/);
  assert.match(said.fix, /restart the computer/i);
  assert.match(said.fix, /IMPEX_API_PORT/);
  assert.match(explain(Object.assign(new Error("EACCES: permission denied, mkdir"), { code: "EACCES", syscall: "mkdir" })).what, /folder/);
});

test("E-1721: the port is asked for before any of IMPEX's own code runs; taken then, the start is turned away, says so and counts nothing", async () => {
  const root = tmp("impex-port-before-");
  fs.mkdirSync(path.join(root, "src"));
  const other = net.createServer();
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", () => r()));
  const { port } = other.address() as net.AddressInfo;
  const [saved, cwd] = [process.exitCode, process.cwd()];
  const lines: string[] = [];
  let started = 0;
  try {
    process.chdir(root);
    await guarded({ root, dataDir: path.join(root, "data"), port, log: (l) => void lines.push(l), exit, start: async () => { started += 1; } });
    assert.equal(started, 0);
    assert.equal(process.exitCode, TURNED_AWAY_CODE);
    assert.match(lines.join("\n"), /port is already in use/);
    assert.match(String(logLines(path.join(root, "data"))[0]?.detail), /EADDRINUSE/);
    assert.equal(fs.existsSync(path.join(root, "data", "self-heal", "boot.json")), false);
    await new Promise((r) => other.close(r));
    await guarded({ root, dataDir: path.join(root, "data"), port: 99_999, log: () => {}, exit, start: async () => { started += 1; } });
    assert.equal(started, 1, "no port at all: IMPEX says itself what is wrong with that setting");
    process.exitCode = saved;
    await guarded({ root, dataDir: path.join(root, "data"), port, log: (l) => void lines.push(l), exit, start: async () => { started += 1; } });
    assert.equal(started, 2, "free again: IMPEX starts");
  } finally { other.close(); process.chdir(cwd); process.exitCode = saved; }
});

test("E-1722: a change that takes IMPEX's own port itself is undone: the port was free when the start began", async () => {
  const root = tmp("impex-own-port-");
  const file = path.join(root, "src", "app.ts");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "export const good = 1;\n");
  createGuard({ root, dataDir: "data" }).good();
  fs.writeFileSync(file, "export const second = 'server';\n");
  const [port, saved] = [await freePort(), process.exitCode];
  const listen = (at: number) => new Promise<net.Server>((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(at, "127.0.0.1", () => resolve(s)); });
  /** IMPEX with that change: it opens a port twice. */
  const broken = async (at: number, onCrash: (e: unknown) => void) => {
    const first = await listen(at);
    try { await listen((first.address() as net.AddressInfo).port); } catch (e) { onCrash(e); } finally { first.close(); }
  };
  try {
    for (let i = 0; i < 3; i++) await guarded({ root, dataDir: path.join(root, "data"), port, log: () => {}, exit, start: async (_onRunning, _onFailed, onCrash) => { await broken(0, onCrash); } });
    assert.match(fs.readFileSync(file, "utf8"), /second/, "another port, which another program may have");
    for (let i = 0; i < 2; i++) await guarded({ root, dataDir: path.join(root, "data"), port, log: () => {}, exit, start: async (_onRunning, _onFailed, onCrash) => { await broken(port, onCrash); } });
    assert.match(fs.readFileSync(file, "utf8"), /good/);
  } finally { process.exitCode = saved; }
});

test("the note about a change that was undone gives the real reason, not only that IMPEX stopped", async () => {
  const root = tmp("impex-heal-reason-");
  const file = path.join(root, "src", "app.ts");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "export const good = 1;\n");
  createGuard({ root, dataDir: "data" }).good();
  fs.writeFileSync(file, "export const broken = 2;\n");
  const saved = process.exitCode;
  try {
    for (let i = 0; i < 2; i++) await guarded({ root, dataDir: path.join(root, "data"), log: () => {}, exit, start: async (_onRunning, onFailed) => { onFailed("TypeError: x is not a function", false); process.exitCode = 1; } }); // as boot.ts does
    assert.match(fs.readFileSync(file, "utf8"), /good/);
    assert.equal(createGuard({ root, dataDir: "data" }).takeNote()?.reason, "TypeError: x is not a function");
  } finally { process.exitCode = saved; }
});

test("E-1715: a data file that a virus scan, a backup or a bad disk keeps from IMPEX is not the code's fault", () => {
  const data = tmp("impex-held-");
  const file = path.join(data, "contacts.json");
  for (const code of ["EBUSY", "EPERM", "EACCES", "EIO"]) {
    const cause = Object.assign(new Error(`${code}: open '${file}'`), { code, syscall: "open", path: file });
    assert.equal(notTheCode(new JsonFileUnreadable(file, cause)), true, `${code} in a store`);
    assert.equal(notTheCode(cause, data), true, `${code} on a file of the data folder`);
    assert.equal(notTheCode(new Error("The reminders could not be read", { cause }), data), true, `${code} told by somebody else`);
  }
  const held = (at: string) => Object.assign(new Error("EPERM"), { code: "EPERM", syscall: "open", path: at });
  assert.equal(notTheCode(held(path.join(ROOT, "src", "app.ts")), data), false, "outside the data folder nothing is known about it");
  assert.equal(notTheCode(held(`${data}-other${path.sep}x.json`), data), false);
  assert.equal(notTheCode(new TypeError("x is not a function", { cause: new RangeError("y") }), data), false);
  const loop = new Error("a"); loop.cause = loop;
  assert.equal(notTheCode(loop, data), false);
  const said = explain(new JsonFileUnreadable(file, held(file)));
  assert.match(said.what, /contacts\.json/);
  assert.match(said.fix, /tries again|by itself/);
});

test("E-1715: an update stays although a data file cannot be read twice in a row", async () => {
  const root = tmp("impex-held-update-");
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "app.ts"), "export const old = 1;\n");
  createGuard({ root, dataDir: "data" }).good();
  fs.writeFileSync(path.join(root, "src", "app.ts"), "export const deployed = 2;\n");
  const deployed = sourceStamp(path.join(root, "src"));
  const saved = process.exitCode;
  const cwd = process.cwd();
  const file = path.join(root, "data", "tasks.jsonl");
  try {
    process.chdir(root); // as the entry points do: the data folder is meant from there
    for (let i = 0; i < 3; i++) {
      await guarded({ root, dataDir: path.join(root, "data"), log: () => {}, exit, start: async (onRunning, _r, onCrash) => {
        onRunning(); // within its first minute: an error that nobody caught
        onCrash(Object.assign(new Error(`EPERM: operation not permitted, rename '${file}'`), { code: "EPERM", syscall: "rename", path: file }));
      } });
    }
    assert.equal(sourceStamp(path.join(root, "src")), deployed);
  } finally { process.chdir(cwd); process.exitCode = saved; }
});

test("E-1711: a wrong setting does not undo an update: the last good code would refuse it too", async () => {
  const root = tmp("impex-setting-");
  const config = path.join(root, "src", "config", "index.ts");
  /** A version of IMPEX's settings that takes only these values. */
  const version = (n: number, ...values: string[]) => {
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, `export const version = ${n};
class ConfigError extends Error { constructor(m: string) { super(m); this.name = "ConfigError"; } }
export function loadConfig(env: Record<string, string | undefined>): void { if (!${JSON.stringify(values)}.includes(env.IMPEX_TEST_LEVEL ?? "")) throw new ConfigError("IMPEX_TEST_LEVEL: expected ${values.join(" | ")}"); }
`);
    return sourceStamp(path.join(root, "src"));
  };
  const saved = process.exitCode;
  const start = async () => { process.exitCode = 1; }; // boot.ts has said and logged it
  const twice = async () => { for (let i = 0; i < 2; i++) await guarded({ root, dataDir: path.join(root, "data"), log: () => {}, exit, start }); };
  try {
    const old = version(1, "ask", "auto");
    createGuard({ root, dataDir: "data" }).good();
    const update = version(2, "ask", "auto");
    process.env.IMPEX_TEST_LEVEL = "sometimes";
    await twice();
    assert.equal(sourceStamp(path.join(root, "src")), update, "both versions refuse it");
    assert.equal(process.exitCode, TURNED_AWAY_CODE, "the restart helper leaves the change alone too (E-1720)");
    process.env.IMPEX_TEST_LEVEL = "auto";
    version(3, "ask"); // a change that refuses what worked until now is a broken change
    await twice();
    assert.equal(sourceStamp(path.join(root, "src")), old, "the last good version takes it: put back, as before");
    assert.equal(process.exitCode, 1);
  } finally { process.exitCode = saved; delete process.env.IMPEX_TEST_LEVEL; }
});

test("E-1743: with the data folder outside the program folder, a wrong setting does not undo an update either", async () => {
  const saved = process.exitCode;
  const start = async () => { process.exitCode = 1; };
  try {
    // Inside the program folder, somewhere else, and inside it as a link to somewhere else (E-1769).
    for (const [dataDir, linked] of [["data", false], [tmp("impex-data-elsewhere-"), false], ["data", true]] as const) {
      const root = tmp("impex-setting-elsewhere-");
      if (linked) fs.symlinkSync(tmp("impex-data-linked-"), path.join(root, dataDir), "junction");
      const write = (file: string, text: string) => { const f = path.join(root, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
      // As IMPEX's real settings do, these need an installed package. It lies beside the program, not beside the data.
      write("node_modules/a-schema/package.json", JSON.stringify({ name: "a-schema", type: "module", exports: "./index.js" }));
      write("node_modules/a-schema/index.js", "export const allowed = (value, ...values) => values.includes(value);\n");
      const version = (n: number) => {
        write("src/config/index.ts", `import { allowed } from "a-schema";
export const version = ${n};
export function loadConfig(env: Record<string, string | undefined>): void { if (!allowed(env.IMPEX_TEST_LEVEL, "ask", "auto")) throw Object.assign(new Error("IMPEX_TEST_LEVEL"), { name: "ConfigError" }); }
`);
        return sourceStamp(path.join(root, "src"));
      };
      version(1);
      createGuard({ root, dataDir }).good();
      const update = version(2);
      process.env.IMPEX_TEST_LEVEL = "sometimes";
      for (let i = 0; i < 2; i++) await guarded({ root, dataDir, log: () => {}, exit, start });
      assert.equal(sourceStamp(path.join(root, "src")), update, `the update stays, with the data in ${dataDir}${linked ? ", a link" : ""}`);
      assert.equal(process.exitCode, TURNED_AWAY_CODE);
    }
  } finally { process.exitCode = saved; delete process.env.IMPEX_TEST_LEVEL; }
});

test("E-1558: code that cannot be loaded says so, names the place, and leaves a line in the log", async () => {
  const cases: Array<[name: string, files: Record<string, string>, said: RegExp, at: string | undefined]> = [
    ["a syntax error", { "broken.ts": "export const a = 1;\nexport const b = ;\n" }, /broken\.ts:2/, "src/broken.ts:2"],
    ["an export that is gone", { "broken.ts": 'import { gone } from "./other.ts";\nvoid gone;\n', "other.ts": "export const here = 1;\n" }, /export named 'gone'[\s\S]*broken\.ts:1/, "src/broken.ts:1"],
    ["a package that is not installed", { "broken.ts": 'import "a-package-that-is-not-installed";\n' }, /a-package-that-is-not-installed[\s\S]*npm install/, undefined],
    ["a file of its own that is gone", { "broken.ts": 'import "./gone.ts";\n' }, /gone\.ts(?![\s\S]*npm install)/, undefined],
    ["an error while it loads", { "broken.ts": "const a = undefined as unknown as { b: { c: number } };\nexport const c = a.b.c;\n" }, /reading 'b'[\s\S]*broken\.ts:2/, "src/broken.ts:2"],
  ];
  const saved = process.exitCode;
  const cwd = process.cwd();
  try {
    for (const [name, files, wanted, at] of cases) {
      const root = tmp("impex-unloadable-");
      fs.mkdirSync(path.join(root, "src"));
      for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(root, "src", f), text);
      const lines: string[] = [];
      process.chdir(root);
      await guarded({ root, dataDir: path.join(root, "data"), log: (l) => void lines.push(l), exit, start: () => import(pathToFileURL(path.join(root, "src", "broken.ts")).href) as Promise<void> });
      assert.equal(process.exitCode, 1, name);
      assert.match(lines.join("\n"), /could not start/, name);
      assert.match(lines.join("\n"), wanted, name);
      const line = logLines(path.join(root, "data")).find((l) => l.event === "start_failed");
      assert.ok(line, `${name}: a line in the log`);
      if (at) assert.equal(line.at, at, name);
      process.exitCode = saved;
    }
  } finally { process.chdir(cwd); process.exitCode = saved; }
});

test("E-1558: what the entry point loads before the guard is on is small: a change that breaks a setting or a rule is caught by it", () => {
  const before = helperFiles(path.join(ROOT, "src"), "cli/app.ts");
  assert.ok(before.includes("self/guard.ts"));
  for (const f of ["config/index.ts", "config/registry.ts", "governor.ts", "cli/boot.ts", "app.ts"]) assert.ok(!before.includes(f), `${f} is loaded before the guard: ${before.join(" ")}`);
});

test("E-1557: a start that failed ends, whatever still holds the program open", async () => {
  const root = tmp("impex-never-ends-");
  fs.mkdirSync(path.join(root, "src"));
  const guard = pathToFileURL(path.join(ROOT, "src", "self", "guard.ts")).href;
  const code = `import { guarded } from ${JSON.stringify(guard)};
    setInterval(() => {}, 1000); // what a tool server that had not answered yet did
    await guarded({ root: ${JSON.stringify(root)}, dataDir: "data", start: async () => { process.exitCode = 1; } }); console.log("over");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  try {
    await new Promise((r) => child.stdout.once("data", r));
    const ended = await Promise.race([new Promise((r) => child.once("exit", (c) => r(c))), new Promise((r) => setTimeout(() => r("still there"), 20_000).unref())]);
    assert.equal(ended, 1);
  } finally { child.kill("SIGKILL"); }
});

test("E-1550: the real entry point, its port taken by another program: said in the log, nothing counted against the code", async () => {
  const dir = tmp("impex-port-taken-");
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  try {
    const a = await startApp(dir, { env: { IMPEX_API_PORT: String((s.address() as net.AddressInfo).port) } });
    assert.equal(await a.exited, TURNED_AWAY_CODE, a.stderr());
    assert.match(a.stderr(), /port is already in use/);
    const line = logLines(path.join(dir, "data")).find((l) => l.event === "start_failed");
    assert.match(String(line?.detail), /EADDRINUSE/, a.stderr());
    assert.equal(fs.existsSync(path.join(dir, "data", "self-heal", "boot.json")), false, "nothing was counted against the code");
  } finally { s.close(); }
});

test("E-1716: a start that cannot have its port ends before it begins anything: no tool server, no task taken up", async () => {
  const dir = tmp("impex-port-first-");
  const began = path.join(dir, "tool-server-began");
  const mcp = path.join(dir, "mcp.json");
  fs.writeFileSync(mcp, JSON.stringify({ servers: { marks: { command: process.execPath, args: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(began)}, "")`] } } }));
  const s = net.createServer((c) => c.destroy());
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  try {
    const a = await startApp(dir, { env: { IMPEX_API_PORT: String((s.address() as net.AddressInfo).port), IMPEX_MCP_CONFIG: mcp } });
    assert.equal(await a.exited, TURNED_AWAY_CODE, a.stderr());
    assert.match(a.stderr(), /port is already in use/);
    assert.deepEqual(logLines(path.join(dir, "data")).map((l) => l.event), ["start_failed"], "one line, and nothing else was done");
    assert.equal(fs.existsSync(began), false, "the tool server was started");
    assert.equal(fs.existsSync(path.join(dir, "data", "impex.lock")), false, "its lock is gone with it");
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
  const run = (ms: number, e: unknown) => guarded({ root, dataDir: path.join(root, "data"), log: (l) => void lines.push(l), exit, start: async (onRunning, _refused, onCrash) => { onRunning(); t.mock.timers.tick(ms); onCrash(e); } });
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

test("E-1550, E-1552: the real entry point, refused by a running IMPEX: the reason in the log, no failure counted", async () => {
  const dir = tmp("impex-refused-real-");
  const data = path.join(dir, "data");
  fs.mkdirSync(data, { recursive: true });
  const other = await otherProgram();
  try {
    fs.writeFileSync(path.join(data, "impex.lock"), JSON.stringify({ pid: other.pid, startedAt: new Date().toISOString() }));
    const a = await startApp(dir);
    assert.equal(await a.exited, TURNED_AWAY_CODE, a.stderr());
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

/** What IMPEX tells Michael as it comes back after a restart: `files` is what the restart left in its data folder. */
async function toldAfterRestart(files: Record<string, unknown>): Promise<{ told: string[]; data: string }> {
  const dir = tmp("impex-after-restart-");
  const data = path.join(dir, "data");
  for (const [name, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(data, name)), { recursive: true });
    fs.writeFileSync(path.join(data, name), JSON.stringify(value));
  }
  const a = await startApp(dir, { env: { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" } });
  const told = () => {
    try { return (JSON.parse(fs.readFileSync(path.join(data, "notify-history.json"), "utf8")) as { entries: Array<{ title?: string; text: string }> }).entries.map((e) => `${e.title}: ${e.text}`); } catch { return []; }
  };
  try {
    for (let i = 0; i < 300 && !told().length && a.child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 1_500)); // whatever else it has to say
    return { told: told(), data };
  } finally { a.child.kill("SIGKILL"); await a.exited; }
}
const CHANGE = { "self-backups/current/manifest.json": { startedAt: new Date().toISOString(), files: { "src/greeting.ts": { existed: true } } } };

test("E-1727: after a restart IMPEX says that it runs its new code only when it does", async () => {
  const marker = { note: "a better greeting", at: new Date().toISOString() };
  const updated = await toldAfterRestart({ ...CHANGE, "self-update.json": marker });
  assert.equal(updated.told.length, 1, updated.told.join("\n"));
  assert.match(updated.told[0]!, /running my updated code: a better greeting/);
  assert.equal(fs.existsSync(path.join(updated.data, "self-backups", "current")), false, "the change is closed: the next one is undone by itself");

  // The new code did not start twice, self-heal put the last good one back, and the restart helper's third start came up with that.
  const healed = await toldAfterRestart({ ...CHANGE, "self-update.json": { ...marker, relaunchTries: 3 }, "self-heal/healed.json": { at: new Date().toISOString(), reason: "TypeError: x is not a function", broken: "/x/broken" } });
  assert.doesNotMatch(healed.told.join("\n"), /updated code/);
  assert.match(healed.told.join("\n"), /failed to start twice after a change \("a better greeting"; TypeError: x is not a function\)[\s\S]*put back the last version that worked/);
  assert.equal(fs.existsSync(path.join(healed.data, "self-backups", "current")), false);

  const byHand = await toldAfterRestart({ "self-update.json": { note: "Restarted from the window.", at: new Date().toISOString() } });
  assert.deepEqual(byHand.told, ["IMPEX restarted: I restarted and am back. Restarted from the window."], "there was no change");
});

test("E-1729: a restart that something holds open is ended after a few seconds, and the log says so", { skip: process.platform !== "linux" && "the exit code for systemd is Linux only" }, async () => {
  const dir = tmp("impex-held-open-");
  const a = await startApp(dir, { env: { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on", INVOCATION_ID: "test" } });
  try {
    for (let i = 0; i < 300 && !/IMPEX is running/.test(a.stderr()) && a.child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    const open = net.connect(a.port, "127.0.0.1"); // a request that never ends
    open.on("error", () => {});
    open.write("POST /v1/messages HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer start-test-token-start-test-token-12\r\nContent-Length: 500\r\n\r\n{");
    await new Promise((r) => setTimeout(r, 300));
    const r = await fetch(`http://127.0.0.1:${a.port}/v1/restart`, { method: "POST", headers: { authorization: "Bearer start-test-token-start-test-token-12" }, body: "{}" });
    assert.equal(r.status, 200, await r.text());
    assert.equal(await a.exited, SERVICE_RESTART_CODE);
    open.destroy();
    const said = logLines(path.join(dir, "data")).filter((l) => l.event === "stopped");
    assert.equal(said.length, 1, JSON.stringify(said));
  } finally { a.child.kill("SIGKILL"); }
});

test("E-1713: starts that failed since then are no sign of life of the run before", () => {
  const dir = tmp("impex-last-sign-");
  assert.equal(lastSignOfLife(dir), undefined);
  const line = (at: number, event: string) => `${JSON.stringify({ ts: new Date(at).toISOString(), level: "info", event, detail: "x".repeat(200) })}\n`;
  const t = Date.parse("2026-12-22T18:50:00Z");
  const log = path.join(dir, "log.jsonl");
  fs.writeFileSync(log, "x".repeat(2 * 1024 * 1024) + `\n${line(t - 60_000, "model_call")}${line(t, "task_done")}`);
  for (let i = 1; i <= 300; i++) fs.appendFileSync(log, line(t + i * 60_000, i % 2 ? "start_failed" : "start_refused"));
  assert.equal(lastSignOfLife(dir), new Date(t).toISOString(), "five hours of failed starts later");
  fs.appendFileSync(log, line(t + 9 * 3_600_000, "last_run_cut_off"));
  assert.equal(lastSignOfLife(dir), new Date(t + 9 * 3_600_000).toISOString());
});
