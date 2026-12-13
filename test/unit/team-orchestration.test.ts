// ADR-0252: a team of specialists is planned in code (waves, no shared question, a share of the budget), shares structured
// findings instead of transcripts, and is never presented as better than one agent without a measurement behind it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Board, FINDINGS_FORMAT, ROLE_NAMES, TeamPlanError, allocate, parseFindings, planTeam } from "../../src/orchestration/team.ts";
import { testApp } from "./helpers.ts";

const part = (role: (typeof ROLE_NAMES)[number], extra: Record<string, unknown> = {}) => ({ role, task: "Do your part of the job.", ...extra }) as never;

test("independent parts run in one wave; a part that waits for another runs after it", () => {
  assert.deepEqual(planTeam([part("researcher"), part("analyst"), part("critic")]).waves, [[0, 1, 2]]);
  const plan = planTeam([part("researcher", { id: "facts" }), part("analyst", { id: "numbers", after: ["facts"] }), part("writer", { after: ["facts", "numbers"] }), part("critic", { id: "risks" })]);
  assert.deepEqual(plan.waves, [[0, 3], [1], [2]]);
  assert.deepEqual(plan.ids, ["facts", "numbers", "p3", "risks"]);
});

test("a plan with a circle, a missing part, a duplicate id or a shared question is refused before any model is asked", () => {
  assert.throws(() => planTeam([part("researcher", { id: "a", after: ["b"] }), part("analyst", { id: "b", after: ["a"] })]), /in a circle/);
  assert.throws(() => planTeam([part("researcher", { id: "a", after: ["ghost"] }), part("analyst")]), /"ghost", which is not a part/);
  assert.throws(() => planTeam([part("researcher", { id: "a", after: ["a"] }), part("analyst")]), /waits for itself/);
  assert.throws(() => planTeam([part("researcher", { id: "a" }), part("analyst", { id: "a" })]), /same id/);
  assert.throws(() => planTeam([part("researcher", { owns: "The price table" }), part("analyst", { owns: "the  price TABLE" })]), (e: Error) => e instanceof TeamPlanError && /both own "the  price TABLE"/.test(e.message));
});

test("findings are read from one-line form; loose prose is kept as one low finding, never dropped", () => {
  const text = "- [high] Olive oil costs 9 EUR a litre :: https://shop.example/oil (2026-12-01)\n- [low] It may be cheaper in bulk :: a forum post\nGAPS: no price for 5 litre cans\nSome prose line.";
  const r = parseFindings(text, "p1", "researcher");
  assert.equal(r.findings.length, 2);
  assert.deepEqual(r.findings.map((f) => f.confidence), ["high", "low"]);
  assert.equal(r.gaps, "no price for 5 litre cans");
  const loose = parseFindings("The price is about nine euros.\nNo format at all.", "p2", "analyst");
  assert.equal(loose.findings.length, 1);
  assert.equal(loose.findings[0]!.confidence, "low");
  assert.match(loose.findings[0]!.claim, /nine euros.*No format/);
});

test("the board hands a later part only what the parts it waits for found", () => {
  const b = new Board();
  b.post("facts", "researcher", "- [high] A :: src1\nGAPS: B");
  b.post("risks", "critic", "- [medium] C :: src2");
  b.fail("broken");
  const d = b.digest(["facts", "broken"]);
  assert.match(d, /\(facts, high\) A :: src1/);
  assert.match(d, /\(facts\) not found: B/);
  assert.match(d, /\(broken\) not found: this part failed/);
  assert.ok(!d.includes("src2"), "the other part's finding is not shared");
  assert.deepEqual(b.summary(), { parts: 3, findings: 2, high: 1, low: 0 });
});

test("the allowance is shared by weight, with a share for the checker and a floor of three steps", () => {
  const a = allocate([{ weight: 3 }, { weight: 1 }, {}], { maxCostUsd: 1, maxSteps: 18 });
  assert.equal(a.parts[0]!.maxCostUsd, 0.5);
  assert.equal(a.parts[1]!.maxCostUsd, a.parts[2]!.maxCostUsd);
  assert.equal(a.checker.maxCostUsd, a.parts[1]!.maxCostUsd);
  const spent = a.parts.reduce((s, p) => s + p.maxCostUsd, 0) + a.checker.maxCostUsd;
  assert.ok(Math.abs(spent - 1) < 1e-9, "the shares add up to the allowance, never more");
  assert.ok(allocate([{}, {}], { maxCostUsd: 1, maxSteps: 2 }).parts.every((p) => p.maxSteps >= 3));
  assert.equal(allocate([{ weight: 99 }], { maxCostUsd: 1, maxSteps: 12 }).parts[0]!.maxCostUsd, 0.75, "a weight is capped at 3");
});

test("there is a role for every specialist the brief names, each read-only by construction", () => {
  for (const r of ["researcher", "architect", "engineer", "security_reviewer", "qa_engineer", "performance_engineer", "business_analyst", "data_analyst", "designer"]) assert.ok(ROLE_NAMES.includes(r as never), r);
  assert.match(FINDINGS_FORMAT, /\[high\|medium\|low\]/);
});

test("the team tool end to end: a later part is given earlier findings and no conversation; the result reports each part and what was measured", async () => {
  const { app, gemini } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "team", input: { goal: "Decide whether to stock a new olive oil for the shop", parts: [
        { id: "facts", role: "researcher", task: "Find the wholesale price of the oil and its source.", owns: "price" },
        { id: "view", role: "business_analyst", task: "Say what the price means for the shop's margin.", after: ["facts"], owns: "margin", weight: 2 },
      ] } }] },
      { reply: "- [high] Wholesale price is 6 EUR a litre :: https://wholesale.example/oil\nGAPS: no bulk discount found" }, // facts
      { reply: "- [medium] Margin is about 33 percent at a 9 EUR shelf price :: price above and shelf price in the brief" }, // view
      { reply: "Stock it: 6 EUR cost, about 33 percent margin. Gap: no bulk price." }, // checker
      { reply: "Stock it." },
    ],
  });
  const session = app.orchestrator.createSession();
  session.messages.push({ role: "user", text: "private earlier chat about my health", at: "2026-12-13T10:00:00Z" } as never, { role: "assistant", text: "noted", at: "2026-12-13T10:00:01Z" } as never);
  const r = await app.orchestrator.handle(session, "Use a team of specialists to decide whether to stock a new olive oil for the shop.");
  assert.equal(r.text, "Stock it.");
  const out = r.steps[0]!.output;
  assert.match(out, /Team result \(2 specialists in 2 waves \+ checker, 2 findings of which 1 high confidence/);
  const seen = JSON.stringify(gemini.calls.at(-1)!.messages); // the model gets the whole result; a step record keeps 500 characters
  assert.match(seen, /facts \(researcher\): done/);
  assert.match(seen, /view \(business_analyst\): done/);
  assert.match(seen, /Measured: a team has not been shown/);
  const [, facts, view, checker] = gemini.calls;
  assert.match(facts!.system, /RESEARCHER/);
  assert.match(facts!.system, /\[high\|medium\|low\]/);
  assert.ok(!facts!.system.includes("Findings of the parts you waited for"));
  assert.match(view!.system, /BUSINESS ANALYST/);
  assert.ok(!/Wholesale price is 6 EUR/.test(view!.system), "findings derived from web text never go into a system prompt");
  assert.equal(view!.messages.length, 1, "no conversation reaches a specialist");
  assert.match(view!.messages[0]!.text, /^Say what the price means for the shop's margin\.[\s\S]*\(facts, high\) Wholesale price is 6 EUR a litre :: https:\/\/wholesale.example\/oil/);
  assert.match(checker!.system, /CHECKER/);
  assert.match(checker!.messages[0]!.text, /Margin is about 33 percent/);
  assert.ok(!JSON.stringify(gemini.calls.slice(1, 4)).includes("private earlier chat"));
});

test("a plan the team cannot run is refused as not attempted, and no specialist is asked", async () => {
  const { app, gemini } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "team", input: { goal: "Decide on the new supplier for the shop", parts: [
        { role: "researcher", task: "Find supplier prices and their sources.", owns: "price" },
        { role: "analyst", task: "Compare supplier prices and rank them.", owns: "Price" },
      ] } }] },
      { reply: "I will do it myself." },
    ],
  });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Use a team of specialists to compare supplier prices for the shop please.");
  assert.match(r.steps[0]!.output, /both own "Price"/);
  assert.equal(gemini.calls.length, 2, "the main agent called the team and answered; no specialist ran");
});
