// The restart helper must always bring IMPEX back, or retry and report (2026-12-02: one restart left it down 7 minutes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { realDeps, relaunch, RETRY_WAITS_MS, type RelaunchDeps, type Started } from "../../src/cli/relaunch.ts";
import { nextPort, relaunchNote, type UpdateMarker } from "../../src/self/restart.ts";
import { TURNED_AWAY_CODE } from "../../src/shared/stopping.ts";

/** A scripted world: each start comes up, exits at once, is turned away or hangs; `upAlready` is a copy someone else started. */
function world(o: { outcomes: Array<"up" | "exits" | "turned away" | "hangs">; restored?: string[]; oldAliveFor?: number; upAlready?: boolean; reused?: boolean }) {
  let oldChecks = 0;
  let up = Boolean(o.upAlready);
  const starts: Started[] = [];
  const lines: string[] = [];
  const marker: Partial<UpdateMarker> = {};
  const slept: number[] = [];
  const d: RelaunchDeps = {
    alive: () => oldChecks++ < (o.oldAliveFor ?? 0),
    reused: () => Boolean(o.reused),
    kill: () => {},
    sleep: async (ms) => void slept.push(ms),
    start() {
      const outcome = o.outcomes[starts.length] ?? "exits";
      const child: Started = { exitCode: { up: null, hangs: null, exits: 1, "turned away": TURNED_AWAY_CODE }[outcome], pid: 1000 + starts.length };
      starts.push(child);
      if (outcome === "up") up = true;
      return child;
    },
    answers: async () => up,
    restore: () => o.restored ?? [],
    log: (l) => void lines.push(l),
    mark: (p) => void Object.assign(marker, p),
  };
  return { d, starts, lines, marker, slept };
}

test("a start that fails for a passing reason is retried with growing waits, and the trouble is reported", async () => {
  const w = world({ outcomes: ["exits", "exits", "up"] });
  assert.equal(await relaunch({ pid: 1 }, w.d), "up");
  assert.equal(w.starts.length, 3);
  assert.ok(w.slept.includes(RETRY_WAITS_MS[0]!) && w.slept.includes(RETRY_WAITS_MS[1]!));
  assert.deepEqual(w.marker, { relaunchTries: 3 });
  assert.match(w.lines.join("\n"), /start 1 did not answer \(it exited with code 1\)[\s\S]*up after start 3/);
  assert.match(relaunchNote({ note: "", at: "", ...w.marker })!, /needed 3 starts/);
});

test("a clean restart says nothing; a copy someone else already started is accepted, never a second one", async () => {
  const clean = world({ outcomes: ["up"] });
  assert.equal(await relaunch({ pid: 1 }, clean.d), "up");
  assert.deepEqual(clean.marker, {});
  assert.equal(relaunchNote({ note: "x", at: "" }), undefined);
  const other = world({ outcomes: [], upAlready: true });
  assert.equal(await relaunch({ pid: 1 }, other.d), "up");
  assert.equal(other.starts.length, 0);
});

test("when nothing comes up: roll back if there is a change set, and in every case mark the failure for the next start", async () => {
  const none = world({ outcomes: [] });
  assert.equal(await relaunch({ pid: 1 }, none.d), "failed");
  assert.equal(none.starts.length, RETRY_WAITS_MS.length + 1);
  assert.deepEqual(none.marker, { relaunchFailed: true, relaunchTries: 4 });
  assert.match(relaunchNote({ note: "", at: "", ...none.marker })!, /did not bring me back by itself \(4 starts failed\)[\s\S]*relaunch-last\.log/);
  const back = world({ outcomes: ["exits", "exits", "exits", "exits", "up"], restored: ["src/app.ts"] });
  assert.equal(await relaunch({ pid: 1 }, back.d), "rolled-back");
  assert.deepEqual(back.marker, { rolledBack: true, restored: ["src/app.ts"] });
});

test("E-1720: starts turned away for a reason outside the code (a taken port, a wrong setting) do not undo the change", async () => {
  const away = "turned away" as const;
  const w = world({ outcomes: [away, away, away, away, "up"], restored: ["src/app.ts"] });
  let undone = 0;
  const { restore } = w.d;
  w.d.restore = () => { undone += 1; return restore(); };
  assert.equal(await relaunch({ pid: 1 }, w.d), "failed");
  assert.equal(undone, 0, "older code would be turned away as well");
  assert.deepEqual(w.marker, { relaunchFailed: true, relaunchTries: 4 }, "the next start hears of it");
  assert.match(w.lines.join("\n"), /outside the code[\s\S]*restart over: failed$/);
  for (const other of ["exits", "hangs"] as const) {
    const mixed = world({ outcomes: [away, away, other, away, "up"], restored: ["src/app.ts"] });
    assert.equal(await relaunch({ pid: 1 }, mixed.d), "rolled-back", `one of them ${other}: that may be the change`);
  }
});

test("E-1723: a restart waits for IMPEX at the port that .env names now, not at the one it had when it began", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-next-port-")), ".env");
  assert.equal(nextPort({}, file), 7700, "no .env: the port IMPEX takes by itself");
  fs.writeFileSync(file, "IMPEX_API_TOKEN=x\nIMPEX_API_PORT=7800\n");
  assert.equal(nextPort({ PATH: "x" }, file), 7800);
  assert.equal(nextPort({ IMPEX_API_PORT: "7900" }, file), 7900, "a port given from outside counts more, as in every start");
  fs.writeFileSync(file, Buffer.from("\ufeffIMPEX_API_PORT=7801\r\n", "utf16le"));
  assert.equal(nextPort({}, file), 7801, "as Windows' editors save it");
});

test("an old process that will not end is stopped before the new one starts", async () => {
  const w = world({ outcomes: ["up"], oldAliveFor: 1000 });
  let killed = 0;
  w.d.kill = () => void killed++;
  await relaunch({ pid: 42 }, w.d);
  assert.equal(killed, 1);
  assert.match(w.lines.join("\n"), /old process 42 still running after 30 s/);
});

test("E-1551: another program that got the old process's number is never stopped", async () => {
  const w = world({ outcomes: ["up"], oldAliveFor: 1000, reused: true });
  let killed = 0;
  w.d.kill = () => void killed++;
  assert.equal(await relaunch({ pid: 42 }, w.d), "up");
  assert.equal(killed, 0);
  assert.match(w.lines.join("\n"), /process 42 is another program by now/);
  // The real check, on a real program: it began before the restart was asked for (it is the old IMPEX) or after (it is not).
  const other = spawn(process.execPath, ["-e", "console.log('up'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((r) => other.stdout.once("data", r));
  try {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-reused-"));
    const job = (at: number | undefined) => ({ pid: other.pid!, ...(at === undefined ? {} : { at: new Date(at).toISOString() }), port: 1, entry: "x", args: [], root: dataDir, dataDir, currentSet: path.join(dataDir, "none"), env: {} });
    assert.equal(realDeps(job(Date.now())).reused(other.pid!), false);
    assert.equal(realDeps(job(Date.now() - 10 * 60_000)).reused(other.pid!), true);
    assert.equal(realDeps(job(undefined)).reused(other.pid!), false, "a job that does not say when: as before");
  } finally { other.kill("SIGKILL"); }
});

test("the log of a restart ends with its outcome, whatever it is (the desktop window reads it, E-1553)", async () => {
  const last = async (w: ReturnType<typeof world>) => { await relaunch({ pid: 1 }, w.d); return w.lines.at(-1); };
  assert.equal(await last(world({ outcomes: ["up"] })), "restart over: up");
  assert.equal(await last(world({ outcomes: [], upAlready: true })), "restart over: up");
  assert.equal(await last(world({ outcomes: [] })), "restart over: failed");
  assert.equal(await last(world({ outcomes: ["exits", "exits", "exits", "exits", "up"], restored: ["src/app.ts"] })), "restart over: rolled-back");
  assert.equal(await last(world({ outcomes: [], restored: ["src/app.ts"] })), "restart over: failed");
});

test("the real helper: the first start dies, the retry comes up, and the program's own output is in data/relaunch-last.log", { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-relaunch-"));
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir);
  const port = await new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
  // A stand-in for IMPEX: the first run fails like a held lock would; the second serves /health until told to stop.
  const program = path.join(dir, "fake-impex.mjs");
  fs.writeFileSync(program, `
import fs from "node:fs"; import http from "node:http";
const count = ${JSON.stringify(path.join(dir, "runs"))};
const n = (fs.existsSync(count) ? Number(fs.readFileSync(count, "utf8")) : 0) + 1;
fs.writeFileSync(count, String(n));
if (n === 1) { console.error("IMPEX is already running (pid 4242); use self_restart or /restart instead of starting another copy."); process.exit(1); }
const server = http.createServer((req, res) => { res.end("{\\"ok\\":true}"); }).listen(${port}, "127.0.0.1");
setTimeout(() => { server.close(); process.exit(0); }, 15000);
`);
  const old = spawnSync(process.execPath, ["-e", "0"]); // a pid that has already ended
  const job = { pid: old.pid!, port, entry: program, args: [], root: dir, dataDir, currentSet: path.join(dataDir, "no-set"), env: { PATH: process.env.PATH ?? "" } };
  const helper = spawn(process.execPath, [path.resolve("src/cli/relaunch.ts")], { env: { ...process.env, IMPEX_RELAUNCH: JSON.stringify(job) }, stdio: "ignore" });
  const code = await new Promise<number | null>((r) => helper.on("exit", r));
  assert.equal(code, 0);
  assert.equal(fs.readFileSync(path.join(dir, "runs"), "utf8"), "2");
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(res.ok, true);
  const log = fs.readFileSync(path.join(dataDir, "relaunch-last.log"), "utf8");
  assert.match(log, /IMPEX is already running \(pid 4242\)/, "the failed start's own output is kept");
  assert.match(log, /new code: up after start 2/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "self-update.json"), "utf8")).relaunchTries, 2);
});

test("the installed copy of the helper loads on its own: every module it imports is copied with it (the 2026-12-02 outage)", async () => {
  const { helperFiles, installHelper } = await import("../../src/self/restart.ts");
  const files = helperFiles(path.resolve("src"));
  assert.ok(files.includes("cli/relaunch.ts") && files.includes("self/journal.ts") && files.includes("shared/fs-retry.ts"), files.join(", "));
  assert.ok(!files.includes("self/restart.ts"), "type-only imports are erased, not needed");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-helper-"));
  const helper = installHelper(path.resolve("."), dataDir);
  assert.ok(helper);
  const env = { ...process.env };
  delete env.IMPEX_RELAUNCH;
  const run = spawnSync(process.execPath, [helper!], { env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /ERR_MODULE_NOT_FOUND|Cannot find module/);
});
