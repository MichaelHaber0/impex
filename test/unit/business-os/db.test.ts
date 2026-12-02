// The per-business database (ADR-0091): atomic counters, once-only external actions, all-or-nothing transactions,
// and data that outlives the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { BusinessDb, newId } from "../../../src/business-os/db.ts";
import { memDb, tmp } from "./kit.ts";

test("a counter reserves only while the total stays within its maximum", () => {
  const db = memDb();
  assert.equal(db.reserve("2026-12-02", "sends", 300, 200), true);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 101), false);
  assert.equal(db.used("2026-12-02", "sends"), 200);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 100), true);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 1), false);
  assert.equal(db.reserve("2026-12-03", "sends", 300, 300), true, "a new window starts empty");
  db.release("2026-12-02", "sends", 50);
  assert.equal(db.used("2026-12-02", "sends"), 250);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 0), false, "nothing is not a reservation");
  assert.equal(db.reserve("2026-12-02", "other", 5, 6), false, "more than the maximum never fits");
  db.close();
});

test("two connections to one file cannot pass a counter's maximum together", () => {
  const file = path.join(tmp(), "acme", "business.db");
  const a = new BusinessDb(file);
  const b = new BusinessDb(file);
  let granted = 0;
  for (let i = 0; i < 12; i++) if ((i % 2 ? a : b).reserve("day", "replies", 7)) granted++;
  assert.equal(granted, 7);
  assert.equal(a.used("day", "replies"), 7);
  assert.equal(b.used("day", "replies"), 7);
  a.close();
  b.close();
});

test("an external action begins once and is never begun again, whatever its outcome", () => {
  const db = memDb();
  assert.equal(db.beginAction("send:campaign-7", 1, { recipients: 12 }), true);
  assert.equal(db.beginAction("send:campaign-7", 2), false);
  assert.equal(db.actionStatus("send:campaign-7"), "pending");
  db.finishAction("send:campaign-7", "uncertain", 3);
  assert.equal(db.beginAction("send:campaign-7", 4), false, "an unclear outcome is not a licence to repeat");
  assert.deepEqual(db.openActions().map((a) => [a.id, a.status]), [["send:campaign-7", "uncertain"]]);
  db.finishAction("send:campaign-7", "done", 5);
  assert.deepEqual(db.openActions(), []);
  assert.equal(db.actionStatus("never-begun"), undefined);
  db.close();
});

test("a transaction is all-or-nothing, and a nested one is part of the outer", () => {
  const db = memDb();
  assert.throws(() => db.transaction(() => { db.set("a", 1); throw new Error("boom"); }), /boom/);
  assert.equal(db.get("a"), undefined);
  db.transaction(() => { db.set("b", 1); db.transaction(() => db.set("c", 2)); });
  assert.equal(db.get("b"), 1);
  assert.equal(db.get("c"), 2);
  assert.throws(() => db.transaction(() => { db.set("d", 1); db.transaction(() => { db.set("e", 2); throw new Error("inner"); }); }), /inner/);
  assert.equal(db.get("d"), undefined, "the outer work is undone with the inner failure");
  assert.equal(db.get("e"), undefined);
  assert.equal(db.transaction(() => 7), 7, "and the database is usable afterwards");
  db.close();
});

test("data outlives the process, and a backup is a complete copy", () => {
  const dir = tmp();
  const file = path.join(dir, "acme", "business.db");
  const db = new BusinessDb(file);
  db.set("cycle_last", { kind: "A", date: "2026-12-02" });
  db.audit(10, "order_imported", "ref-1", { cents: 24_000 });
  db.reserve("2026-12-02", "sends", 300, 40);
  db.beginAction("send:1", 11);
  db.backup(path.join(dir, "acme", "backups", "first.db"));
  db.set("after_backup", true);
  db.close();

  const again = new BusinessDb(file);
  assert.deepEqual(again.get("cycle_last"), { kind: "A", date: "2026-12-02" });
  assert.equal(again.used("2026-12-02", "sends"), 40);
  assert.equal(again.actionStatus("send:1"), "pending");
  assert.deepEqual(again.auditSince(0).map((r) => [r.event, r.subject, r.detail]), [["order_imported", "ref-1", { cents: 24_000 }]]);
  again.set("cycle_last", undefined);
  assert.equal(again.get("cycle_last"), undefined);
  again.close();

  const copy = new BusinessDb(path.join(dir, "acme", "backups", "first.db"));
  assert.deepEqual(copy.get("cycle_last"), { kind: "A", date: "2026-12-02" });
  assert.equal(copy.get("after_backup"), undefined);
  copy.close();
});

test("ids are prefixed and unique", () => {
  const ids = new Set(Array.from({ length: 200 }, () => newId("job")));
  assert.equal(ids.size, 200);
  assert.match([...ids][0]!, /^job_[a-f0-9]{16}$/);
});
