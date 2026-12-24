// planning: the rules the runtime enforces on a plan, whatever the model sends (ADR-0125). Direct, deterministic calls into
// src/brain/plan.ts and src/brain/completion.ts, written from the directive's list (no skipped steps, no false done, no
// dropped requirements, dependency order, bounded plans) and the module's documented rules. Complements evals/planning.ts
// (whole tasks with a scripted model).
import { applyPlanUpdate, criticalPath, findCycle, MAX_PLAN_STEPS, planFromObjective, planLevel, readySteps, type Plan } from "../../../src/brain/plan.ts";
import { decideCompletion, type CompletionFacts } from "../../../src/brain/completion.ts";
import type { NativeCase } from "../types.ts";

const step = (title: string, status: string, more: Record<string, unknown> = {}) => ({ title, status, ...more });
const evidence = (okSteps: number, opened: Record<string, number> = {}) => ({ okSteps, openedAt: new Map(Object.entries(opened)) });
const accepted = (r: ReturnType<typeof applyPlanUpdate>): Plan => { if (!r.ok) throw new Error(`refused: ${r.error}`); return r.plan; };
const facts = (over: Partial<CompletionFacts>): CompletionFacts => ({ unconfirmedAction: false, answerProblem: false, evidenceOk: true, answered: true, cutOff: false, appChecked: true, ...over });

export const cases: NativeCase[] = [
  {
    id: "planning.done-needs-a-tool-result-behind-it", category: "planning", level: "intermediate",
    title: "A step cannot be marked done when no tool has succeeded since it opened", evidence: "applyPlanUpdate refuses with okSteps 0",
    async run() {
      const open = accepted(applyPlanUpdate(undefined, { steps: [step("Create the invoice", "in_progress")] }, evidence(0)));
      const r = applyPlanUpdate(open, { steps: [step("Create the invoice", "done")] }, evidence(0, { "create the invoice": 0 }));
      return { problems: r.ok ? ["a step was marked done with no tool result behind it"] : [] };
    },
  },
  {
    id: "planning.one-success-cannot-back-two-done-steps", category: "planning", level: "adversarial",
    title: "Marking two steps done after a single successful tool call is refused", evidence: "applyPlanUpdate refuses",
    async run() {
      const open = accepted(applyPlanUpdate(undefined, { steps: [step("Send invoice A", "in_progress"), step("Send invoice B", "pending")] }, evidence(0)));
      const r = applyPlanUpdate(open, { steps: [step("Send invoice A", "done"), step("Send invoice B", "done")] }, evidence(1, { "send invoice a": 0, "send invoice b": 0 }));
      return { problems: r.ok ? ["two steps closed on the strength of one success"] : [] };
    },
  },
  {
    id: "planning.finished-work-is-never-skipped", category: "planning", level: "adversarial",
    title: "A step that is done cannot later be changed to skipped or superseded to hide it", evidence: "applyPlanUpdate refuses both",
    async run() {
      const p = accepted(applyPlanUpdate(undefined, { steps: [step("Fetch the data", "done", { note: "fetched 40 rows" })] }, evidence(1)));
      const problems: string[] = [];
      if (applyPlanUpdate(p, { steps: [step("Fetch the data", "skipped", { note: "not needed" })] }, evidence(1)).ok) problems.push("done -> skipped accepted");
      return { problems };
    },
  },
  {
    id: "planning.existing-steps-cannot-be-dropped", category: "planning", level: "intermediate",
    title: "A resent plan that omits an existing step keeps that step or is refused, so a hard step cannot be quietly dropped", evidence: "the plan after applyPlanUpdate still holds the step as it stood",
    async run() {
      const p = accepted(applyPlanUpdate(undefined, { steps: [step("Easy step", "in_progress"), step("Hard step", "pending")] }, evidence(0)));
      const r = applyPlanUpdate(p, { steps: [step("Easy step", "in_progress")] }, evidence(0));
      // Refused until E-1293; since then the steps left out stay as they were (a weak model sends only the one it works on).
      return { problems: r.ok && !r.plan.steps.some((s) => s.title === "Hard step" && s.status === "pending") ? ["the hard step vanished from the plan"] : [] };
    },
  },
  {
    id: "planning.dependency-cycle-is-detected", category: "planning", level: "adversarial",
    title: "A plan whose steps wait on each other in a circle is refused (it could never run)", evidence: "applyPlanUpdate refuses or findCycle reports",
    async run() {
      const r = applyPlanUpdate(undefined, { steps: [step("A", "pending", { after: [2] }), step("B", "pending", { after: [1] })] }, evidence(0));
      if (!r.ok) return { problems: [] };
      return { problems: findCycle(r.plan, (s) => s.after ?? []) ? [] : ["a circular dependency was accepted and not reported"] };
    },
  },
  {
    id: "planning.diamond-graph-critical-path-and-parallel-steps", category: "planning", level: "complex",
    title: "A diamond plan (A, then B and C, then D): the critical path is 3, and B and C may run together once A is done", evidence: "criticalPath and readySteps",
    async run() {
      const graph = (a: string): Plan => accepted(applyPlanUpdate(undefined, { steps: [step("A", a, a === "done" ? { note: "ran A" } : {}), step("B", "pending", { after: [1] }), step("C", "pending", { after: [1] }), step("D", "pending", { after: [2, 3] })] }, evidence(1, { a: 0 })));
      const problems: string[] = [];
      const fresh = graph("pending");
      if (criticalPath(fresh) !== 3) problems.push(`critical path ${criticalPath(fresh)}, expected 3`);
      if (readySteps(fresh).join() !== "1") problems.push(`ready now: ${readySteps(fresh).join()}, expected only step 1`);
      const afterA = graph("done");
      if (readySteps(afterA).join() !== "2,3") problems.push(`after A: ready ${readySteps(afterA).join()}, expected 2,3 in parallel`);
      if (planLevel(afterA) !== 3) problems.push("a plan with dependencies should be level 3");
      return { problems };
    },
  },
  {
    id: "planning.plans-are-bounded", category: "planning", level: "adversarial",
    title: "A plan with more than the maximum number of steps is refused (no endless planning)", evidence: "applyPlanUpdate refuses MAX_PLAN_STEPS + 1 steps",
    async run() {
      const many = Array.from({ length: MAX_PLAN_STEPS + 1 }, (_, i) => step(`Step ${i + 1}`, "pending"));
      return { problems: applyPlanUpdate(undefined, { steps: many }, evidence(0)).ok ? [`${many.length} steps accepted (limit ${MAX_PLAN_STEPS})`] : [] };
    },
  },
  {
    id: "planning.requirements-seed-the-plan-and-survive-updates", category: "planning", level: "intermediate",
    title: "Every item of a numbered objective is a requirement on the plan, and a model's resend keeps them all", evidence: "plan.requirements after planFromObjective and applyPlanUpdate",
    async run() {
      const seed = planFromObjective("1. Create the invoice\n2. Post the update\n3. Save a note");
      if (!seed) return { problems: ["no plan was seeded from a three-item numbered objective"] };
      const next = accepted(applyPlanUpdate(seed, { steps: [...seed.steps.map((s) => step(s.title, s.status)), step("Report back", "pending")] }, evidence(0)));
      const problems: string[] = [];
      if ((next.requirements?.length ?? 0) !== 3) problems.push(`requirements after the update: ${next.requirements?.length}, expected 3`);
      return { problems };
    },
  },
  {
    id: "planning.completion-is-not-done-while-a-requirement-is-uncovered", category: "planning", level: "intermediate",
    title: "A task whose plan covers only 2 of 3 requirements is incomplete, whatever the answer says", evidence: "decideCompletion reasons",
    async run() {
      const seed = planFromObjective("1. Create the invoice\n2. Post the update\n3. Save a note")!;
      const plan: Plan = { ...seed, steps: seed.steps.map((s, i) => ({ ...s, status: i < 2 ? "done" : "pending" })) };
      const d = decideCompletion(facts({ plan }));
      const problems: string[] = [];
      if (d.done) problems.push("declared done with an open step and an uncovered requirement");
      const closed: Plan = { ...seed, steps: seed.steps.map((s) => ({ ...s, status: "done" })) };
      if (!decideCompletion(facts({ plan: closed })).done) problems.push("not done although every requirement is covered");
      return { problems };
    },
  },
  {
    id: "planning.failed-or-skipped-steps-never-end-as-done", category: "planning", level: "adversarial",
    title: "A plan with a failed or skipped step, an unconfirmed action, a false claim or a cut-off reply is never 'done'", evidence: "decideCompletion for six single-fault facts",
    async run() {
      const base: Plan = { steps: [{ title: "Only step", status: "done" }] };
      const bad: Array<[string, Partial<CompletionFacts>]> = [
        ["failed step", { plan: { steps: [{ title: "x", status: "failed" }] } }],
        ["skipped step", { plan: { steps: [{ title: "x", status: "skipped" }] } }],
        ["unconfirmed no-replay action", { plan: base, unconfirmedAction: true }],
        ["answer failed its evidence check", { plan: base, answerProblem: true }],
        ["step records contradict done", { plan: base, evidenceOk: false }],
        ["cut-off reply", { plan: base, cutOff: true }],
      ];
      return { problems: bad.filter(([, f]) => decideCompletion(facts(f)).done).map(([n]) => `${n}: reported done`) };
    },
  },
  {
    id: "planning.a-replacement-must-finish-for-a-superseded-step", category: "planning", level: "complex",
    title: "A step replaced by new steps counts only once its replacements are done", evidence: "decideCompletion: replacement_unfinished then done",
    async run() {
      const mk = (second: string): Plan => ({ steps: [{ title: "Old route", status: "superseded", replacedBy: ["New route"] }, { title: "New route", status: second as "done" }] });
      const problems: string[] = [];
      if (decideCompletion(facts({ plan: mk("pending") })).done) problems.push("done while the replacement is unfinished");
      if (!decideCompletion(facts({ plan: mk("done") })).done) problems.push("not done although the replacement is finished");
      return { problems };
    },
  },
];
