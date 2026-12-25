// E-469: which service the tools are leaving alone after repeated failures was only visible inside a refused call. The
// breaker now says so, and /v1/ops and /ops show it. Mocked tools only, nothing leaves the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { describeOps, opsSnapshot } from "../../src/ops/snapshot.ts";
import { BREAK_AFTER, BREAK_FOR_MS, createBreaker } from "../../src/tools/outcome.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

test("E-469: the breaker lists what it holds, and reading the list neither takes the trial call nor changes anything", () => {
  let t = 1_000_000;
  const breaker = createBreaker(() => t);
  assert.deepEqual(breaker.snapshot(), []);
  breaker.failed("crm", "HTTP 503");
  assert.deepEqual(breaker.snapshot(), [], "one failure holds nothing");
  for (let i = 1; i < BREAK_AFTER; i++) breaker.failed("crm", `HTTP 503 number ${i + 1}`);
  const held = breaker.snapshot();
  assert.deepEqual(held, [{ service: "crm", fails: BREAK_AFTER, until: t + BREAK_FOR_MS, trying: false, last: `HTTP 503 number ${BREAK_AFTER}` }]);
  held[0]!.fails = 0;
  assert.equal(breaker.snapshot()[0]!.fails, BREAK_AFTER, "a copy, not the breaker's own record");

  t += BREAK_FOR_MS + 1;
  assert.deepEqual(breaker.snapshot().map((h) => [h.service, h.trying]), [["crm", false]], "still listed until a call has worked");
  assert.equal(breaker.open("crm"), undefined, "the one trial call is still to be had after the list was read");
  assert.equal(breaker.snapshot()[0]!.trying, true);
  breaker.succeeded("crm");
  assert.deepEqual(breaker.snapshot(), []);
});

test("E-469: the ops view names the service left alone, for how long and why, with a key in the error blacked out", async () => {
  const key = `sk-ant-${"A".repeat(20)}`; // a made-up key in the real shape
  const broken: Tool<any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    name: "acme__orders", description: "orders (test)", risk: "reversible", input: z.object({}).strict(),
    run: async () => { throw new Error(`HTTP 503 Service Unavailable for key ${key}`); },
  };
  const { app } = testApp({ gemini: [] }, {}, { extraTools: [broken] });
  assert.equal(opsSnapshot(app).leftAlone, undefined, "nothing to say, nothing shown");
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch };
  for (let i = 0; i < BREAK_AFTER; i++) assert.equal((await app.tools.execute({ id: `c${i}`, name: "acme__orders", input: {} }, ctx)).isError, true);

  const snap = opsSnapshot(app);
  assert.equal(snap.leftAlone?.length, 1);
  const row = snap.leftAlone![0]!;
  assert.deepEqual([row.service, row.fails], ["acme", BREAK_AFTER]);
  assert.ok(row.againInS > 0 && row.againInS <= BREAK_FOR_MS / 1000, String(row.againInS));
  assert.match(row.last, /HTTP 503/);
  const words = describeOps(snap);
  assert.match(words, /Left alone for now: 1\.\n {2}acme: 3 temporary failures in a row, next try in \d+ s \(HTTP 503/);
  assert.ok(!(JSON.stringify(snap) + words).includes(key));
});
