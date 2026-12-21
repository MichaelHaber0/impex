// E-1045: start-up waits a bounded time for the tool servers, never the 90 s an `npx` server may take.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MCP_BOOT_WAIT_MS, settleWithin } from "../../src/cli/boot-wait.ts";

test("a tool server that answers in time is waited for", async () => {
  assert.equal(await settleWithin(new Promise((r) => setTimeout(() => r("ok"), 5)), 500), "ok");
});

test("a tool server that stalls is not waited for: start-up goes on, the work keeps running", async () => {
  let finished = false;
  const slow = new Promise<string>((r) => setTimeout(() => { finished = true; r("late"); }, 120));
  const t0 = Date.now();
  assert.equal(await settleWithin(slow, 20), undefined);
  assert.ok(Date.now() - t0 < 100, "returned at the budget, not when the work ended");
  assert.equal(finished, false);
  assert.equal(await slow, "late");
});

test("the boot budget stays well under the 90 s the relauncher waits for /health", () => {
  assert.ok(MCP_BOOT_WAIT_MS <= 20_000);
});

test("a tool server that fails after the budget does not crash the process (Promise.race already handles the late rejection)", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const failing = new Promise<string>((_, reject) => setTimeout(() => reject(new Error("late failure")), 40));
    assert.equal(await settleWithin(failing, 5), undefined);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(unhandled, []);
  } finally { process.off("unhandledRejection", onUnhandled); }
});
