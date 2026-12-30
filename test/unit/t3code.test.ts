// T3 Code inside IMPEX (ADR-0491, E-2700..E-2703): what is fetched, what the server is started with, and when it is stopped.
// Real modules; the download, the programs and the clock are stand-ins. The real Electron with T3 Code's real release is
// scripts/check-t3code.cjs (.github/workflows/t3code.yml: Windows, Mac, Linux).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";

interface Release { version: string; base: string; archives: Record<string, { ext: string; bytes: number; sha256: string }> }
interface ReleaseModule {
  RELEASE: Release;
  archiveOf(platform?: string, arch?: string, release?: Release): { file: string; url: string; bytes: number; sha256: string } | undefined;
  installed(home: string, platform?: string, release?: Release): string;
  install(o: { home: string; platform?: string; arch?: string; release?: Release; fetch?: (url: string) => Promise<unknown>; extract?: (file: string, into: string) => void; validate?: (exe: string, version: string) => boolean; progress?: (got: number, all: number) => void }): Promise<string>;
}
interface Proc { pid: number; ppid: number; name: string }
interface Server { start(): Promise<{ origin: string; pairing: string }>; pair(): Promise<string>; stop(): Promise<unknown>; end(): void; busy(): Promise<boolean>; running(): boolean; pid(): number | undefined; origin(): string }
interface ServerModule {
  createServer(o: Record<string, unknown>): Server;
  createIdle(o: { server: Pick<Server, "running" | "busy" | "stop">; open: () => boolean; keep?: () => boolean; clock?: () => number; idleMs?: number }): { look(): Promise<string>; working(): boolean };
  serverEnv(env: Record<string, string | undefined>, home: string): Record<string, string>;
  freePort(first?: number, count?: number, free?: (port: number) => Promise<boolean>): Promise<number>;
  readProcesses(text: string): Proc[];
  atWork(list: Proc[], root: number): Proc[];
  hush(text: string): string;
  IDLE_MS: number;
}
const require_ = createRequire(import.meta.url);
const { RELEASE, archiveOf, installed, install } = require_("../../src/desktop/electron/t3code/release.cjs") as ReleaseModule;
const { createServer, createIdle, serverEnv, freePort, readProcesses, atWork, hush, IDLE_MS } = require_("../../src/desktop/electron/t3code/server.cjs") as ServerModule;

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-t3code-"));
const sha = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// ---------- the release ----------

test("the release names one version, T3 Code's own GitHub releases and a checksum for every archive", () => {
  assert.match(RELEASE.version, /^\d+\.\d+\.\d+$/);
  assert.equal(RELEASE.base, "https://github.com/pingdotgg/t3code/releases/download");
  for (const [system, entry] of Object.entries(RELEASE.archives)) {
    assert.match(entry.sha256, /^[0-9a-f]{64}$/, system);
    assert.ok(entry.bytes > 50_000_000, system);
  }
  const windows = archiveOf("win32", "x64")!;
  assert.equal(windows.url, `${RELEASE.base}/v${RELEASE.version}/t3-${RELEASE.version}-win32-x64.zip`);
  assert.equal(archiveOf("darwin", "arm64")!.file, `t3-${RELEASE.version}-darwin-arm64.tar.gz`);
  assert.equal(archiveOf("darwin", "x64"), undefined, "T3 Code has no build for Intel Macs");
});

/** A made-up release of a few bytes, and the pieces that stand in for GitHub, tar and the program. */
function world(bytes = Buffer.from("the archive of t3 code")) {
  const home = temp();
  const release: Release = { version: "9.9.9", base: "https://releases.example", archives: { "linux-x64": { ext: "tar.gz", bytes: bytes.length, sha256: sha(bytes) } } };
  const asked: string[] = [];
  const served = { bytes, status: 200 };
  const fetch = async (url: string) => { asked.push(url); return { ok: served.status === 200, status: served.status, body: (async function* () { yield served.bytes.subarray(0, 5); yield served.bytes.subarray(5); })() }; };
  const extract = (_file: string, into: string) => { fs.writeFileSync(path.join(into, "t3"), "#!/bin/sh\n"); fs.mkdirSync(path.join(into, "client")); };
  const put = (o: Partial<Parameters<typeof install>[0]> = {}) => install({ home, platform: "linux", arch: "x64", release, fetch, extract, validate: () => true, ...o });
  const versions = () => { try { return fs.readdirSync(path.join(home, "runtime", "versions")).sort(); } catch { return []; } };
  return { home, release, asked, served, put, versions };
}

test("the first use downloads the named archive, checks it and keeps it; the second use asks nobody", async () => {
  const w = world();
  const seen: number[] = [];
  const exe = await w.put({ progress: (got) => void seen.push(got) });
  assert.equal(exe, path.join(w.home, "runtime", "versions", "9.9.9", "t3"));
  assert.deepEqual(w.asked, ["https://releases.example/v9.9.9/t3-9.9.9-linux-x64.tar.gz"]);
  assert.equal(installed(w.home, "linux", w.release), exe);
  assert.deepEqual(w.versions(), ["9.9.9"], "nothing of the download is left beside it");
  assert.equal(seen.at(-1), w.served.bytes.length);
  assert.equal(await w.put(), exe);
  assert.equal(w.asked.length, 1);
});

test("a download with other bytes than the named ones is never unpacked or run", async () => {
  const w = world();
  w.served.bytes = Buffer.from("the archive of t3 c0de"); // the same length
  let unpacked = false;
  await assert.rejects(w.put({ extract: () => { unpacked = true; } }), /checksum is wrong/);
  assert.equal(unpacked, false);
  assert.equal(installed(w.home, "linux", w.release), "");
  assert.deepEqual(w.versions(), []);
});

test("a download that is larger than the release is cut off", async () => {
  const w = world();
  w.served.bytes = Buffer.concat([w.served.bytes, Buffer.alloc(64)]);
  await assert.rejects(w.put(), /larger than T3 Code's release/);
  assert.deepEqual(w.versions(), []);
});

test("no connection, an error from GitHub and a program that does not start are said in plain words", async () => {
  const w = world();
  await assert.rejects(w.put({ fetch: async () => { throw new Error("getaddrinfo ENOTFOUND"); } }), /could not be downloaded\. Check the internet connection/);
  w.served.status = 503;
  await assert.rejects(w.put(), /GitHub answered 503/);
  w.served.status = 200;
  await assert.rejects(w.put({ validate: () => false }), /does not start on this computer/);
  assert.deepEqual(w.versions(), []);
  await assert.rejects(w.put({ platform: "darwin" }), /no version for a Mac with an Intel chip/);
});

test("a half-made folder is not taken for T3 Code, and an older version is removed once the new one is there", async () => {
  const w = world();
  const versions = path.join(w.home, "runtime", "versions");
  fs.mkdirSync(path.join(versions, "9.9.9"), { recursive: true });
  fs.writeFileSync(path.join(versions, "9.9.9", "t3"), "half");
  fs.mkdirSync(path.join(versions, "9.9.8"));
  fs.mkdirSync(path.join(versions, "9.9.9.staging-abc"));
  assert.equal(installed(w.home, "linux", w.release), "");
  await w.put();
  assert.deepEqual(w.versions(), ["9.9.9"]);
  assert.equal(fs.readFileSync(path.join(versions, "9.9.9", "t3"), "utf8"), "#!/bin/sh\n");
});

// ---------- what the server is started with ----------

test("the server gets the person's environment without IMPEX's own, a small young heap, and sends no usage data", () => {
  const env = serverEnv({ PATH: "/usr/bin", HOME: "/home/me", OPENAI_API_KEY: "theirs", IMPEX_API_TOKEN: "secret", IMPEX_WINDOW_KEY: "k", ELECTRON_RUN_AS_NODE: "1", T3CODE_HOME: "/elsewhere", T3CODE_TELEMETRY_TIER: "full", GONE: undefined }, "/data/t3code");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.OPENAI_API_KEY, "theirs", "their coding agents need their own keys");
  assert.deepEqual(Object.keys(env).filter((name) => /^(IMPEX_|ELECTRON_)/.test(name)), []);
  assert.equal(env.T3CODE_HOME, "/data/t3code");
  assert.equal(env.T3CODE_TELEMETRY_TIER, undefined);
  assert.equal(env.DO_NOT_TRACK, "1");
  assert.equal(env.T3CODE_TELEMETRY_ENABLED, "false");
  assert.equal(env.NODE_OPTIONS, "--max-semi-space-size=1");
  assert.equal(serverEnv({ NODE_OPTIONS: "--max-old-space-size=2048" }, "h").NODE_OPTIONS, "--max-old-space-size=2048 --max-semi-space-size=1");
  assert.equal(serverEnv({ NODE_OPTIONS: "--max-semi-space-size=8" }, "h").NODE_OPTIONS, "--max-semi-space-size=8", "their own choice stays");
});

test("the port is the first free one of a fixed few", async () => {
  const taken = net.createServer();
  const port = await new Promise<number>((done) => taken.listen(0, "127.0.0.1", () => done((taken.address() as net.AddressInfo).port)));
  try {
    assert.notEqual(await freePort(port, 3), port);
    assert.equal(await freePort(3774, 3, async (p) => p === 3776), 3776);
    await assert.rejects(freePort(3774, 3, async () => false), /3774 to 3776 of this computer are all in use/);
  } finally {
    taken.close();
  }
});

test("the code that signs a browser in is never kept in words", () => {
  assert.equal(hush("Token: ABCD1234\nPairing URL: http://127.0.0.1:3774/pair#token=ABCD1234\nApp link: t3code://pair?pairingUrl=http%3A%2F%2F127.0.0.1%3A3774%2Fpair%23token%3DABCD1234").includes("ABCD1234"), false);
});

// ---------- which programs count as work ----------

test("T3 Code's own helpers are not work; a coding agent, a terminal or a git below the server is", () => {
  const linux = readProcesses("    1     0 systemd\n  100     1 electron\n  200   100 t3\n  201   200 t3\n  202   201 t3-resource-mon\n  300     1 codex\n");
  assert.deepEqual(atWork(linux, 200), []);
  assert.deepEqual(atWork([...linux, { pid: 400, ppid: 201, name: "codex" }, { pid: 401, ppid: 400, name: "git" }], 200).map((p) => p.name), ["codex", "git"]);
  const mac = readProcesses("  200   100 /Users/me/Library/Application Support/IMPEX/t3code/runtime/versions/0.1.18/t3\n  202   200 /Users/me/Library/Application Support/IMPEX/t3code/runtime/versions/0.1.18/resource-monitor/darwin-arm64/t3-resource-monitor\n  203   200 /bin/zsh\n");
  assert.deepEqual(atWork(mac, 200).map((p) => p.name), ["zsh"]);
  const windows = readProcesses("200 100 t3.exe\r\n202 200 t3-resource-monitor.exe\r\n203 200 conhost.exe\r\n204 200 claude.exe\r\n");
  assert.deepEqual(atWork(windows, 200).map((p) => p.name), ["claude.exe"]);
});

// ---------- the server ----------

type Child = EventEmitter & { pid: number; exitCode: number | null; signalCode: string | null; stdout: EventEmitter; stderr: EventEmitter; killed: string[]; kill(signal?: string): boolean };
function pc(platform = "linux") {
  const spawned: Array<{ file: string; args: string[]; env?: Record<string, string>; child: Child }> = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let pid = 500;
  const spawn = (file: string, args: string[], o: { env?: Record<string, string> } = {}) => {
    const child: Child = Object.assign(new EventEmitter(), { pid: ++pid, exitCode: null, signalCode: null, stdout: new EventEmitter(), stderr: new EventEmitter(), killed: [] as string[], kill(signal = "SIGTERM") { child.killed.push(signal); return true; } });
    spawned.push({ file, args, env: o.env, child });
    return child;
  };
  const list = { value: [] as Proc[], fails: false };
  const server = createServer({
    exe: async () => "/t3/t3", home: "/data/t3code", cwd: "/home/me", env: { PATH: "/usr/bin", IMPEX_API_TOKEN: "secret" }, platform, spawn,
    execFile: (_file: string, args: string[], _o: unknown, done: (error: Error | null, stdout: string) => void) => { spawned.push({ file: "execFile", args, child: undefined as never }); done(null, "Pairing with pc.\nPairing URL: http://127.0.0.1:3774/pair#token=SECOND\n"); },
    ports: async () => 3774, list: async () => { if (list.fails) throw new Error("no list"); return list.value; },
    wait: (fn: () => void, ms: number) => { const t = { fn, ms }; timers.push(t); return t; }, cancel: (t: { fn: () => void; ms: number }) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  const exits = (child: Child, code = 0) => { child.exitCode = code; child.emit("exit", code); };
  return { server, spawned, timers, list, exits };
}

test("the server is started straight, on this computer only, and its one-time address is read from what it prints", async () => {
  const w = pc();
  const started = w.server.start();
  await settle();
  const { file, args, env, child } = w.spawned[0]!;
  assert.equal(file, "/t3/t3");
  assert.deepEqual(args, ["serve", "--host", "127.0.0.1", "--port", "3774", "--no-browser", "/home/me"]);
  assert.equal(env!.IMPEX_API_TOKEN, undefined);
  assert.equal(env!.T3CODE_HOME, "/data/t3code");
  child.stdout.emit("data", "T3 Code server is ready.\nPairing URL: http://127.0.0.1:37");
  child.stdout.emit("data", "74/pair#token=FIRST\nApp link: t3code://pair\n");
  assert.deepEqual(await started, { origin: "http://127.0.0.1:3774", pairing: "http://127.0.0.1:3774/pair#token=FIRST" });
  assert.equal(w.server.running(), true);
  assert.equal(w.timers.length, 0, "the two minutes it had are over");
  // a second window on the same server: no second server, a fresh address from T3 Code's own command
  assert.deepEqual(await w.server.start(), { origin: "http://127.0.0.1:3774", pairing: "" });
  assert.equal(await w.server.pair(), "http://127.0.0.1:3774/pair#token=SECOND");
  assert.deepEqual(w.spawned.at(-1)!.args, ["pair", "--ttl", "2m", "--label", "IMPEX"]);
  assert.equal(w.spawned.filter((s) => s.file === "/t3/t3").length, 1);
});

test("a server that ends before it is ready says why, without the sign-in code", async () => {
  const w = pc();
  const started = w.server.start();
  await settle();
  const { child } = w.spawned[0]!;
  child.stderr.emit("data", "Token: ABCD\nError: listen EADDRINUSE: address already in use 127.0.0.1:3774\n");
  w.exits(child, 1);
  await assert.rejects(started, (error: Error) => /did not start: Error: listen EADDRINUSE/.test(error.message) && !error.message.includes("ABCD"));
  assert.equal(w.server.running(), false);
  // and the next opening starts it anew
  const again = w.server.start();
  await settle();
  w.spawned.at(-1)!.child.stdout.emit("data", "Pairing URL: http://127.0.0.1:3774/pair#token=NEXT\n");
  assert.equal((await again).pairing.endsWith("NEXT"), true);
});

test("a server that says nothing for two minutes is ended", async () => {
  const w = pc();
  const started = w.server.start();
  await settle();
  w.timers.find((t) => t.ms === 120_000)!.fn();
  await assert.rejects(started, /did not start within two minutes/);
  assert.deepEqual(w.spawned[0]!.child.killed, ["SIGTERM"]);
});

test("stopping: politely first on a Mac and on Linux, with everything below it on Windows", async () => {
  const w = pc();
  const started = w.server.start();
  await settle();
  const { child } = w.spawned[0]!;
  child.stdout.emit("data", "Pairing URL: http://127.0.0.1:3774/pair#token=A\n");
  await started;
  const stopped = w.server.stop();
  assert.deepEqual(child.killed, ["SIGTERM"]);
  w.timers.find((t) => t.ms === 5_000)!.fn(); // it did not listen
  assert.deepEqual(child.killed, ["SIGTERM", "SIGKILL"]);
  w.exits(child);
  await stopped;
  assert.equal(w.server.running(), false);
  assert.equal(w.server.origin(), "");

  const win = pc("win32");
  const up = win.server.start();
  await settle();
  const server = win.spawned[0]!.child;
  server.stdout.emit("data", "Pairing URL: http://127.0.0.1:3774/pair#token=A\n");
  await up;
  win.server.end();
  assert.deepEqual([win.spawned[1]!.file, win.spawned[1]!.args], ["taskkill", ["/pid", String(server.pid), "/T", "/F"]]);
});

test("whether the server is at work: its own helpers are not, an agent is, and a list that cannot be read counts as work", async () => {
  const w = pc();
  assert.equal(await w.server.busy(), false, "no server, no work");
  const started = w.server.start();
  await settle();
  const { child } = w.spawned[0]!;
  child.stdout.emit("data", "Pairing URL: http://127.0.0.1:3774/pair#token=A\n");
  await started;
  w.list.value = [{ pid: child.pid, ppid: 1, name: "t3" }, { pid: 900, ppid: child.pid, name: "t3" }];
  assert.equal(await w.server.busy(), false);
  w.list.value.push({ pid: 901, ppid: 900, name: "codex" });
  assert.equal(await w.server.busy(), true);
  w.list.fails = true;
  assert.equal(await w.server.busy(), true);
});

// ---------- when it is stopped ----------

function house(o: { idleMs?: number } = {}) {
  const state = { running: true, open: true, busy: false, keep: false, now: 0, stops: 0 };
  const idle = createIdle({
    server: { running: () => state.running, busy: async () => state.busy, stop: async () => { state.stops++; state.running = false; } },
    open: () => state.open, keep: () => state.keep, clock: () => state.now, ...(o.idleMs ? { idleMs: o.idleMs } : {}),
  });
  /** A look every minute for so many minutes. */
  const minutes = async (n: number) => { const said: string[] = []; for (let i = 0; i < n; i++) { state.now += 60_000; said.push(await idle.look()); } return said; };
  return { state, idle, minutes };
}

test("an unused server is stopped ten minutes after its window was closed, not before", async () => {
  const h = house();
  assert.equal(IDLE_MS, 600_000);
  assert.deepEqual(await h.minutes(30), Array(30).fill("open"), "never while its window is open");
  h.state.open = false;
  assert.deepEqual(await h.minutes(10), Array(10).fill("waiting"));
  assert.equal(h.state.stops, 0);
  assert.deepEqual(await h.minutes(1), ["stopped"]);
  assert.equal(h.state.stops, 1);
  assert.deepEqual(await h.minutes(2), ["off", "off"]);
  assert.equal(h.state.stops, 1);
});

test("a coding agent at work keeps the server, and the ten minutes begin when it is done", async () => {
  const h = house();
  h.state.open = false;
  h.state.busy = true;
  assert.deepEqual(await h.minutes(60), Array(60).fill("working"));
  assert.equal(h.idle.working(), true);
  h.state.busy = false;
  assert.deepEqual(await h.minutes(5), Array(5).fill("waiting"));
  h.state.busy = true; // the next job began
  await h.minutes(1);
  h.state.busy = false;
  assert.deepEqual(await h.minutes(10), Array(10).fill("waiting"), "the wait began anew");
  assert.equal(h.idle.working(), false);
  assert.equal(h.state.stops, 0);
  assert.deepEqual(await h.minutes(1), ["stopped"]);
});

test("opening the window again ends the wait, and \"Keep running in the background\" keeps the server", async () => {
  const h = house();
  h.state.open = false;
  await h.minutes(9);
  h.state.open = true;
  await h.minutes(1);
  h.state.open = false;
  assert.deepEqual(await h.minutes(10), Array(10).fill("waiting"));
  h.state.keep = true;
  assert.deepEqual(await h.minutes(60), Array(60).fill("kept"));
  assert.equal(h.state.stops, 0);
  h.state.keep = false;
  await h.minutes(11);
  assert.equal(h.state.stops, 1);
});

// ---------- the app's own files ----------

test("the app opens T3 Code only from IMPEX's own page, ends its server with the app, and never restarts itself under it", () => {
  const main = fs.readFileSync(path.join(import.meta.dirname, "../../src/desktop/electron/main.cjs"), "utf8");
  assert.match(main, /if \(url === T3CODE_LINK && atImpex\(page\.getURL\(\)\)\) \{ t3code\.open\(\); return \{ action: "deny" \}; \}/);
  assert.match(main, /if \(t3code\.mine\(page\)\) return t3code\.guard\(page\);/);
  assert.match(main, /app\.on\("before-quit", \(\) => \{[^}]*t3code\.quit\(\);/);
  assert.match(main, /relaunchWaiting && quiet\(\) && !dive\.isOpen\(\) && !t3code\.inUse\(\)\) \{\s*t3code\.quit\(\);/);
  const page = fs.readFileSync(path.join(import.meta.dirname, "../../src/http/web/index.html"), "utf8");
  assert.match(page, /id="t3code-btn"[^>]* hidden>/, "a browser has no T3 Code: the button shows in the desktop app only");
});
