// Business OS foundations (ADR-0091): the per-business database, the durable job queue, the registry and the stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { JobQueue, Deferred, Permanent, backoffMs } from "../../../src/business-os/queue.ts";
import { BusinessRegistry, ownsSecret } from "../../../src/business-os/registry.ts";
import { EmergencyStop } from "../../../src/business-os/stop.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-bos-"));
const T0 = Date.parse("2026-12-02T15:00:00Z");

test("db: counters reserve atomically up to the maximum and release", () => {
  const db = new BusinessDb(":memory:");
  assert.equal(db.reserve("2026-12-02", "sends", 300, 250), true);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 51), false);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 50), true);
  assert.equal(db.used("2026-12-02", "sends"), 300);
  assert.equal(db.reserve("2026-12-02", "sends", 300, 0), false);
  db.release("2026-12-02", "sends", 10);
  assert.equal(db.used("2026-12-02", "sends"), 290);
  assert.equal(db.used("2026-12-03", "sends"), 0);
});

test("db: once-only actions begin once and stay open until finished", () => {
  const db = new BusinessDb(":memory:");
  assert.equal(db.beginAction("send:c1", T0), true);
  assert.equal(db.beginAction("send:c1", T0 + 1), false);
  assert.equal(db.actionStatus("send:c1"), "pending");
  db.finishAction("send:c1", "uncertain", T0 + 2);
  assert.deepEqual(db.openActions().map((a) => a.status), ["uncertain"]);
  db.finishAction("send:c1", "done", T0 + 3);
  assert.equal(db.openActions().length, 0);
});

test("db: a transaction rolls back on error and the file survives a reopen; backup is a full copy", () => {
  const dir = tmp();
  const file = path.join(dir, "b", "business.db");
  const db = new BusinessDb(file);
  db.set("k", { a: 1 });
  assert.throws(() => db.transaction(() => { db.set("k", { a: 2 }); throw new Error("boom"); }));
  assert.deepEqual(db.get("k"), { a: 1 });
  db.backup(path.join(dir, "backup.db"));
  db.close();
  const again = new BusinessDb(file);
  assert.deepEqual(again.get("k"), { a: 1 });
  again.close();
  const copy = new BusinessDb(path.join(dir, "backup.db"));
  assert.deepEqual(copy.get("k"), { a: 1 });
  copy.close();
});

test("queue: enqueue is idempotent by key; claim leases; complete finishes", () => {
  const q = new JobQueue(new BusinessDb(":memory:"));
  const a = q.enqueue("cycle", { day: "2026-12-02" }, { now: T0, key: "cycle:2026-12-02" });
  const b = q.enqueue("cycle", { day: "2026-12-02" }, { now: T0 + 5, key: "cycle:2026-12-02" });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.job.id, a.job.id);
  const job = q.claim(T0)!;
  assert.equal(job.status, "running");
  assert.equal(job.attempts, 1);
  assert.equal(q.claim(T0 + 1), undefined, "a held job is not handed out twice");
  assert.equal(q.owns(job, T0 + 1), true);
  q.complete(job, T0 + 2, { sent: 0 });
  assert.equal(q.get(job.id)!.status, "done");
  assert.deepEqual(q.get(job.id)!.result, { sent: 0 });
});

test("queue: a crashed holder's job comes back after the lease, and the stale holder can neither complete nor fail it", () => {
  const db = new BusinessDb(":memory:");
  const q = new JobQueue(db);
  q.enqueue("sync", {}, { now: T0 });
  const first = q.claim(T0, 60_000)!;
  const second = q.claim(T0 + 61_000, 60_000)!;
  assert.equal(second.id, first.id);
  assert.equal(second.attempts, 2);
  assert.equal(q.owns(first, T0 + 61_001), false);
  q.complete(first, T0 + 62_000);
  assert.equal(q.get(first.id)!.status, "running", "the stale holder's complete is ignored");
  assert.equal(db.auditSince(0).filter((a) => a.event === "job_done").length, 0, "an ignored complete is not audited as done");
  q.fail(first, T0 + 62_000, new Error("late failure"));
  assert.equal(q.get(first.id)!.status, "running", "the stale holder's fail is ignored");
  assert.equal(q.get(first.id)!.leaseToken, second.leaseToken);
  q.complete(second, T0 + 63_000);
  assert.equal(q.get(first.id)!.status, "done");
});

test("queue: failures back off exponentially, die at maxAttempts; Deferred is not an attempt; Permanent fails at once", () => {
  const q = new JobQueue(new BusinessDb(":memory:"));
  assert.equal(backoffMs(1), 30_000);
  assert.equal(backoffMs(3), 120_000);
  assert.equal(backoffMs(30), 6 * 3_600_000);
  const { job } = q.enqueue("send", {}, { now: T0, maxAttempts: 2 });
  let j = q.claim(T0)!;
  assert.equal(q.fail(j, T0, new Error("503")), "queued");
  assert.equal(q.get(job.id)!.runAt, T0 + 30_000);
  assert.equal(q.claim(T0 + 29_000), undefined);
  j = q.claim(T0 + 30_000)!;
  assert.equal(q.fail(j, T0 + 30_000, new Error("503")), "dead");

  const d = q.enqueue("send", {}, { now: T0 }).job;
  j = q.claim(T0)!;
  assert.equal(j.id, d.id);
  assert.equal(q.fail(j, T0, new Deferred("stopped", T0 + 3_600_000)), "queued");
  assert.equal(q.get(d.id)!.attempts, 0);
  assert.equal(q.get(d.id)!.runAt, T0 + 3_600_000);

  const p = q.enqueue("send", {}, { now: T0 }).job;
  j = q.claim(T0)!;
  assert.equal(j.id, p.id);
  assert.equal(q.fail(j, T0, new Permanent("refused by policy")), "failed");
});

test("queue: the emergency stop cancels queued and running jobs, not finished ones", () => {
  const q = new JobQueue(new BusinessDb(":memory:"));
  q.enqueue("a", {}, { now: T0 });
  q.enqueue("b", {}, { now: T0 });
  const done = q.enqueue("c", {}, { now: T0 - 10 }).job;
  const c = q.claim(T0)!;
  assert.equal(c.id, done.id);
  q.complete(c, T0);
  q.claim(T0);
  assert.equal(q.cancelPending(T0, "emergency stop"), 2);
  assert.equal(q.claim(T0 + 1e9), undefined);
  assert.equal(q.get(done.id)!.status, "done");
});

test("registry: a new business starts safe whatever the input says", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  const p = reg.create({ id: "acme", name: "Acme Supply", mode: "autonomous", dryRun: false, enabled: true, permissions: { "marketing.send": true },
    budget: { monthlyCents: 50_000, dailyCents: 0, perTransactionCents: 0, categories: ["ads"], merchants: [], recurringAllowed: true } } as never);
  assert.equal(p.enabled, false);
  assert.equal(p.mode, "advisory");
  assert.equal(p.dryRun, true);
  assert.deepEqual(p.permissions, {});
  assert.equal(p.budget.monthlyCents, 0);
  assert.throws(() => reg.create({ id: "acme", name: "Again" }));
  assert.throws(() => reg.create({ id: "../evil", name: "Evil" }));
  assert.throws(() => reg.create({ id: "other", name: "Other", integrations: { brevo: { kind: "brevo", secretRef: "biz.acme.brevo-api-key" } } }), /credentials/);
});

test("registry: protected fields need the owner; a partial patch keeps the other fields of a section", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  reg.create({ id: "acme", name: "Acme Supply" });
  assert.throws(() => reg.update("acme", { mode: "autonomous" }), /Only the owner/);
  assert.throws(() => reg.update("acme", { budget: { monthlyCents: 100 } } as never), /Only the owner/);
  assert.equal(reg.update("acme", { description: "Wholesale bedding" }).description, "Wholesale bedding");
  reg.update("acme", { budget: { monthlyCents: 10_000, categories: ["software"], recurringAllowed: true } } as never, { via: "cli" });
  const p = reg.update("acme", { budget: { monthlyCents: 20_000 } } as never, { via: "dashboard" });
  assert.equal(p.budget.monthlyCents, 20_000);
  assert.deepEqual(p.budget.categories, ["software"], "a patch of one budget field keeps the others");
  assert.equal(p.budget.recurringAllowed, true);
  const m = reg.update("acme", { marketing: { dailyLimit: 200 } } as never, { via: "cli" });
  assert.equal(m.marketing.dailyLimit, 200);
  const m2 = reg.update("acme", { marketing: { templateCampaignId: 4 } } as never, { via: "cli" });
  assert.equal(m2.marketing.dailyLimit, 200, "the marketing section merges too");
  const perms = reg.update("acme", { permissions: { "marketing.send": true } }, { via: "cli" });
  const perms2 = reg.update("acme", { permissions: { "support.reply": true } }, { via: "cli" });
  assert.deepEqual(perms2.permissions, { ...perms.permissions, "support.reply": true });
  assert.equal(reg.get("acme")!.budget.monthlyCents, 20_000, "persisted");
  assert.deepEqual(reg.list().map((b) => b.id), ["acme"]);
});

test("registry: a business may read only its own credentials", () => {
  assert.equal(ownsSecret("acme", "biz.acme.brevo-api-key"), true);
  assert.equal(ownsSecret("acme", "biz.acme-two.brevo-api-key"), false);
  assert.equal(ownsSecret("acme", "biz.other.brevo-api-key"), false);
  assert.equal(ownsSecret("acme", "biz.acme..x"), false);
  assert.equal(ownsSecret("acme", "groq-api-key"), false);
});

test("stop: global or per business, read from disk by every holder; resume needs the owner; listeners fire", () => {
  const dir = tmp();
  const a = new EmergencyStop(dir, () => T0);
  const b = new EmergencyStop(dir, () => T0);
  const heard: string[] = [];
  a.onStop((s) => heard.push(s));
  a.stop({ business: "acme", reason: "bad send", by: "dashboard" });
  assert.equal(b.stopped("acme")?.reason, "bad send");
  assert.equal(b.stopped("other"), undefined);
  assert.equal(b.stopped(), undefined, "a business stop is not a global stop");
  assert.equal(b.anyStopped(), true);
  assert.throws(() => b.resume({ business: "acme", owner: undefined as never }));
  assert.equal(b.resume({ business: "acme", owner: { via: "cli" } }), true);
  assert.equal(a.stopped("acme"), undefined);
  a.stop({ reason: "everything", by: "cli" });
  assert.equal(b.stopped("other")?.reason, "everything");
  assert.deepEqual(heard, ["acme", "*"]);
});
