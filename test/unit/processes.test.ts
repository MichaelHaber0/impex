// Background processes (ADR-0095): a dev server or watcher started by IMPEX keeps running after the call returns, its
// output can be read, and it is ended (with everything it started) by process_stop, by Stop on its conversation, by a
// lifetime limit and when IMPEX exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProcessManager, processTools } from "../../src/tools/builtin/processes.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ctx = (sessionId = "s1") => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId });

/** A folder with a script that prints, starts a child of its own, writes both pids and then waits forever. */
function project(): { dir: string; pids: () => number[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-proc-"));
  fs.writeFileSync(path.join(dir, "child.cjs"), "setInterval(() => {}, 1000);\n");
  fs.writeFileSync(path.join(dir, "server.cjs"), [
    "const { spawn } = require('node:child_process');",
    "const c = spawn(process.execPath, [__dirname + '/child.cjs'], { stdio: 'ignore' });",
    "require('node:fs').writeFileSync(__dirname + '/pids', process.pid + ' ' + c.pid);",
    "console.log('listening on 5173');",
    "setInterval(() => console.log('tick'), 100);",
  ].join("\n"));
  return { dir, pids: () => fs.readFileSync(path.join(dir, "pids"), "utf8").trim().split(" ").map(Number) };
}
const node = JSON.stringify(process.execPath);
const command = (dir: string) => (process.platform === "win32" ? `& ${node} server.cjs` : `${node} server.cjs`) + (dir ? "" : "");
// A stopped child whose parent is gone waits for PID 1 to reap it; where PID 1 does not reap (some containers) it stays
// a zombie, which signal 0 still finds. A zombie runs nothing: count it as ended.
const zombie = (pid: number) => { try { return / Z /.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\)/, ")")); } catch { return false; } };
const alive = (pid: number) => { try { process.kill(pid, 0); } catch { return false; } return !zombie(pid); };
async function until(fn: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(50);
  }
}

test("process_start returns at once with the first output; process_output reads more; process_stop ends the whole tree", async () => {
  const { dir, pids } = project();
  const pm = createProcessManager();
  const tools = Object.fromEntries(processTools(pm).map((t) => [t.name, t]));
  try {
    const started = await tools.process_start!.run({ command: command(dir), cwd: dir, name: "dev server", wait_s: 15 }, ctx()) as { text: string };
    assert.match(started.text, /p1/);
    assert.match(started.text, /listening on 5173/);
    await until(() => fs.existsSync(path.join(dir, "pids")));
    const [parent, child] = pids();
    assert.ok(alive(parent!) && alive(child!));
    await sleep(300);
    const out = await tools.process_output!.run({ id: "p1" }, ctx()) as string;
    assert.match(out, /tick/);
    assert.match(out, /running/);
    assert.match(await tools.process_list!.run({}, ctx()) as string, /p1.*dev server.*running/);
    assert.match(await tools.process_stop!.run({ id: "p1" }, ctx()) as string, /Stopped p1/);
    await until(() => !alive(parent!) && !alive(child!));
    assert.match(await tools.process_list!.run({}, ctx()) as string, /stopped/);
  } finally {
    pm.stopAll();
  }
});

test("a process that fails at once says so with its output and exit code", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-proc-"));
  fs.writeFileSync(path.join(dir, "bad.cjs"), "console.error('port in use'); process.exit(3);\n");
  const pm = createProcessManager();
  const [start] = processTools(pm);
  const r = await start!.run({ command: process.platform === "win32" ? `& ${node} bad.cjs; exit $LASTEXITCODE` : `${node} bad.cjs`, cwd: dir, wait_s: 5 }, ctx()) as { text: string; failed?: boolean };
  assert.equal(r.failed, true);
  assert.match(r.text, /exited with code 3/);
  assert.match(r.text, /port in use/);
});

test("a conversation sees only its own processes, and stopping the conversation ends them", async () => {
  const a = project(), b = project();
  const pm = createProcessManager();
  const tools = Object.fromEntries(processTools(pm).map((t) => [t.name, t]));
  try {
    await tools.process_start!.run({ command: command(a.dir), cwd: a.dir, wait_s: 0 }, ctx("A"));
    await tools.process_start!.run({ command: command(b.dir), cwd: b.dir, wait_s: 0 }, ctx("B"));
    await until(() => fs.existsSync(path.join(a.dir, "pids")) && fs.existsSync(path.join(b.dir, "pids")));
    assert.doesNotMatch(await tools.process_list!.run({}, ctx("A")) as string, /(^|\n)p2 /);
    await assert.rejects(tools.process_stop!.run({ id: "p2" }, ctx("A")) as Promise<unknown>, /No process p2/);
    assert.equal(pm.stopOwner("A"), 1);
    await until(() => a.pids().every((p) => !alive(p)));
    assert.ok(b.pids().every(alive), "the other conversation's process keeps running");
  } finally {
    pm.stopAll();
  }
});

test("limits: a lifetime ends a forgotten process, and too many at once are refused", async () => {
  const { dir, pids } = project();
  const pm = createProcessManager({ maxLifetimeMs: 6000, maxPerOwner: 1 });
  const [start] = processTools(pm);
  try {
    await start!.run({ command: command(dir), cwd: dir, wait_s: 0 }, ctx());
    await assert.rejects(start!.run({ command: command(dir), cwd: dir, wait_s: 0 }, ctx()) as Promise<unknown>, /already running 1/);
    await until(() => fs.existsSync(path.join(dir, "pids")));
    const [parent] = pids();
    await until(() => !alive(parent!), 12000);
    assert.match(pm.list("s1")[0]!.state, /stopped/);
  } finally {
    pm.stopAll();
  }
});

test("Stop in the window ends the processes the conversation started", async (t) => {
  const { dir, pids } = project();
  const ta = testApp({});
  t.after(() => ta.app.processes?.stopAll());
  assert.ok(ta.app.processes, "the app has a process manager");
  ta.app.processes!.start({ command: command(dir), cwd: dir, owner: "conv-1" });
  const srv = await startHttpServer(ta.app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  await until(() => fs.existsSync(path.join(dir, "pids")));
  const res = await fetch(`http://127.0.0.1:${srv.port}/v1/stop`, { method: "POST", headers: { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json" }, body: JSON.stringify({ session: "conv-1" }) });
  assert.equal(((await res.json()) as { processes: number }).processes, 1);
  await until(() => pids().every((p) => !alive(p)));
});

test("deleting a conversation ends its processes; process_start may not be replayed and stops waiting on Stop (review finding 8)", async (t) => {
  const { dir, pids } = project();
  const ta = testApp({});
  t.after(() => ta.app.processes?.stopAll());
  ta.app.sessions.save({ id: "conv-2", messages: [{ role: "user", text: "start the dev server" }] });
  ta.app.processes!.start({ command: command(dir), cwd: dir, owner: "conv-2" });
  const srv = await startHttpServer(ta.app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  await until(() => fs.existsSync(path.join(dir, "pids")));
  const res = await fetch(`http://127.0.0.1:${srv.port}/v1/sessions/conv-2`, { method: "POST", headers: { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json" }, body: JSON.stringify({ action: "delete" }) });
  assert.equal(res.status, 200);
  await until(() => pids().every((p) => !alive(p)));
  const pm = createProcessManager();
  t.after(() => pm.stopAll());
  const start = processTools(pm).find((x) => x.name === "process_start")!;
  assert.equal(start.noReplay, true);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  const began = Date.now();
  await start.run({ command: process.platform === "win32" ? "Start-Sleep 60" : "sleep 60", wait_s: 30 }, { ...ctx("s9"), signal: ac.signal });
  assert.ok(Date.now() - began < 5000, `returned after ${Date.now() - began} ms`);
});
