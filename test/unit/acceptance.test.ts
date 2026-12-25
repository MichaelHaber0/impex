// The owner's acceptance tests and the capability inventory (ADR-0260, ADR-0261): the manifest and the inventory must say
// what the repository supports, and the checks written for the acceptance tests must pass. A regression test for E-820
// (cancelling a goal did not stop its running session) lives in the t14 case: it failed before the fix with 46 sends after
// the cancel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "../../evals/benchmark/cases/acceptance.ts";
import { loadCapabilities, loadTests, validateCapabilities, validateTests } from "../../evals/acceptance-manifest.ts";

test("docs/acceptance/tests.json holds the 15 tests and every check it names exists", () => {
  assert.deepEqual(validateTests(loadTests()), []);
});

test("docs/capabilities.json: every path, check and issue it names exists, and each class means what it says", () => {
  const { capabilities } = loadCapabilities();
  assert.deepEqual(validateCapabilities(capabilities), []);
  assert.ok(capabilities.length >= 50);
  for (const status of ["fully-tested", "partially-verified", "experimental", "blocked", "planned"]) assert.ok(capabilities.some((c) => c.status === status), `no capability is ${status}`);
});

test("the validator rejects a flattering entry", () => {
  const base = { id: "x-thing", area: "a", name: "n", paths: ["src/app.ts"], checks: { units: ["test/unit/acceptance.test.ts"] } };
  assert.match(validateCapabilities([{ ...base, status: "fully-tested" }]).join("\n"), /liveEvidence/);
  assert.match(validateCapabilities([{ ...base, status: "partially-verified" }]).join("\n"), /gaps/);
  assert.match(validateCapabilities([{ ...base, status: "planned", owner: "x", gaps: "g" }]).join("\n"), /planned means not built/);
  assert.match(validateCapabilities([{ ...base, status: "blocked", gaps: "g" }]).join("\n"), /blockedOn/);
  assert.match(validateCapabilities([{ ...base, status: "experimental", gaps: "g", paths: ["src/nope.ts"] }]).join("\n"), /does not exist/);
  assert.match(validateCapabilities([{ ...base, status: "experimental", gaps: "g", issues: ["E-99999"] }]).join("\n"), /E-99999/);
  const t = loadTests()[0]!;
  assert.match(validateTests([{ ...t, status: "passing-mocked" }]).join("\n"), /numbered 1 to 15|passing-mocked needs/);
  assert.match(validateTests([{ ...loadTests()[7]!, gaps: [] }]).join("\n"), /gaps must say/);
  assert.match(validateTests([{ ...loadTests()[7]!, live: "verified" }]).join("\n"), /live is "verified"/);
});

test("E-1021: one good live run is a sample, not a rate: \"verified\" needs passes on three different days", () => {
  const t = { ...loadTests()[9]!, live: "verified" as const };
  const id = t.liveCases[0]!;
  const said = (days: string[] | undefined) => validateTests([t], Object.fromEntries(t.liveCases.map((c) => [c, { pass: true, ...(c === id ? (days ? { passedOn: days } : {}) : { passedOn: ["2026-12-13", "2026-12-20", "2026-12-23"] }) }]))).filter((p) => p.includes("live is"));
  assert.match(said(undefined).join("\n"), /three different days/);
  assert.match(said(["2026-12-13"]).join("\n"), /three different days/);
  assert.match(said(["2026-12-13", "2026-12-13", "2026-12-13", "2026-12-23"]).join("\n"), /three different days/);
  assert.match(said(["2026-12-13", "yesterday", "2026-12-23"]).join("\n"), /three different days/);
  assert.deepEqual(said(["2026-12-13", "2026-12-20", "2026-12-23"]), []);
});

test("every benchmark case written for the acceptance tests is named by the manifest, and every named case exists", () => {
  const named = new Set(loadTests().flatMap((t) => [...t.cases, ...t.liveCases]));
  const orphans = cases.map((c) => c.id).filter((id) => !named.has(id) && !/idle-app/.test(id));
  assert.deepEqual(orphans, []);
});

for (const c of cases) {
  test(`${c.id}`, { timeout: 60_000 }, async () => {
    const o = await c.run();
    assert.deepEqual(o.problems, [], `${c.title}\n${o.problems.join("\n")}`);
  });
}
