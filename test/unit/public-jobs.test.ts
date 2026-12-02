import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { JobQueue } from "../../src/public/jobs.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";

const HASH = hashPasswordSync("a long test password");
let clock = 1_000_000;
function setup(o: ConstructorParameters<typeof JobQueue>[2] = {}, file = ":memory:", key = randomBytes(32)) {
  const accounts = new Accounts(file, key);
  const q = accounts.attach((db, k) => new JobQueue(db, k, { now: () => clock, ...o }));
  const ids = ["a", "b", "c"].map((n) => accounts.accountForEmail(`${n}@x.test`) ?? accounts.createPasswordAccount(`${n}@x.test`, HASH, clock)!);
  return { accounts, q, ids };
}

test("fair scheduling: a user with many jobs does not starve others", () => {
  const { q, ids: [a, b, c] } = setup({ global: 1, perAccount: 1 });
  for (let i = 0; i < 5; i++) q.enqueue(a!, "task", { i });
  q.enqueue(b!, "task", {});
  q.enqueue(c!, "task", {});
  const order: string[] = [];
  for (let i = 0; i < 7; i++) { clock += 10; const j = q.claim()!; order.push(j.account); q.complete(j); }
  assert.deepEqual(order.slice(0, 3).sort(), [a, b, c].sort());
});

test("global and per-account running limits hold", () => {
  const { q, ids: [a, b] } = setup({ global: 2, perAccount: 1 });
  for (let i = 0; i < 3; i++) { q.enqueue(a!, "t", {}); q.enqueue(b!, "t", {}); }
  const j1 = q.claim()!, j2 = q.claim()!;
  assert.notEqual(j1.account, j2.account);
  assert.equal(q.claim(), undefined);
  q.complete(j1);
  assert.equal(q.claim()!.account, j1.account);
});

test("an expired lease returns the job; the old holder can no longer finish it; dead letters after max attempts", () => {
  const { q, ids: [a] } = setup({ leaseMs: 1000 });
  const id = q.enqueue(a!, "t", { x: 1 }, { maxAttempts: 2 });
  const first = q.claim()!;
  assert.ok(q.heartbeat(first));
  clock += 1500;
  const second = q.claim()!;
  assert.equal(second.id, id);
  assert.equal(q.complete(first), false); // stale lease
  clock += 1500;
  assert.equal(q.claim(), undefined);
  assert.equal(q.list(a!)[0]!.status, "dead");
  assert.ok(q.retryDead(a!, id));
  assert.equal(q.claim()!.id, id);
});

test("idempotency key returns the same job; cancel is per account", () => {
  const { q, ids: [a, b] } = setup();
  const one = q.enqueue(a!, "t", {}, { key: "k1" });
  assert.equal(q.enqueue(a!, "t", {}, { key: "k1" }), one);
  assert.notEqual(q.enqueue(b!, "t", {}, { key: "k1" }), one);
  assert.equal(q.cancel(b!, one), false);
  assert.ok(q.cancel(a!, one));
  assert.deepEqual(q.list(b!).map((j) => j.id).includes(one), false);
});

test("jobs survive a restart and are recovered", () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-jobs-"));
  try {
    const file = join(dir, "a.sqlite");
    const key = randomBytes(32);
    const s1 = setup({ leaseMs: 500 }, file, key);
    const id = s1.q.enqueue(s1.ids[0]!, "t", { secret: "payload" });
    s1.q.claim();
    s1.accounts.close(); // the server dies mid-job
    clock += 1000;
    const s2 = setup({ leaseMs: 500 }, file, key);
    const j = s2.q.claim<{ secret: string }>()!;
    assert.equal(j.id, id);
    assert.equal(j.payload.secret, "payload");
    assert.ok(s2.q.complete(j, { ok: 1 }));
    assert.deepEqual(s2.q.result(s2.ids[0]!, id), { ok: 1 });
    assert.equal(s2.q.result(s2.ids[1]!, id), undefined);
    s2.accounts.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a full queue is refused per account", () => {
  const { q, ids: [a] } = setup({ queuedPerAccount: 2 });
  q.enqueue(a!, "t", {}); q.enqueue(a!, "t", {});
  assert.throws(() => q.enqueue(a!, "t", {}), /limit/);
});
