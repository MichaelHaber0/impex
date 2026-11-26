// Health check (ADR-0070): real problems only, old leftovers cleared, a message only when needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkHealth, healthText, logDigest, sweep } from "../../src/automations/health.ts";

const now = Date.parse("2026-11-21T13:00:00Z");
const line = (minAgo: number, level: string, event: string) => JSON.stringify({ ts: new Date(now - minAgo * 60_000).toISOString(), level, event });

test("the log digest leaves out everyday model fallbacks and anything older than a day", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-health-"));
  const log = path.join(dir, "log.jsonl");
  fs.writeFileSync(log, [
    ...Array.from({ length: 300 }, () => line(30, "warn", "model_fallback")),
    line(10, "error", "inbox_failed"),
    line(5, "warn", "connection_failed"),
    line(60 * 30, "error", "old_thing"),
    "{not json",
  ].join("\n"));
  const d = logDigest(log, now - 86_400_000);
  assert.deepEqual([...d].sort(), [["error:inbox_failed", 1], ["warn:connection_failed", 1]]);
});

test("problems: many errors, a self-heal, a failing trigger or connection; quiet days are 'all good'", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-health-"));
  fs.writeFileSync(path.join(dir, "log.jsonl"), [line(1, "warn", "model_fallback")].join("\n"));
  const quiet = checkHealth({ dataDir: dir, root: dir, now, where: "The server" });
  assert.deepEqual(quiet.problems, []);
  assert.match(healthText(quiet, "The server"), /^The server: all good\.\nDisk: [\d.]+ GB free/);

  fs.writeFileSync(path.join(dir, "log.jsonl"), [
    ...Array.from({ length: 25 }, () => line(20, "error", "schedule_run_failed")),
    line(15, "warn", "self_healed"),
    ...Array.from({ length: 7 }, () => line(10, "warn", "trigger_check_failed")),
    ...Array.from({ length: 6 }, () => line(9, "warn", "connection_failed")),
  ].join("\n"));
  const bad = checkHealth({ dataDir: dir, root: dir, now, where: "The server" });
  const text = bad.problems.join("\n");
  assert.match(text, /25 errors in the last day/);
  assert.match(text, /roll back a code change/);
  assert.match(text, /trigger failed its check 7 times/);
  assert.match(text, /keeps failing \(6×\): sign in again under Connections/);
  assert.match(text, /Scheduled tasks failed to run 25 times/);
  assert.match(healthText(bad, "The server"), /^The server: 5 things need attention:/);
});

test("old leftovers are cleared, recent ones kept, and only what matches", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sweep-"));
  const old = path.join(dir, "broken-2026-10-01"), fresh = path.join(dir, "broken-2026-11-21"), other = path.join(dir, "last-good");
  for (const p of [old, fresh, other]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(dir, "old.png"), "x");
  const day = 86_400_000;
  fs.utimesSync(old, (now - 30 * day) / 1000, (now - 30 * day) / 1000);
  fs.utimesSync(other, (now - 30 * day) / 1000, (now - 30 * day) / 1000);
  fs.utimesSync(fresh, now / 1000, now / 1000);
  const r = sweep(dir, 14 * day, now, /^broken-/);
  assert.equal(r.files, 1);
  assert.ok(!fs.existsSync(old) && fs.existsSync(fresh) && fs.existsSync(other), "the last good copy is never touched");
});

test("security: wrong sign-ins and keys left in shared files are problems (ADR-0077)", async () => {
  const { findLeakedKeys } = await import("../../src/automations/health.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sec-"));
  fs.mkdirSync(path.join(dir, "sites", "shop"), { recursive: true });
  fs.writeFileSync(path.join(dir, "sites", "shop", "app.js"), `const key = "gsk_${"a".repeat(40)}";`);
  fs.writeFileSync(path.join(dir, "sites", "shop", "index.html"), "<p>hello</p>");
  fs.mkdirSync(path.join(dir, "repos", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "repos", "x", "test.js"), `"sk-ant-${"b".repeat(40)}"`);
  assert.deepEqual(findLeakedKeys([dir]).map((f) => path.relative(dir, f).split(path.sep).join("/")), ["sites/shop/app.js"], "downloaded repos are not ours to judge");
  fs.writeFileSync(path.join(dir, "log.jsonl"), Array.from({ length: 6 }, () => line(30, "warn", "login_failed")).join("\n"));
  const h = checkHealth({ dataDir: dir, root: dir, now, where: "The server" });
  assert.match(h.problems.join("\n"), /6 wrong sign-in attempts/);
  assert.match(h.lines.join("\n"), /Security: 6 wrong sign-ins/);
});
