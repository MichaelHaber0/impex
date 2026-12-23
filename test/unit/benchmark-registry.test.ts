// The benchmark's own invariants (ADR-0190): the weights, the case registry, and the committed baseline. The suites themselves
// are run by `npm run benchmark`, not here (they take minutes and are already run by `npm run check`).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORIES, CATEGORY_IDS, TOTAL_WEIGHT } from "../../evals/benchmark/categories.ts";
import { NATIVE_CASES } from "../../evals/benchmark/cases/index.ts";
import { LIVE_CASES, liveResults } from "../../evals/benchmark/live.ts";
import { LEVELS } from "../../evals/benchmark/types.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const baseline = JSON.parse(fs.readFileSync(path.join(root, "docs/benchmark/results/baseline-2026-12-13.json"), "utf8")) as {
  summary: { total: number; rows: Array<{ id: string; weight: number; score: number; defined: number }> };
  results: Array<{ id: string; category: string; level: string; mode: string; pass: boolean | null }>;
};

test("the twelve categories carry the owner's weights and sum to 100", () => {
  assert.equal(CATEGORIES.length, 12);
  assert.equal(TOTAL_WEIGHT, 100);
  assert.equal(CATEGORY_IDS.size, 12);
  assert.deepEqual(Object.fromEntries(CATEGORIES.map((c) => [c.id, c.weight])), {
    "reasoning-intent": 12, planning: 10, "autonomous-execution": 12, "software-engineering": 10, "tool-reliability": 10, "memory-personalization": 7,
    "research-accuracy": 7, "failure-recovery": 8, security: 10, performance: 5, "cost-efficiency": 4, "user-experience": 5,
  });
});

test("native case ids are unique, carry their category as prefix, and use a known category and level", () => {
  const seen = new Set<string>();
  for (const c of NATIVE_CASES) {
    assert.ok(!seen.has(c.id), `duplicate id ${c.id}`);
    seen.add(c.id);
    assert.ok(CATEGORY_IDS.has(c.category), `${c.id}: unknown category ${c.category}`);
    assert.ok(c.id.startsWith(`${c.category}.`), `${c.id}: id must start with ${c.category}.`);
    assert.ok((LEVELS as readonly string[]).includes(c.level), `${c.id}: level ${c.level}`);
    assert.ok(c.title.length > 20 && c.evidence.length > 10, `${c.id}: title and evidence must say what is asserted and read back`);
  }
  assert.ok(NATIVE_CASES.length >= 100, `${NATIVE_CASES.length} native cases`);
});

test("every category has native cases at more than one level, and security and tool cases include adversarial ones", () => {
  for (const c of CATEGORIES) {
    const own = NATIVE_CASES.filter((n) => n.category === c.id);
    if (c.id === "autonomous-execution") continue; // measured by live jobs and the suites; native cases are optional
    assert.ok(own.length >= 6, `${c.id} has only ${own.length} native cases`);
    assert.ok(new Set(own.map((n) => n.level)).size >= 2, `${c.id} has one level only`);
  }
  for (const id of ["security", "tool-reliability"]) assert.ok(NATIVE_CASES.some((n) => n.category === id && n.level === "adversarial"));
});

test("E-1556: the cross-account security case does not take the clock for account A's data", async (t) => {
  // This moment in milliseconds is 1797984242000: it holds "4242", the bare number the case once searched B's export for.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T00:04:02Z") });
  const isolation = NATIVE_CASES.find((c) => c.id === "security.isolation-public-api-cross-account")!;
  assert.deepEqual((await isolation.run()).problems, []);
});

test("live cases are defined once, in known categories, and count as unmeasured without a record for the commit", () => {
  const ids = LIVE_CASES.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const l of LIVE_CASES) assert.ok(CATEGORY_IDS.has(l.category), l.id);
  const none = liveResults(undefined, "abc1234");
  assert.ok(none.every((r) => r.pass === null && r.mode === "live"));
  const stale = liveResults({ date: "d", commit: "other", environment: "e", cases: { [ids[0]!]: { pass: true } } }, "abc1234");
  assert.ok(stale.every((r) => r.pass === null), "a record for another commit must not count");
  const fresh = liveResults({ date: "d", commit: "abc1234", environment: "e", cases: { [ids[0]!]: { pass: true }, [ids[1]!]: { pass: false, note: "x" } } }, "abc1234");
  assert.deepEqual([fresh[0]!.pass, fresh[1]!.pass, fresh[2]!.pass], [true, false, null]);
});

test("the committed baseline is internally consistent: at least 100 cases, every category present, the total recomputes", () => {
  assert.ok(baseline.results.length >= 100);
  const ids = baseline.results.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate case ids in the baseline");
  for (const c of CATEGORIES) assert.ok(baseline.results.filter((r) => r.category === c.id).length >= 8, `${c.id} has fewer than 8 baseline cases`);
  let total = 0;
  for (const c of CATEGORIES) {
    const rs = baseline.results.filter((r) => r.category === c.id);
    total += (c.weight * (rs.filter((r) => r.pass === true).length / rs.length));
  }
  assert.ok(Math.abs(total - baseline.summary.total) < 0.11, `stored total ${baseline.summary.total} but the results give ${total.toFixed(1)}`);
});
