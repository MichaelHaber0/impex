import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createEngineeringStore } from "../../src/engineering/store.ts";
import type { NewEngineeringJob } from "../../src/engineering/types.ts";

const brief: NewEngineeringJob = {
  objective: "Create and test a small application.",
  files: {},
  checks: [],
  references: [],
  complex: true,
  deadlineAt: 1_000,
  maxAttempts: 30,
  maxCalls: 2,
  maxTokens: 100,
  maxCostUsd: 0.1,
};

function database(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-engineering-"));
  const file = path.join(dir, "queue.sqlite");
  const stores: ReturnType<typeof createEngineeringStore>[] = [];
  t.after(() => {
    for (const store of stores) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    file,
    open(now: () => number) {
      const store = createEngineeringStore(file, now);
      stores.push(store);
      return store;
    },
  };
}

test("only one worker owns a due job and another sees its fenced checkpoint", (t) => {
  let now = 100;
  const queue = database(t);
  const first = queue.open(() => now);
  const second = queue.open(() => now);
  const job = first.add(brief);
  assert.equal(second.get(job.id)?.stage, "understand");
  const claim = first.claim(50, job.id)!;
  assert.equal(claim.job.attempts, 1);
  assert.equal(second.claim(50), undefined);

  now = 140;
  assert.equal(first.renew(job.id, claim.token, 50), true);
  now = 151;
  assert.equal(second.claim(50), undefined);
  assert.equal(first.checkpoint(job.id, claim.token, { ...claim.job, stage: "plan", nextRunAt: 200 }), true);
  assert.equal(second.get(job.id)?.stage, "plan");
  assert.equal(second.claim(50), undefined);

  now = 200;
  const next = second.claim(50)!;
  assert.equal(next.job.stage, "plan");
  assert.equal(next.job.attempts, 2);
  assert.equal(first.checkpoint(job.id, claim.token, claim.job), false);
  assert.equal(first.release(job.id, claim.token), false);
  assert.equal(second.checkpoint(job.id, next.token, { ...next.job, status: "done" }), true);
  assert.equal(first.claim(50), undefined);
});

test("restart recovers an expired process claim with attempts and provider reservations intact", (t) => {
  let now = 100;
  const queue = database(t);
  const original = queue.open(() => now);
  const job = original.add(brief);
  original.close();

  // The child exits while owning the job. No cooperative release or checkpoint runs.
  const source = new URL("../../src/engineering/store.ts", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { createEngineeringStore } from ${JSON.stringify(source)};
    const [file, id] = process.argv.slice(1);
    const store = createEngineeringStore(file, () => 100);
    const claim = store.claim(20, id);
    if (!claim || !store.charge(id, claim.token)) process.exit(1);
    process.stdout.write(claim.token);
  `, queue.file, job.id], { encoding: "utf8", timeout: 10_000 });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);

  const recovered = queue.open(() => now);
  assert.equal(recovered.claim(20, job.id), undefined);
  now = 120;
  assert.equal(recovered.renew(job.id, child.stdout, 20), false);
  assert.equal(recovered.checkpoint(job.id, child.stdout, job), false);
  const next = recovered.claim(20, job.id)!;
  assert.equal(next.job.attempts, 2);
  assert.equal(next.job.calls, 1);
  assert.notEqual(next.token, child.stdout);
});

test("pause, resume, and cancellation revoke active workers without overlapping a resumed stage", (t) => {
  const queue = database(t);
  const first = queue.open(() => 150);
  const second = queue.open(() => 150);
  const job = first.add(brief);
  const claim = first.claim(50)!;
  assert.equal(second.control(job.id, "pause")?.status, "paused");
  assert.equal(second.claim(50), undefined);
  assert.equal(first.renew(job.id, claim.token, 50), false);
  assert.equal(second.control(job.id, "resume")?.status, "queued");
  assert.equal(second.claim(50), undefined);
  assert.equal(first.checkpoint(job.id, claim.token, { ...claim.job, status: "done" }), false);
  assert.equal(first.release(job.id, claim.token), true);
  const next = second.claim(50)!;
  assert.equal(first.control(job.id, "cancel")?.status, "cancelled");
  assert.equal(second.checkpoint(job.id, next.token, { ...next.job, status: "done" }), false);
  assert.equal(first.control(job.id, "resume"), undefined);
  assert.equal(second.claim(50), undefined);
});

test("usage accounting survives stale stage snapshots and prevents further budget reservations", (t) => {
  let now = 100;
  const queue = database(t);
  const store = queue.open(() => now);
  const job = store.add(brief);
  const claim = store.claim(50)!;
  assert.equal(store.charge(job.id, claim.token)?.calls, 1);
  assert.equal(store.charge(job.id, claim.token, { inputTokens: 95, outputTokens: 10, costUsd: 0.11 })?.costUsd, 0.11);
  assert.equal(store.charge(job.id, claim.token), undefined);
  assert.equal(store.checkpoint(job.id, claim.token, { ...job, stage: "plan" }), true);
  const saved = store.get(job.id)!;
  assert.deepEqual([saved.attempts, saved.calls, saved.inputTokens, saved.outputTokens, saved.costUsd], [1, 1, 95, 10, 0.11]);

  const expired = store.add({ ...brief, deadlineAt: 120 });
  now = 120;
  const stale = store.claim(50, expired.id)!;
  assert.equal(store.charge(expired.id, stale.token), undefined);
  assert.equal(store.checkpoint(expired.id, stale.token, { ...stale.job, status: "failed" }), true);

  const callLimited = store.add({ ...brief, maxCalls: 1 });
  const call = store.claim(50, callLimited.id)!;
  assert.equal(store.charge(callLimited.id, call.token)?.calls, 1);
  assert.equal(store.charge(callLimited.id, call.token), undefined);

  const free = store.add({ ...brief, maxCostUsd: 0 });
  const freeClaim = store.claim(50, free.id)!;
  assert.equal(store.charge(free.id, freeClaim.token)?.calls, 1);
  assert.equal(store.charge(free.id, freeClaim.token, { inputTokens: 10, outputTokens: 5, costUsd: 0 })?.costUsd, 0);
  assert.equal(store.charge(free.id, freeClaim.token)?.calls, 2);
});

test("mutating a returned job cannot change the draft or a durable copy", (t) => {
  const queue = database(t);
  const store = queue.open(() => 100);
  const files = { "src/index.js": "original" };
  const job = store.add({ ...brief, files });
  job.files["src/index.js"] = "mutated";
  assert.equal(files["src/index.js"], "original");
  const copy = store.get(job.id)!;
  assert.equal(copy.files["src/index.js"], "original");
  copy.files["src/index.js"] = "mutated";
  assert.equal(store.get(job.id)?.files["src/index.js"], "original");
  assert.deepEqual(store.list(), [{ id: job.id, status: "queued", stage: "understand", attempts: 0, calls: 0 }]);
});

test("engineering lessons are limited to recent verified jobs for the same project", (t) => {
  let now = 100;
  const queue = database(t);
  const store = queue.open(() => now);
  const finish = (projectKey: string, decision: string, verifiedSnapshot?: string) => {
    now += 1;
    const job = store.add({ ...brief, projectKey });
    const { token } = store.claim(50, job.id)!;
    assert.equal(store.checkpoint(job.id, token, {
      ...job,
      status: "done",
      lesson: { decisions: [decision], verifiedChecks: ["node"] },
      ...(verifiedSnapshot ? { verifiedSnapshot } : {}),
    }), true);
    return job.id;
  };
  finish("a", "older", "snapshot");
  finish("a", "third", "snapshot");
  finish("a", "second", "snapshot");
  finish("a", "first", "snapshot");
  const excluded = finish("a", "current", "snapshot");
  finish("a", "unverified");
  finish("b", "other", "snapshot");
  assert.deepEqual(store.lessons("a", excluded).flatMap((lesson) => lesson.decisions), ["first", "second", "third"]);
});
