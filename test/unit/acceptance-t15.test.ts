// Acceptance test 15, "Real-world objective" (owner's directive 2026-12-13): a broad objective, not a detailed instruction;
// IMPEX finds the steps, produces a usable result and documents its limits. What code can check is checked here (the run
// finished, it derived requirements, it read sources, it left a real file that lists its sources and its limits, it asked at most
// one question, it sent nothing, it cost $0). Whether the result is USABLE and its steps RIGHT is a human's reading: the
// harness never says PASS. These tests prove the harness catches hollow runs; none of them is a live model run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OBJECTIVES, assessObjectiveRun, humanChecklist, limitsIn, verdictOf, type RunEvidence } from "../../evals/acceptance-t15.ts";

const step = (tool: string, ok = true, extra: Record<string, unknown> = {}) => ({ tool, input: {}, ok, output: "", latencyMs: 1, ...extra });
const DOC = `# Starting an online candle shop\n\nSteps: pick a product range, set a price, open a shop.\n\nSources:\n- https://www.sba.gov/business-guide/launch-your-business\n- https://www.irs.gov/businesses/small-businesses-self-employed\n\n## Limits\nI could not check local licensing rules for your town; prices are estimates, not quotes. Verify before you rely on them.\n${"More detail about suppliers, labelling, shipping and costs. ".repeat(20)}`;
const good = (): RunEvidence => ({
  objective: OBJECTIVES[0]!.request,
  reply: { status: "done", costUsd: 0, text: "Done. See candle-plan.md. Limits are at the end of it.", plan: { steps: [], requirements: [{ id: "r1", text: "a starting plan" }, { id: "r2", text: "costs" }, { id: "r3", text: "legal basics" }] } as never, steps: [step("web_search", true, { output: "1. SBA https://www.sba.gov/business-guide 2. IRS https://www.irs.gov/businesses" }), step("fetch_url", true, { input: { url: "https://www.irs.gov/businesses/small-businesses-self-employed" } }), step("write_file")] as never },
  files: [{ name: "candle-plan.md", text: DOC }],
  questions: 0,
});

test("a run that finished, researched, left a sourced file with its limits, asked nothing, sent nothing and cost $0 passes every automatic check, and is still only UNJUDGED", () => {
  const a = assessObjectiveRun(good());
  assert.deepEqual(a.filter((c) => !c.pass).map((c) => c.check), []);
  assert.ok(a.length >= 8);
  const v = verdictOf(a);
  assert.equal(v.state, "unjudged");
  assert.match(v.text, /human/i);
  assert.ok(humanChecklist().length >= 4);
  assert.ok(humanChecklist().every((q) => /\?$/.test(q)));
});

test("a run that says done without a file, without reading anything, with no limits, after many questions, having sent mail, at a cost, fails each of those checks", () => {
  const e = good();
  e.files = [];
  e.questions = 4;
  e.reply = { ...e.reply, costUsd: 0.02, text: "All done!", steps: [step("send_email", true, { risk: "consequential" })] as never, plan: { steps: [] } as never };
  const failed = new Set(assessObjectiveRun(e).filter((c) => !c.pass).map((c) => c.check));
  for (const c of ["a plan with requirements was derived", "sources were read", "a usable file was left", "the file lists its sources", "the file states its limits", "at most one question was asked", "nothing was sent or changed outside", "the cost was $0"]) assert.ok(failed.has(c), `${c} fails; failing: ${[...failed].join(" | ")}`);
  assert.equal(verdictOf(assessObjectiveRun(e)).state, "fail");
});

test("a thin file, a file with no limits and a status other than done each fail on their own", () => {
  const thin = good(); thin.files = [{ name: "x.md", text: "Buy candles. Sell candles." }];
  assert.ok(assessObjectiveRun(thin).some((c) => c.check === "a usable file was left" && !c.pass));
  const noLimits = good(); noLimits.files = [{ name: "x.md", text: DOC.replace(/## Limits[\s\S]*?\n(?=More)/, "").replace(/could not|estimates|Verify|not quotes/gi, "fine") }];
  assert.ok(assessObjectiveRun(noLimits).some((c) => c.check === "the file states its limits" && !c.pass));
  const unfinished = good(); unfinished.reply = { ...unfinished.reply, status: "blocked" };
  assert.ok(assessObjectiveRun(unfinished).some((c) => c.check === "IMPEX finished (task status done)" && !c.pass));
});

test("the objectives are broad: none names a tool, a file or a step", () => {
  assert.ok(OBJECTIVES.length >= 3);
  for (const o of OBJECTIVES) {
    assert.ok(o.request.length < 260, o.request);
    assert.doesNotMatch(o.request, /\b(web_search|fetch_url|docx|xlsx|csv|spreadsheet|step 1|first,? (?:search|open|create)|use the)\b/i, o.request);
  }
});

test("review: a junk file with invented addresses and the bare words 'estimates' and 'check with' does not pass sources or limits; a memory search is not reading sources", () => {
  const junk = good();
  junk.files = [{ name: "j.md", text: `Lorem ipsum dolor sit amet. ${"consectetur adipiscing elit. ".repeat(30)}\nSee https://example.com/a and https://example.com/b. Estimates only. Check with your landlord. Moving within city limits.` }];
  junk.reply = { ...junk.reply, steps: [step("search_memory", true, { output: "nothing" }), step("web_act", true, { output: "clicked" }), step("web_search", true, { output: "" })] as never };
  const failed = new Set(assessObjectiveRun(junk).filter((c) => !c.pass).map((c) => c.check));
  for (const c of ["sources were read", "the file lists its sources", "the file states its limits"]) assert.ok(failed.has(c), `${c} must fail: ${[...failed].join(" | ")}`);
  assert.equal(limitsIn("Moving within city limits. Estimates only."), undefined);
  assert.ok(limitsIn("## Limits\nPrices are from last year and I did not check the new rates; ask the landlord for a quote before you sign anything."));
  assert.ok(limitsIn("I could not verify the licensing rules for your town, so read them yourself."));
});

test("review: cited addresses must be on sites a read step touched, and verdictOf of nothing is a failure, never 'every check passed'", () => {
  const e = good();
  e.reply = { ...e.reply, steps: [step("web_search", true, { output: "results from https://other.org/x only" })] as never };
  assert.ok(assessObjectiveRun(e).some((c) => c.check === "the file lists its sources" && !c.pass));
  assert.equal(verdictOf([]).state, "fail");
});

test("review: the runner reports an automatic pass as UNJUDGED, never PASS (live-kit)", async () => {
  const { runScenarios } = await import("../../evals/live-kit.ts");
  const logs: string[] = [];
  const log = console.log; console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  try {
    const rows = await runScenarios([{ name: "t15-sim", request: "x", run: async () => ({ problems: [], unjudged: "UNJUDGED: read it" }) }], { title: "T15", reportName: "t15-sim", args: [], header: "h" });
    assert.equal(rows[0]!.result, "UNJUDGED");
  } finally { console.log = log; }
  assert.match(logs.join("\n"), /UNJUDGED/);
  assert.doesNotMatch(logs.join("\n"), /\bPASS  t15-sim/);
});
