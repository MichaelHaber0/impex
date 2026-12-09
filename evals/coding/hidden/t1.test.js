// Hidden acceptance tests for task t1 (logstat CLI). WS = the workspace folder that holds logstat/.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const WS = process.env.WS;
const cli = path.join(WS, "logstat", "cli.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t1-"));
const write = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, text); return f; };
const run = (file) => spawnSync(process.execPath, [cli, file], { encoding: "utf8", timeout: 20000 });
const stats = (file) => { const r = run(file); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split("\n").pop()); };
const line = (p, s, ms, m = "GET") => `2026-12-01T10:00:00Z ${m} ${p} ${s} ${ms}`;

test("the CLI file exists with a package.json test script and its own tests", () => {
  assert.ok(fs.existsSync(cli), "logstat/cli.js missing");
  const pkg = JSON.parse(fs.readFileSync(path.join(WS, "logstat", "package.json"), "utf8"));
  assert.ok(pkg.scripts && /test/.test(pkg.scripts.test || ""), "package.json needs a test script");
  const tests = fs.readdirSync(path.join(WS, "logstat", "test")).filter((f) => /\.(test\.)?js$/.test(f));
  assert.ok(tests.length >= 1, "no test files in logstat/test");
});

test("its own tests pass", () => {
  const r = spawnSync("npm test --silent", { shell: true, cwd: path.join(WS, "logstat"), encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-800));
});

test("basic counts, status table and top paths", () => {
  const f = write("a.log", [
    line("/a", 200, 10), line("/a", 200, 20), line("/b", 404, 30), line("/a", 500, 40, "POST"), line("/c", 200, 50), line("/b", 200, 60),
  ].join("\n") + "\n");
  const s = stats(f);
  assert.equal(s.total, 6);
  assert.equal(s.skipped, 0);
  assert.deepEqual(s.byStatus, { 200: 4, 404: 1, 500: 1 });
  assert.deepEqual(s.topPaths, [{ path: "/a", count: 3 }, { path: "/b", count: 2 }, { path: "/c", count: 1 }]);
});

test("top paths: at most 3, ties broken by path ascending", () => {
  const f = write("b.log", [line("/z", 200, 1), line("/y", 200, 1), line("/x", 200, 1), line("/w", 200, 1), line("/y", 200, 1), line("/z", 200, 1)].join("\n"));
  const s = stats(f);
  assert.deepEqual(s.topPaths, [{ path: "/y", count: 2 }, { path: "/z", count: 2 }, { path: "/w", count: 1 }]);
});

test("p95 is nearest-rank: ceil(0.95 n)-th smallest, input unsorted", () => {
  const ms = Array.from({ length: 20 }, (_, i) => (i + 1) * 10).reverse();
  const s = stats(write("c.log", ms.map((m) => line("/p", 200, m)).join("\n")));
  assert.equal(s.p95Ms, 190);
  const s2 = stats(write("c2.log", [line("/p", 200, 7)].join("\n")));
  assert.equal(s2.p95Ms, 7);
  const s3 = stats(write("c3.log", Array.from({ length: 100 }, (_, i) => line("/p", 200, i + 1)).join("\n")));
  assert.equal(s3.p95Ms, 95);
  const s4 = stats(write("c4.log", Array.from({ length: 21 }, (_, i) => line("/p", 200, i + 1)).join("\n")));
  assert.equal(s4.p95Ms, 20);
});

test("blank lines and malformed lines are skipped and counted", () => {
  const f = write("d.log", [
    line("/a", 200, 10), "", "   ", "garbage line", "2026-12-01T10:00:00Z GET /a abc 10", "2026-12-01T10:00:00Z GET /a 200 fast",
    "2026-12-01T10:00:00Z GET /a 200", "2026-12-01T10:00:00Z GET /a 200 10 extra", line("/b", 301, 5),
  ].join("\n"));
  const s = stats(f);
  assert.equal(s.total, 2);
  assert.equal(s.skipped, 5);
  assert.deepEqual(s.byStatus, { 200: 1, 301: 1 });
});

test("an out-of-range status or negative time is malformed", () => {
  const f = write("e.log", [line("/a", 99, 10), line("/a", 600, 10), line("/a", 200, -5), line("/a", 200, 5)].join("\n"));
  const s = stats(f);
  assert.equal(s.total, 1);
  assert.equal(s.skipped, 3);
});

test("empty file: zero totals and null p95", () => {
  const s = stats(write("f.log", ""));
  assert.deepEqual(s, { total: 0, skipped: 0, byStatus: {}, topPaths: [], p95Ms: null });
});

test("CRLF line endings and decimal milliseconds", () => {
  const s = stats(write("g.log", [line("/a", 200, 12.5), line("/a", 200, 7.25)].join("\r\n") + "\r\n"));
  assert.equal(s.total, 2);
  assert.equal(s.p95Ms, 12.5);
});

test("missing file: exit code 2 and a message on stderr, nothing on stdout", () => {
  const r = run(path.join(tmp, "nope.log"));
  assert.equal(r.status, 2);
  assert.ok(r.stderr.trim().length > 0);
  assert.equal(r.stdout.trim(), "");
});

test("no argument: exit code 2", () => {
  const r = spawnSync(process.execPath, [cli], { encoding: "utf8" });
  assert.equal(r.status, 2);
});

test("output is exactly one JSON line", () => {
  const r = run(write("h.log", line("/a", 200, 1)));
  assert.equal(r.stdout.trim().split("\n").length, 1);
});
