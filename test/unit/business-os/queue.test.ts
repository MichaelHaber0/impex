// The durable job queue (ADR-0091): idempotent enqueue, leases that recover a crashed holder's job, retry limits with
// exponential backoff, and the emergency stop's cancellation.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { backoffMs, Deferred, JobQueue, Permanent } from "../../../src/business-os/queue.ts";
import { memDb, tmp } from "./kit.ts";

const fresh = () => { const db = memDb(); return { db, queue: new JobQueue(db) }; };

test("enqueueing the same key twice keeps one job", () => {
  const { queue } = fresh();
  const a = queue.enqueue("cycle", { day: "A" }, { now: 1_000, key: "cycle:2026-12-02" });
  const b = queue.enqueue("cycle", { day: "B" }, { now: 2_000, key: "cycle:2026-12-02" });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.job.id, a.job.id);
  assert.deepEqual(b.job.payload, { day: "A" }, "the first enqueue stands");
  assert.equal(queue.list().length, 1);
  assert.equal(queue.byKey("cycle:2026-12-02")?.id, a.job.id);
  assert.equal(queue.enqueue("note", {}, { now: 3_000 }).created, true, "jobs without a key are separate jobs");
  assert.equal(queue.enqueue("note", {}, { now: 3_000 }).created, true);
});

test("a job is claimed once, and only when it is due", () => {
  const { queue } = fresh();
  queue.enqueue("later", {}, { now: 0, runAt: 5_000 });
  queue.enqueue("now", {}, { now: 0 });
  assert.equal(queue.claim(1_000)?.kind, "now");
  assert.equal(queue.claim(1_000), undefined, "the running job is not handed out twice");
  assert.deepEqual(queue.upcoming(1_000).map((j) => j.kind), ["later"]);
  assert.equal(queue.claim(5_000)?.kind, "later");
});

test("a crashed holder's job comes back when its lease runs out, and the old holder can no longer finish or fail it", () => {
  const { db, queue } = fresh();
  queue.enqueue("send", {}, { now: 0 });
  const first = queue.claim(0, 60_000)!;
  assert.equal(queue.claim(30_000, 60_000), undefined);
  const second = queue.claim(60_000, 60_000)!;
  assert.equal(second.id, first.id);
  assert.equal(second.attempts, 2);
  assert.equal(queue.owns(first, 61_000), false);
  assert.equal(queue.owns(second, 61_000), true);
  // The first holder wakes up late: nothing it does may touch the job the second holder is running.
  assert.equal(queue.complete(first, 61_000, { sent: 1 }), false);
  assert.equal(queue.fail(first, 61_000, new Error("too late")), undefined);
  assert.equal(queue.get(first.id)?.status, "running");
  assert.equal(queue.owns(second, 62_000), true);
  assert.equal(db.auditSince(0).filter((r) => r.event === "job_done" || r.event === "job_retry").length, 0, "and nothing false is written to the audit");
  assert.equal(db.auditSince(0).filter((r) => r.event === "job_recovered").length, 1);
  assert.equal(queue.complete(second, 62_000, { sent: 1 }), true);
  assert.deepEqual(queue.get(first.id)?.result, { sent: 1 });
  assert.equal(queue.get(first.id)?.status, "done");
});

test("a lease also protects a job across processes (two connections to one file)", () => {
  const file = path.join(tmp(), "acme", "business.db");
  const a = new JobQueue(new BusinessDb(file));
  const b = new JobQueue(new BusinessDb(file));
  a.enqueue("sync", {}, { now: 0, key: "sync:1" });
  assert.equal(b.enqueue("sync", {}, { now: 0, key: "sync:1" }).created, false);
  const held = a.claim(0, 60_000);
  assert.ok(held);
  assert.equal(b.claim(1_000, 60_000), undefined);
});

test("failures retry with exponential backoff, then the job is dead", () => {
  const { queue } = fresh();
  queue.enqueue("sync", {}, { now: 0, maxAttempts: 3 });
  let job = queue.claim(0)!;
  assert.equal(queue.fail(job, 0, new Error("api down")), "queued");
  assert.equal(queue.claim(29_999), undefined, "30 seconds after the first failure");
  job = queue.claim(30_000)!;
  assert.equal(job.attempts, 2);
  assert.equal(queue.fail(job, 30_000, new Error("api down")), "queued");
  assert.equal(queue.claim(30_000 + 59_999), undefined, "60 seconds after the second");
  job = queue.claim(90_000)!;
  assert.equal(queue.fail(job, 90_000, new Error("api still down")), "dead");
  assert.equal(queue.claim(10 ** 12), undefined, "a dead job is not tried again");
  assert.equal(queue.get(job.id)?.lastError, "api still down");
  assert.equal(backoffMs(1), 30_000);
  assert.equal(backoffMs(2), 60_000);
  assert.equal(backoffMs(40), 6 * 3_600_000, "capped at six hours");
});

test("a permanent error fails at once; a deferral is not an attempt", () => {
  const { queue } = fresh();
  queue.enqueue("bad", {}, { now: 0 });
  const bad = queue.claim(0)!;
  assert.equal(queue.fail(bad, 0, new Permanent("refused by policy")), "failed");
  assert.equal(queue.claim(10 ** 12), undefined);

  queue.enqueue("held", {}, { now: 0, maxAttempts: 1 });
  let held = queue.claim(1)!;
  assert.equal(queue.fail(held, 1, new Deferred("outside sending hours", 9_000)), "queued");
  assert.equal(queue.claim(8_999), undefined);
  held = queue.claim(9_000)!;
  assert.equal(held.attempts, 1, "the deferral did not use up the only attempt");
});

test("the emergency stop cancels every job that has not finished, and a cancelled job cannot be completed", () => {
  const { queue } = fresh();
  queue.enqueue("done-already", {}, { now: 0 });
  const done = queue.claim(0)!;
  queue.complete(done, 0);
  queue.enqueue("running", {}, { now: 1 });
  const running = queue.claim(1)!;
  queue.enqueue("queued", {}, { now: 2, runAt: 99_000 });
  assert.equal(queue.cancelPending(3, "emergency stop"), 2);
  assert.deepEqual(queue.list({ status: ["cancelled"] }).map((j) => j.kind).sort(), ["queued", "running"]);
  assert.equal(queue.owns(running, 4), false);
  assert.equal(queue.complete(running, 4), false);
  assert.equal(queue.get(running.id)?.status, "cancelled");
  assert.equal(queue.get(done.id)?.status, "done");
  assert.equal(queue.claim(10 ** 12), undefined);
});
