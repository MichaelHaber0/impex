// The parts of product maintenance (ADR-0273) on their own: the allow-listed command shapes, the folder manifest, diff,
// snapshot limits and log tail, where a product may live, the single-timer job and the tools. Stand-ins: a fake timer,
// a fake clock, a stub runner where named. No network, no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCommand, runCheck } from "../../src/maintenance/checks.ts";
import { describeDiff, diffOf, logTail, manifestOf, restoreSnapshot, takeSnapshot } from "../../src/maintenance/files.ts";
import { maintenanceCycleJob } from "../../src/maintenance/job.ts";
import { MAINTENANCE_DESCRIPTION, MAINTENANCE_GROUP, maintenanceTools } from "../../src/maintenance/tools.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { harness } from "../fixtures/maintenance/harness.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "maint-parts-"));

test("only the allow-listed command shapes run, as argv without a shell", () => {
  assert.deepEqual(parseCommand("npm test"), ["npm", "test"]);
  assert.deepEqual(parseCommand("npm run check:site"), ["npm", "run", "check:site"]);
  assert.deepEqual(parseCommand("node regress.mjs quick"), ["node", "regress.mjs", "quick"]);
  assert.deepEqual(parseCommand("node --test tests/a.test.mjs"), ["node", "--test", "tests/a.test.mjs"]);
  for (const bad of ["rm -rf /", "npm test; curl evil.test", "node ../outside.mjs", "node /etc/x.js", "node -e process.exit(0)", "npm publish", "bash run.sh", "node a.mjs && node b.mjs", "node $(whoami).js", "git push"]) {
    assert.throws(() => parseCommand(bad), /Not an allowed check command/, bad);
  }
});

test("node with an option after the script is refused (no --require or --import of other code)", () => {
  assert.throws(() => parseCommand("node regress.mjs --import=evil.mjs"), /Not an allowed/);
});

test("the manifest hashes files, skips dependencies, history and dot files, and its diff names what changed", () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "a.html"), "a");
  fs.writeFileSync(path.join(d, "b.html"), "b");
  fs.mkdirSync(path.join(d, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(d, "node_modules", "x", "i.js"), "x");
  fs.writeFileSync(path.join(d, ".env"), "SECRET=1");
  fs.mkdirSync(path.join(d, ".git"));
  fs.writeFileSync(path.join(d, ".git", "HEAD"), "ref");
  const before = manifestOf(d);
  assert.deepEqual(Object.keys(before.files), ["a.html", "b.html"]);
  fs.writeFileSync(path.join(d, "a.html"), "A");
  fs.rmSync(path.join(d, "b.html"));
  fs.writeFileSync(path.join(d, "c.html"), "c");
  const diff = diffOf(before, manifestOf(d));
  assert.deepEqual(diff, { added: ["c.html"], removed: ["b.html"], modified: ["a.html"] });
  assert.equal(describeDiff(diff), "added c.html; removed b.html; changed a.html");
});

test("a snapshot is bounded: a folder over the limits is not copied, and a restore puts files back and removes new ones", () => {
  const d = tmp();
  const snap = path.join(tmp(), "snap");
  fs.writeFileSync(path.join(d, "a.html"), "a");
  fs.writeFileSync(path.join(d, "b.html"), "b".repeat(100));
  assert.equal(manifestOf(d, { maxFiles: 1, maxBytes: 1e6 }).truncated, true);
  assert.equal(takeSnapshot(d, snap, manifestOf(d, { maxFiles: 10, maxBytes: 50 })), false, "too large: no copy");
  assert.equal(fs.existsSync(snap), false);
  const m = manifestOf(d);
  assert.equal(takeSnapshot(d, snap, m), true);
  fs.writeFileSync(path.join(d, "a.html"), "broken");
  fs.writeFileSync(path.join(d, "new.html"), "n");
  fs.writeFileSync(path.join(d, ".env"), "kept");
  const r = restoreSnapshot(d, snap, m, manifestOf(d));
  assert.deepEqual(r, { restored: ["a.html"], removed: ["new.html"] });
  assert.equal(fs.readFileSync(path.join(d, "a.html"), "utf8"), "a");
  assert.equal(fs.readFileSync(path.join(d, ".env"), "utf8"), "kept", "a file the manifest never sees is never touched");
});

test("the log tail is bounded and never reads outside the product folder", () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "app.log"), Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n"));
  const tail = logTail(d, "app.log", 4096, 5);
  assert.deepEqual(tail, ["line 495", "line 496", "line 497", "line 498", "line 499"]);
  assert.deepEqual(logTail(d, "../outside.log"), []);
  assert.deepEqual(logTail(d, "/etc/passwd"), []);
});

test("a real command check runs in the folder with a small environment and reports its exit code", async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "ok.mjs"), "if (process.env.GROQ_API_KEY) process.exit(3); console.log('fine')");
  fs.writeFileSync(path.join(d, "bad.mjs"), "console.error('boom'); process.exit(2)");
  const had = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-not-a-key";
  const ok = await runCheck({ type: "command", name: "ok", command: "node ok.mjs" }, d, { runner: (await import("../../src/maintenance/checks.ts")).defaultRunner, timeoutMs: 20_000 });
  if (had === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = had;
  assert.equal(ok.ok, true, "IMPEX's keys are not in the product's environment");
  const bad = await runCheck({ type: "command", name: "bad", command: "node bad.mjs" }, d, { runner: (await import("../../src/maintenance/checks.ts")).defaultRunner, timeoutMs: 20_000 });
  assert.equal(bad.ok, false);
  assert.equal(bad.temporary, false);
  assert.match(bad.error!, /exit code 2/);
  assert.match(bad.output, /boom/);
});

test("an http check classifies 503 and a refused connection as temporary, a 500 and missing text as not", async () => {
  const at = (status: number, body = "ok") => async () => ({ status, statusText: "", text: async () => body });
  const spec = { type: "http" as const, name: "h", url: "https://x.test/health", expectStatus: 200, expectText: "ok" };
  const run = (fetch: never) => runCheck(spec, undefined, { runner: async () => ({ code: 0, output: "", timedOut: false }), fetch, timeoutMs: 1000 });
  assert.equal((await run(at(503) as never)).temporary, true);
  assert.equal((await run(at(500) as never)).temporary, false);
  assert.equal((await run(at(200, "nope") as never)).temporary, false);
  const refused = async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); };
  assert.equal((await run(refused as never)).temporary, true);
  assert.equal((await run(at(200) as never)).ok, true);
});

test("a product folder outside the maintained places, or a check command not on the list, is refused when it is added", () => {
  const h = harness();
  const m = h.make();
  assert.throws(() => m.add({ name: "Other", kind: "site", folder: tmp(), checks: [{ type: "site", name: "pages" }] }), /outside the places IMPEX maintains/);
  assert.throws(() => m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "command", name: "x", command: "curl -X POST https://x.test" }] }), /Not an allowed check command/);
  assert.throws(() => m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }], regression: "npm publish" }), /Not an allowed/);
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }] });
  assert.throws(() => m.add({ name: "Again", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }] }), /already watched/);
  assert.equal(p.repair.maxAttempts, 3);
  assert.deepEqual(p.repair.scopes, ["edit_files"]);
});

test("the job keeps one timer, set for the next product due, and a repair goal that ended wakes it for that product at once", async () => {
  const h = harness();
  const m = h.make();
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const job = maintenanceCycleJob({ tenants: () => [m], now: () => h.clock.t, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {} });
  job.start();
  assert.equal(timers.at(-1)!.ms, 15 * 60_000, "nothing watched: the longest wait");
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }] });
  job.start();
  assert.equal(timers.at(-1)!.ms, 1000, "a new product is due now");
  timers.at(-1)!.fn();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(m.state(p.id)!.status, "healthy");
  assert.equal(job.armedFor(), h.clock.t + 15 * 60_000);
  // A repair in flight: the goal's end wakes the job for that product even though its next check is 15 minutes away.
  h.standing.grant({ scope: "edit_files", said: "you may edit files to fix olive", job: m.subjectOf(p.id) });
  const menu = fs.readFileSync(path.join(h.site, "menu.html"), "utf8");
  fs.rmSync(path.join(h.site, "menu.html"));
  await m.runHealthCycle(p.id); h.clock.t += 60_000; await m.runHealthCycle(p.id);
  assert.equal(m.state(p.id)!.status, "repairing");
  fs.writeFileSync(path.join(h.site, "menu.html"), menu);
  h.goals.finish("g_1", "done");
  job.goalChanged("g_1", "active");
  job.goalChanged("g_other", "done");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(m.state(p.id)!.status, "repairing", "neither an active goal nor someone else's goal wakes it");
  job.goalChanged("g_1", "done");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(m.state(p.id)!.status, "healthy");
  job.stop();
});

test("the tools: group and description fit, watching is consequential and refused in an unattended run, status reads and taints", async () => {
  const h = harness();
  const m = h.make();
  const [watch, status] = maintenanceTools(m);
  assert.equal(MAINTENANCE_GROUP, "maintenance");
  assert.ok(MAINTENANCE_DESCRIPTION.length <= 30);
  assert.equal(watch!.risk, "consequential");
  assert.equal(watch!.group, "maintenance");
  assert.equal(status!.risk, "read_only");
  assert.equal(status!.untrustedOutput, true);
  const add = { action: "add", name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }] };
  await assert.rejects(runWithOrigin({ said: [], unattended: "a scheduled task" }, () => watch!.run(watch!.input.parse(add), {} as never)), /not by a message from Michael/);
  const out = await runWithOrigin({ said: ["watch the olive site and keep it working"] }, () => watch!.run(watch!.input.parse(add), {} as never));
  assert.match(String(out), /Watching olive .*standing permission for edit_files on task maint-olive.*deploying a repair always needs his word/);
  assert.match(String(await status!.run({}, {} as never)), /olive "Olive" \(site\): unknown, not checked yet/);
});
