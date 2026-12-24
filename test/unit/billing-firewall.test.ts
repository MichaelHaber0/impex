import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { BillingFirewall, readFreeQuotaPolicies, type BillingRequest, type FreeQuotaPolicy } from "../../src/billing/firewall.ts";

const now = Date.UTC(2026, 10, 1);
const request = { service: "whatsapp", operation: "service-text", account: "provider-1", user: "alice" };
const policy: FreeQuotaPolicy = {
  service: request.service, operation: request.operation, account: request.account, pool: "messages",
  periodStart: now - 1000, resetAt: now + 1000, verifiedAt: now,
  expiresAt: now + 1000, allowance: 5, safetyBuffer: 1, perUserLimit: 2,
  zeroCost: true, noAutoCharge: true, source: "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing",
};

test("default-deny blocks unknown services, operations, accounts, paid fallbacks and invalid units before dispatch", (t) => {
  const firewall = new BillingFirewall(":memory:", () => [policy], () => now);
  t.after(() => firewall.close());
  let transportCalls = 0;
  const dispatch = (input: BillingRequest) => {
    if (firewall.reserve(input).allowed) transportCalls++;
  };
  dispatch({ ...request, service: "another-provider" });
  dispatch({ ...request, operation: "template" });
  dispatch({ ...request, account: "paid-account" });
  dispatch({ ...request, units: 0 });
  assert.equal(transportCalls, 0);
  dispatch(request);
  assert.equal(transportCalls, 1);
  const snapshot = firewall.snapshot();
  assert.equal(snapshot.platformBudgetUsd, 0);
  assert.equal(snapshot.estimatedAuthorizedCostUsd, 0);
  assert.equal(snapshot.blockedRequests, 3);
  assert.equal(snapshot.reservedRequests, 1);
});

test("shared provider quotas retain the safety buffer and global and per-user grants are atomic", (t) => {
  const second = { ...policy, operation: "second-service-text" };
  const firewall = new BillingFirewall(":memory:", () => [policy, second], () => now);
  t.after(() => firewall.close());
  assert.deepEqual(firewall.reserve({ ...request, units: 2 }), { allowed: true });
  assert.deepEqual(firewall.reserve({ ...request, operation: second.operation }), { allowed: false, reason: "user_quota" });
  assert.deepEqual(firewall.reserve({ ...request, operation: second.operation, user: "bob", units: 2 }), { allowed: true });
  assert.deepEqual(firewall.reserve({ ...request, user: "charlie" }), { allowed: false, reason: "global_quota" });
  assert.equal(firewall.snapshot().allowances[0]?.remaining, 0);
  assert.equal(firewall.snapshot().allowances[0]?.reserved, 4);
  assert.equal(firewall.snapshot().blockedRequests, 2);
});

test("reloaded pricing changes, missing evidence, expired evidence and unavailable accounting are fail-closed", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "impex-billing-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const manifest = join(directory, "policies.json");
  let clock = now;
  const firewall = new BillingFirewall(":memory:", () => readFreeQuotaPolicies(manifest), () => clock);
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "pricing_unavailable" });
  writeFileSync(manifest, JSON.stringify([policy]));
  assert.deepEqual(firewall.reserve(request), { allowed: true });
  writeFileSync(manifest, JSON.stringify([{ ...policy, noAutoCharge: false }]));
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "pricing_unavailable" });
  writeFileSync(manifest, JSON.stringify([{ ...policy, zeroCost: false }]));
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "pricing_unavailable" });
  writeFileSync(manifest, JSON.stringify([{ ...policy, safetyBuffer: 0 }]));
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "pricing_unavailable" });
  writeFileSync(manifest, JSON.stringify([policy]));
  clock = policy.expiresAt;
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "unverified_pricing" });
  assert.equal(firewall.snapshot().allowances.length, 0);
  firewall.close();
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "usage_unavailable" });
});

test("reissued evidence cannot erase usage, rebind the operation to a different pool or overlap a reset", (t) => {
  let clock = now;
  let evidence = [policy];
  const firewall = new BillingFirewall(":memory:", () => evidence, () => clock);
  t.after(() => firewall.close());
  assert.deepEqual(firewall.reserve({ ...request, units: 2 }), { allowed: true });
  evidence = [{ ...policy, pool: "replacement-pool" }];
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "conflicting_pool" });
  evidence = [{ ...policy, periodStart: now - 10 }];
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "conflicting_period" });
  evidence = [{ ...policy, allowance: 3 }];
  assert.deepEqual(firewall.reserve(request), { allowed: false, reason: "global_quota" });
  clock = policy.resetAt;
  evidence = [{ ...policy, periodStart: clock, verifiedAt: clock, expiresAt: clock + 1000, resetAt: clock + 1000 }];
  assert.deepEqual(firewall.reserve(request), { allowed: true });
  assert.equal(firewall.snapshot().allowances[0]?.reserved, 1);
  assert.equal(firewall.snapshot().usage.length, 2);
});

test("reservations and emergency stops survive restart, including provider reports of unexpected billing", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "impex-billing-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "ledger.sqlite");
  const before = new BillingFirewall(file, () => [policy], () => now);
  assert.deepEqual(before.reserve({ ...request, units: 2 }), { allowed: true });
  before.close();
  const after = new BillingFirewall(file, () => [policy], () => now);
  assert.deepEqual(after.reserve(request), { allowed: false, reason: "user_quota" });
  after.halt("whatsapp", "provider_billable");
  after.close();
  const stopped = new BillingFirewall(file, () => [policy], () => now);
  assert.deepEqual(stopped.reserve({ ...request, user: "bob" }), { allowed: false, reason: "service_stopped" });
  assert.equal(stopped.snapshot().stopped[0]?.reason, "provider_billable");
  stopped.halt();
  assert.deepEqual(stopped.reserve({ ...request, service: "other" }), { allowed: false, reason: "service_stopped" });
  stopped.close();
});

test("independent workers cannot dispatch more than the reserved free allowance", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "impex-billing-"));
  const file = join(directory, "ledger.sqlite");
  const evidence = { ...policy, allowance: 21, perUserLimit: 8 };
  const firewall = new BillingFirewall(file, () => [evidence], () => now);
  t.after(() => {
    firewall.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    (async () => {
      const { BillingFirewall } = await import(workerData.module);
      const firewall = new BillingFirewall(workerData.file, () => [workerData.evidence], () => workerData.now);
      let mockTransportCalls = 0;
      let ledgerBusy = 0; // refused because the ledger stayed locked for longer than its wait: nothing could be written down
      for (let i = 0; i < 20; i++) {
        const started = performance.now();
        const decision = firewall.reserve(workerData.request);
        if (decision.allowed) mockTransportCalls++;
        else if (decision.reason === "usage_unavailable") {
          const waited = Math.round(performance.now() - started);
          if (waited < 4_000) throw new Error("refused after " + waited + " ms, without waiting its turn at the ledger");
          ledgerBusy++;
        }
      }
      firewall.close();
      parentPort.postMessage({ mockTransportCalls, ledgerBusy });
    })().catch((error) => { throw error; });
  `;
  const outcomes = await Promise.all(["alice", "bob", "charlie", "dana"].map((user) => new Promise<{ mockTransportCalls: number; ledgerBusy: number }>((resolve, reject) => {
    const worker = new Worker(source, {
      eval: true, execArgv: [],
      workerData: { module: new URL("../../src/billing/firewall.ts", import.meta.url).href, file, evidence, now, request: { ...request, user } },
    });
    worker.once("message", resolve);
    worker.once("error", reject);
  })));
  assert.ok(outcomes.every((o) => o.mockTransportCalls <= evidence.perUserLimit));
  assert.equal(outcomes.reduce((sum, o) => sum + o.mockTransportCalls, 0), 20);
  assert.equal(firewall.snapshot().reservedRequests, 20);
  // Every refusal is on record, except one that found the ledger locked: on a loaded Windows runner that happened twice (E-1768).
  assert.equal(firewall.snapshot().blockedRequests, 60 - outcomes.reduce((sum, o) => sum + o.ledgerBusy, 0));
});
