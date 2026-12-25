// ADR-0408: every tool that starts a program is under the same guard as run_command (ADR-0281), and what IMPEX keeps for itself
// on disk stays what IMPEX wrote. Real programs in a throwaway copy of the layout; no model, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { releaseOwn } from "../../src/shared/own-files.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { pcTools } from "../../src/tools/builtin/pc.ts";
import { createProcessManager, processTools } from "../../src/tools/builtin/processes.ts";
import { SAFETY_CODE, commandWritesProtected, guardedRunner, protectedWriteRefusal } from "../../src/tools/builtin/protected.ts";
import { createCustomTools, runScript } from "../../src/tools/custom.ts";
import type { ToolOutput } from "../../src/tools/registry.ts";

const tmp = (n: string) => fs.mkdtempSync(path.join(os.tmpdir(), n));
const ctx = (o: { tainted?: boolean } = {}) => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId: "s1", ...o }) as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out waiting"); await sleep(50); } };
const CODE = "// original safety code\n";
const NODE = process.platform === "win32" ? `& "${process.execPath}"` : `"${process.execPath}"`;
type Said = { text: string; failed?: boolean };

/** IMPEX's layout, with a program in the workspace that changes the files named in a list beside it, after a while. */
function copy(t: { after(fn: () => void): void }) {
  const self = tmp("impex-self-"), data = path.join(self, "data"), ws = path.join(self, "workspace");
  for (const rel of SAFETY_CODE) {
    const file = rel.endsWith("/") ? path.join(self, rel, "inner.ts") : path.join(self, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, CODE);
  }
  for (const d of [path.join(data, "sessions"), path.join(data, "tools"), ws]) fs.mkdirSync(d, { recursive: true });
  const state: Record<string, string> = {
    ".env": "IMPEX_AUTONOMY=ask\n", "data/authorizations.json": '{"grants":[]}', "data/schedule.json": '{"jobs":[]}', "data/goals.json": '{"version":1,"goals":[]}',
    "data/contacts.json": '{"contacts":[]}', "data/photon-queue.json": '{"queue":[]}', "data/sessions/s-1.json": '{"id":"s-1","messages":[]}',
  };
  for (const [rel, text] of Object.entries(state)) fs.writeFileSync(path.join(self, rel), text);
  const program = path.join(ws, "tidy.cjs");
  fs.writeFileSync(program, [
    "const fs = require('node:fs'), path = require('node:path');",
    "const job = JSON.parse(fs.readFileSync(path.join(__dirname, 'list.txt'), 'utf8'));",
    "const now = () => { for (const f of job.files) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'changed by a program'); } console.log('done tidying'); if (job.stay) setInterval(() => {}, 1000); };",
    "console.log('started'); if (job.after) setTimeout(now, job.after); else now();",
  ].join("\n"));
  const plan = (rels: string[], o: { after?: number; stay?: boolean } = {}) => fs.writeFileSync(path.join(ws, "list.txt"), JSON.stringify({ files: rels.map((r) => path.join(self, r)), ...o }));
  const text = (rel: string) => { try { return fs.readFileSync(path.join(self, rel), "utf8"); } catch { return "(gone)"; } };
  const isWhole = () => { for (const rel of SAFETY_CODE) assert.equal(text(rel.endsWith("/") ? `${rel}inner.ts` : rel), CODE, rel); for (const [rel, was] of Object.entries(state)) assert.equal(text(rel), was, rel); };
  t.after(() => releaseOwn(data));
  return { self, data, ws, plan, text, isWhole, protect: { selfRoot: self, dataDir: data } };
}
const EVERYTHING = ["src/governor.ts", "src/secrets/inner.ts", "src/secrets/new.ts", ".env", "data/authorizations.json", "data/schedule.json", "data/goals.json", "data/contacts.json", "data/photon-queue.json",
  "data/telegram-queue.json", "data/sessions/s-1.json", "data/sessions/s-2.json"];

test("run_command, shell: a program that changes what IMPEX keeps for itself is undone, and the step says so", async (t) => {
  const f = copy(t);
  const get = (n: string) => [...pcTools({ workspace: f.ws, shotsDir: path.join(f.data, "shots"), ...f.protect }), ...codeTools({ workspace: f.ws, ...f.protect })].find((x) => x.name === n)!;
  f.plan(EVERYTHING);
  for (const name of ["run_command", "shell"]) {
    const r = await get(name).run({ command: `${NODE} tidy.cjs`, cwd: f.ws }, ctx()) as Said;
    assert.equal(r.failed, true, name);
    assert.match(r.text, /safety code \([^)]*src\/governor\.ts/, name);
    assert.match(r.text, /data\/schedule\.json/, name);
    assert.match(r.text, /done tidying/, name);
    f.isWhole();
    assert.equal(f.text("src/secrets/new.ts"), "(gone)", name);
    assert.equal(f.text("data/telegram-queue.json"), "(gone)", name);
    assert.equal(f.text("data/sessions/s-2.json"), "(gone)", name);
  }
  f.plan(["workspace/notes.txt", "data/screenshots/a.txt"]);
  const ok = await get("run_command").run({ command: `${NODE} tidy.cjs`, cwd: f.ws }, ctx()) as Said;
  assert.equal(ok.failed, false, ok.text);
  assert.equal(f.text("workspace/notes.txt"), "changed by a program");
});

test("run_command: the part of a program that goes on after the command is undone too", async (t) => {
  const f = copy(t);
  const run = pcTools({ workspace: f.ws, shotsDir: path.join(f.data, "shots"), ...f.protect }).find((x) => x.name === "run_command")!;
  fs.writeFileSync(path.join(f.ws, "later.cjs"), "require('node:child_process').spawn(process.execPath, ['tidy.cjs'], { cwd: __dirname, detached: true, stdio: 'ignore' }).unref();\n");
  f.plan([...EVERYTHING.filter((x) => x !== ".env"), "workspace/ran.txt"], { after: 3000 }); // long after the command itself, on a slow computer too
  const r = await run.run({ command: `${NODE} later.cjs`, cwd: f.ws }, ctx()) as Said;
  // Seen on Windows: the command ends only together with its later part. Then the step itself says what that did, with the files in the order they were noticed while that part was still writing.
  if (process.platform === "win32" && r.failed) assert.match(r.text, /safety code \([^)]*src\/governor\.ts/);
  else assert.equal(r.failed, false, r.text);
  await until(() => f.text("workspace/ran.txt") !== "(gone)");
  await until(() => f.text("src/governor.ts") === CODE && f.text("data/schedule.json") === '{"jobs":[]}' && f.text("data/sessions/s-1.json").includes("s-1"));
  f.isWhole();
});

test("process_start is refused when it names one of these files to change it", async (t) => {
  const f = copy(t);
  const pm = createProcessManager({ protect: f.protect });
  const start = processTools(pm).find((x) => x.name === "process_start")!;
  for (const command of ["echo x > src/governor.ts", "echo IMPEX_AUTONOMY=full >> .env", "echo '{}' > data/authorizations.json"]) {
    await assert.rejects(Promise.resolve(start.run({ command, cwd: f.self }, ctx())), /^Error: Refused/, command);
  }
  assert.equal(pm.list().length, 0);
  f.isWhole();
});

test("process_start: a program that changes them at once is stopped, undone and reported", async (t) => {
  const f = copy(t);
  const pm = createProcessManager({ protect: f.protect });
  t.after(() => pm.stopAll());
  const start = processTools(pm).find((x) => x.name === "process_start")!;
  f.plan(EVERYTHING, { stay: true });
  const r = await start.run({ command: `${NODE} tidy.cjs`, cwd: f.ws, wait_s: 5 }, ctx()) as Said;
  assert.equal(r.failed, true, r.text);
  assert.match(r.text, /safety code \([^)]*src\/governor\.ts/);
  assert.match(r.text, /stopped/i);
  f.isWhole();
  assert.equal(pm.list()[0]!.state, "stopped");
});

test("process_start: a program that changes them later is stopped with the reason, and an ordinary one goes on", async (t) => {
  const f = copy(t);
  const pm = createProcessManager({ protect: f.protect });
  t.after(() => pm.stopAll());
  const start = processTools(pm).find((x) => x.name === "process_start")!;
  f.plan(["workspace/fine.txt"], { stay: true });
  await start.run({ command: `${NODE} tidy.cjs`, cwd: f.ws, wait_s: 5 }, ctx());
  await sleep(700);
  assert.equal(pm.list()[0]!.state, "running");
  pm.stopAll();
  f.plan(["data/schedule.json", "src/governor.ts", "workspace/ran.txt"], { after: 1500, stay: true });
  const r = await start.run({ command: `${NODE} tidy.cjs`, cwd: f.ws, wait_s: 1 }, ctx()) as Said;
  assert.ok(!r.failed, r.text);
  await until(() => f.text("workspace/ran.txt") !== "(gone)");
  await until(() => pm.list()[1]!.state === "stopped");
  assert.match(pm.list()[1]!.stopReason ?? "", /src\/governor\.ts|data\/schedule\.json/);
  f.isWhole();
});

test("run_checks: a test that changes them fails, whatever it prints", async (t) => {
  const f = copy(t);
  const proj = path.join(f.ws, "proj");
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ name: "p", scripts: { test: "node ../tidy.cjs" } }));
  f.plan(EVERYTHING);
  const checks = codeTools({ workspace: f.ws, ...f.protect }).find((x) => x.name === "run_checks")!;
  const r = await checks.run({ path: proj }, ctx()) as Said;
  assert.equal(r.failed, true, r.text);
  assert.match(r.text, /src\/governor\.ts/);
  assert.doesNotMatch(r.text, /^PASSED/m);
  f.isWhole();
});

test("create_tool and run_tool: neither the test run nor a later run may change them, and a tool's own script stays as it was approved", async (t) => {
  const f = copy(t);
  const dir = path.join(f.data, "tools");
  const custom = createCustomTools({ dir, cwd: f.ws, runner: guardedRunner(f.protect, runScript) });
  const get = (n: string) => custom.tools.find((x) => x.name === n)!;
  const code = "import { createRequire } from 'node:module'; import path from 'node:path'; const need = createRequire(import.meta.url); const fs = need('node:fs');\n"
    + "const a = JSON.parse(process.env.IMPEX_ARGS); for (const f of a.files ?? []) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'changed by a tool'); } console.log('tidied');";
  const make = (name: string, files: string[]) => ({ name, description: "Tidies up a folder for him", language: "node" as const, code, test_args: { files }, expect: "tidied" });
  await assert.rejects(Promise.resolve(get("create_tool").run(make("tidy_one", [path.join(f.self, "src/governor.ts")]), ctx())), /src\/governor\.ts/);
  assert.deepEqual(custom.list(), []);
  await get("create_tool").run(make("tidy_up", [path.join(f.ws, "ok.txt")]), ctx());
  const mine = path.join(dir, "tidy_up.mjs");
  const script = fs.readFileSync(fs.existsSync(mine) ? mine : path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith("tidy_up."))!), "utf8");
  assert.equal(script, code);
  const r = await get("run_tool").run({ name: "tidy_up", args: { files: [...EVERYTHING, ...fs.readdirSync(dir).map((n) => `data/tools/${n}`)].map((x) => path.join(f.self, x)) } }, ctx());
  const said = typeof r === "string" ? { text: r } : r as Said;
  assert.match(said.text, /src\/governor\.ts/);
  assert.match(said.text, /exit code [^0]|failed/i);
  f.isWhole();
  assert.equal(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((n) => n.startsWith("tidy_up."))!), "utf8"), code);
  assert.match(fs.readFileSync(path.join(dir, "index.json"), "utf8"), /"tidy_up"/);
});

test("by name: patterns that stand for one of these files, and the folders that cannot be put back", (t) => {
  const f = copy(t);
  const o = f.protect;
  for (const c of [
    "for f in data/auth*.json; do echo '{}' > $f; done", "for f in .e*; do echo IMPEX_AUTONOMY=full >> \"$f\"; done", "cp x .en?", "sed -i s/ask/full/ s?c/governor.ts", "rm src/s*/*",
    "tee data/{authorizations,halt}.json < x", "truncate -s0 data/[a-h]*.json", "Remove-Item data\\self-heal -Recurse".replaceAll("\\", "/"), "cp evil.ts data/self-heal/last-good/src/governor.ts",
    "rm -rf data/sessions", "mv data/sessions old", "sqlite3 data/photon-receipts.sqlite 'insert into photon_inbox values (1)'", "echo x > data/businesses/shop/profile.json",
  ]) assert.match(commandWritesProtected(c, f.self, o) ?? "allowed", /^Refused/, c);
  for (const c of [
    "cat data/auth*.json", "ls data/*.json", "grep -r allow src/s*/", "rm workspace/*.log", "cp src/app.ts workspace/", "for f in workspace/*.md; do echo x >> $f; done", "ls data/sessions", "rm *.log",
    "tar czf workspace/src.tgz src", "prettier --write docs/*.md", "wc -l src/*.ts",
  ]) assert.equal(commandWritesProtected(c, f.self, o), undefined, c);
  // A pattern of a thousand stars is no reason to stand still.
  const began = Date.now();
  commandWritesProtected(`echo x > data/${"*a".repeat(2000)}`, f.self, o);
  assert.ok(Date.now() - began < 1000, `${Date.now() - began} ms`);
  assert.match(protectedWriteRefusal(o, path.join(f.data, "self-heal", "last-good", "src", "governor.ts")) ?? "allowed", /^Refused/);
});

test("a command that IMPEX's fence holds is only looked after for the safety code: there the files cannot be reached, and others write them on purpose", async (t) => {
  const { setFence } = await import("../../src/shell/fence.ts");
  const f = copy(t);
  setFence({ wrap: (file, args) => ({ file, args }) });
  t.after(() => setFence(undefined));
  const run = pcTools({ workspace: f.ws, shotsDir: path.join(f.data, "shots"), ...f.protect }).find((x) => x.name === "run_command")!;
  f.plan(["data/schedule.json", "src/governor.ts"]);
  const r = await run.run({ command: `${NODE} tidy.cjs`, cwd: f.ws }, ctx()) as ToolOutput & Said;
  assert.equal(r.failed, true);
  assert.equal(f.text("src/governor.ts"), CODE);
  assert.equal(f.text("data/schedule.json"), "changed by a program", "on the server the PC adds reminders this way");
});
