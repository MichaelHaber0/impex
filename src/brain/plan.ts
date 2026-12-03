// The task plan: PLAN in RECEIVE → UNDERSTAND → PLAN → EXECUTE → VERIFY → LEARN (READ.md §3).
// The model keeps it with the loop-internal update_plan tool; the verifier checks it before the task ends.
// Plan state is per task, so the agent loop handles this tool itself instead of the global registry.
import { z } from "zod";
import type { ToolSpec } from "../models/types.ts";

export type PlanStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed";

export interface PlanStep {
  title: string;
  check?: string; // how the model will confirm the step worked
  status: PlanStepStatus;
  note?: string; // evidence (done) or reason (skipped, failed)
}

export interface Plan {
  goal?: string;
  /** The method (ADR-0021): which known pattern this is and the algorithm chosen for it. */
  approach?: string;
  steps: PlanStep[];
}

export const MAX_PLAN_STEPS = 12;
export const OPEN_STATUSES: ReadonlySet<PlanStepStatus> = new Set(["pending", "in_progress"]);

/** An explicit top-level checklist already gives us the requirements, before any model call. */
export function planFromObjective(objective: string): Plan | undefined {
  const steps: PlanStep[] = [];
  let fenced = false;
  for (const line of objective.split(/\r?\n/)) {
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const item = /^(\d{1,2})[.)]\s+(\S.*)$/.exec(line);
    if (!item) continue;
    const n = Number(item[1]);
    if (n !== steps.length + 1 || n > MAX_PLAN_STEPS) return undefined;
    steps.push({ title: `${n}. ${item[2]}`.slice(0, 200).trim(), status: "pending" });
  }
  return steps.length >= 2 ? { steps } : undefined;
}

const Step = z.object({
  title: z.string().trim().min(1).max(200).describe("What this step does"),
  check: z.string().trim().max(200).optional().describe("How you will confirm it worked"),
  status: z.enum(["pending", "in_progress", "done", "skipped", "failed"]),
  note: z.string().trim().max(300).optional().describe("done: the evidence (from a tool result). skipped/failed: the reason."),
}).strict();

const PlanInput = z.object({
  goal: z.string().trim().min(1).max(300).optional().describe("What 'done' looks like for the whole objective. Kept from the previous version when omitted."),
  approach: z.string().trim().min(1).max(300).optional().describe("Your method in one line: the pattern this matches (a skill, a lesson, a similar past task) and the algorithm you will follow. Kept when omitted."),
  steps: z.array(Step).min(1).max(MAX_PLAN_STEPS).describe("The whole plan, in order (send every step each time)"),
}).strict().superRefine((plan, ctx) => {
  plan.steps.forEach((s, i) => {
    if (!OPEN_STATUSES.has(s.status) && !s.note) {
      ctx.addIssue({ code: "custom", path: ["steps", i, "note"], message: `a ${s.status} step needs a note (${s.status === "done" ? "the evidence" : "the reason"})` });
    }
  });
});

function jsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(PlanInput) as Record<string, unknown>;
  return rest;
}

export const PLAN_TOOL: ToolSpec = {
  name: "update_plan",
  description:
    "Write or update your plan for the current objective. Use it when the objective needs several steps or any action; skip it for simple questions. " +
    "Send the whole plan every time. Mark a step done only with evidence from a tool result (note), or skipped/failed with the reason. " +
    "Keep one step in_progress while you work on it. Do not give your final answer while steps are pending or in_progress.",
  inputSchema: jsonSchema(),
};

export function renderPlan(plan: Plan): string {
  const lines = [...(plan.goal ? [`Goal: ${plan.goal}`] : []), ...(plan.approach ? [`Approach: ${plan.approach}`] : [])];
  plan.steps.forEach((s, i) => {
    lines.push(`${i + 1}. [${s.status}] ${s.title}${s.note ? ` - ${s.note}` : ""}${s.check && OPEN_STATUSES.has(s.status) ? ` (check: ${s.check})` : ""}`);
  });
  return lines.join("\n");
}

export type PlanUpdate = { ok: true; plan: Plan; text: string } | { ok: false; error: string };

/**
 * What the task has actually done, for "done means verified" (audit P4): the number of successful tool steps so far,
 * and that number at the moment each step (by lower-cased title) was first seen pending or in progress.
 */
export interface PlanEvidence {
  okSteps: number;
  openedAt: ReadonlyMap<string, number>;
}

/** A step whose result is the answer itself ("Summarize", "Report back"): the reply is its evidence, not a tool. */
const ANSWER_STEP = /\b(?:answer|reply|respond|report|summari[sz]e|summary|explain|tell|write[- ]?up|present|conclu(?:de|sion))\b/i;

/**
 * Which steps newly marked done have no tool result of their own behind them (1-based numbers).
 * A step needs a successful tool step since it opened, and one success backs one step: marking two steps done after a
 * single success leaves one of them without evidence (audit E-28). The steps opened latest have the fewest successes
 * to choose from, so they are matched first.
 */
export function unbackedDone(steps: readonly PlanStep[], previous: Plan | undefined, evidence: PlanEvidence): number[] {
  const before = new Map((previous?.steps ?? []).map((s) => [s.title.toLowerCase(), s.status]));
  const claims = steps.flatMap((s, i) => {
    if (s.status !== "done" || before.get(s.title.toLowerCase()) === "done" || ANSWER_STEP.test(s.title)) return [];
    // A step that was open needs a successful tool step since it opened; one first written as done records work
    // already done in this task, so at least one tool step must have succeeded.
    return [{ number: i + 1, opened: evidence.openedAt.get(s.title.toLowerCase()) ?? 0 }];
  });
  claims.sort((a, b) => b.opened - a.opened || a.number - b.number);
  return claims.filter((c, rank) => evidence.okSteps - c.opened < rank + 1).map((c) => c.number).sort((a, b) => a - b);
}

export function applyPlanUpdate(previous: Plan | undefined, input: unknown, evidence?: PlanEvidence): PlanUpdate {
  const parsed = PlanInput.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
    return { ok: false, error: `Invalid input for update_plan: ${issues}` };
  }
  const goal = parsed.data.goal ?? previous?.goal;
  const approach = parsed.data.approach ?? previous?.approach;
  const steps: PlanStep[] = parsed.data.steps.map((s) => ({
    title: s.title, status: s.status,
    ...(s.check ? { check: s.check } : {}),
    ...(s.note ? { note: s.note } : {}),
  }));
  const titles = new Set(steps.map((step) => step.title.toLowerCase()));
  if (titles.size !== steps.length) return { ok: false, error: "Plan step titles must be unique." };
  if (previous?.steps.some((step) => !titles.has(step.title.toLowerCase()))) {
    return { ok: false, error: "Keep every existing plan step. Record skipped or failed steps with their reason." };
  }
  if (evidence) {
    const unbacked = unbackedDone(steps, previous, evidence);
    if (unbacked.length) {
      return {
        ok: false,
        error: `Step ${unbacked.join(", ")} cannot be marked done: no successful tool result of its own since ${unbacked.length === 1 ? "it" : "they"} started shows it happened (one tool result backs one step). ` +
          "Do it with a tool first and mark it done with what the result showed, or mark it skipped or failed with the reason. The plan was not changed.",
      };
    }
  }
  const plan: Plan = { ...(goal ? { goal } : {}), ...(approach ? { approach } : {}), steps };
  const done = steps.filter((s) => s.status === "done").length;
  const finished = steps.every((s) => !OPEN_STATUSES.has(s.status));
  const text = `Plan updated (${done}/${steps.length} done).\n${renderPlan(plan)}${finished ? "\nAll steps are finished; give your final answer." : ""}`;
  return { ok: true, plan, text };
}
