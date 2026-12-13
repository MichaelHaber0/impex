// The completion controller (ADR-0125): the one place that decides whether a task ends "done" or "incomplete".
// Deterministic, outside the model: it reads the runtime's facts (the plan, the step records' evidence, the gates)
// and never the model's account of itself. Every reason it gives is recorded on the task, so a task that did not end
// "done" says why, and a test can hold each rule on its own.
import { OPEN_STATUSES, satisfied, uncoveredRequirements, type Plan } from "./plan.ts";

export type IncompleteReason =
  | "open_steps" // a plan step is pending or in progress
  | "steps_failed_or_skipped" // a plan step was given up (a reason is recorded, but the work was not done)
  | "replacement_unfinished" // a superseded step's replacements are not all done
  | "requirement_uncovered" // a requirement of the objective has no done step
  | "action_unconfirmed" // an action that must not run twice has an unknown or failed outcome
  | "answer_unverified" // the answer failed a deterministic evidence check
  | "evidence" // the step records contradict "done" (ADR-0094: unsettled actions, unverified code, a false claim)
  | "no_answer" // refused or empty final turn
  | "cut_off" // the reply was cut off at the length limit
  | "app_unchecked" // IMPEX's own app changed and ui_check did not pass
  | "deep_unverified" // deep code's stricter gate did not pass
  | "deliverable_incomplete"; // a requested file or program was not made, or still has placeholder text (ADR-0206)

export interface CompletionFacts {
  plan?: Plan;
  /** An action with noReplay ran and did not confirm its outcome. */
  unconfirmedAction: boolean;
  /** The deterministic answer check (sources, claims) found a problem. */
  answerProblem: boolean;
  /** taskEvidence(...).ok */
  evidenceOk: boolean;
  /** The final turn has an answer (not refused, not empty). */
  answered: boolean;
  cutOff: boolean;
  appChecked: boolean;
  /** Only for deep code tasks: its gate passed. */
  deepOk?: boolean;
  /** Every requested deliverable (ADR-0206) was made and is not a placeholder; absent when none was requested. */
  deliverableOk?: boolean;
}

export interface Completion {
  done: boolean;
  reasons: IncompleteReason[];
}

export function decideCompletion(f: CompletionFacts): Completion {
  const reasons: IncompleteReason[] = [];
  const steps = f.plan?.steps ?? [];
  if (steps.some((s) => OPEN_STATUSES.has(s.status))) reasons.push("open_steps");
  if (steps.some((s) => s.status === "failed" || s.status === "skipped")) reasons.push("steps_failed_or_skipped");
  if (f.plan && steps.some((s) => s.status === "superseded" && !satisfied(f.plan!, s.title))) reasons.push("replacement_unfinished");
  if (uncoveredRequirements(f.plan).length) reasons.push("requirement_uncovered");
  if (f.unconfirmedAction) reasons.push("action_unconfirmed");
  if (f.answerProblem) reasons.push("answer_unverified");
  if (!f.evidenceOk) reasons.push("evidence");
  if (!f.answered) reasons.push("no_answer");
  if (f.cutOff) reasons.push("cut_off");
  if (!f.appChecked) reasons.push("app_unchecked");
  if (f.deepOk === false) reasons.push("deep_unverified");
  if (f.deliverableOk === false) reasons.push("deliverable_incomplete");
  return { done: reasons.length === 0, reasons };
}
