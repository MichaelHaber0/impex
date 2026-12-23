// The completion controller (ADR-0125): the one place that decides whether a task ends "done" or "incomplete".
// Deterministic, outside the model: it reads the runtime's facts (the plan, the step records' evidence, the gates)
// and never the model's account of itself. Every reason it gives is recorded on the task, so a task that did not end
// "done" says why, and a test can hold each rule on its own.
import { looksUp, OPEN_STATUSES, satisfied, uncoveredRequirements, type Plan, type PlanStep } from "./plan.ts";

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
  /** The request in its own words, to tell a step it names from one the model added. */
  objective?: string;
  /** The request dictated its message or reminder, and a tool did it (`dictatedActionDone`). */
  dictatedDone?: boolean;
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

/** Planned for a case that may not come up: "Fix the remaining errors, if any", "Update the README (optional)". */
const ONLY_IF = /\b(?:if|where|when) (?:needed|necessary|required|any|applicable)\b|\bas (?:needed|necessary)\b|\(optional\)|^\W*(?:\d+[.)]\s*)?optional(?:ly)?\b|\boptional(?:ly)?\W*$/i;
/**
 * Keeping the work in version control, which coding models plan by habit: every part of the title is about that and about nothing
 * else (E-1774). "Push the changes live", "Create a PR list of local journalists" and "Open a branch account" are work.
 */
const IN_GIT = /^(?:(?:git\s+)?(?:commit|push)(?:\s+(?:the|all|my|these))*(?:\s+(?:changes?|code|work|fix(?:es)?|files?|edits?|commits?|branch))?|(?:open|create|make|raise)(?:\s+(?:a|the|new|draft|feature|git))*\s+(?:pull\s+request|pr|branch)|git\s+(?:init|add|status|tag)\b.*)(?:\s+(?:to|in|on)\s+(?:the\s+)?(?:git\w*|origin|remote|repo(?:sitory)?|branch|main|master|version\s+control))?(?:\s+(?:for|with)\s+(?:the|these|this|my)\s+(?:changes?|fix(?:es)?|work|code|edits?))?$/i;
const keepsInGit = (title: string): boolean => {
  const parts = title.replace(/^\W*(?:\d+[.)]\s*)?/, "").replace(/\W+$/, "").split(/[,;&+]|\b(?:and|then|finally)\b/i).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => IN_GIT.test(p));
};
/** Something others see online: there the push the model gave up may be the step that would have changed it. */
const ONLINE = /\b(?:web\s?(?:sites?|pages?|shop)|sites?|home\s?page|landing page|online|live|blog|deploy\w*|publish\w*|production|server|hosting|hosted|domain)\b/i;
const NAMES_GIT = /\b(?:git\w*|commit\w*|push\w*|branch\w*|pull requests?|prs?|merge\w*|repo(?:s|sitory|sitories)?|version control|release\w*)\b/i;

/**
 * The plan steps given up with work left undone. Not among them (E-1590): a step the model skipped because the case it was
 * planned for did not come up, and a commit or push in a request that names no version control; and a look-up, skipped or
 * failed, before a message or reminder he dictated and a tool then did (E-1607). A requirement of the request and any other
 * step that was tried and failed always count.
 */
export function givenUp(plan: Plan | undefined, objective: string | undefined, dictatedDone = false): PlanStep[] {
  const notNeeded = (s: PlanStep) => dictatedDone && !s.req?.length && looksUp(s.title);
  const unasked = (title: string) => objective !== undefined && !NAMES_GIT.test(objective) && keepsInGit(title) && !(/\b(?:push|pull request|pr)\b/i.test(title) && ONLINE.test(objective));
  const nothingLost = (s: PlanStep) => !s.req?.length && (ONLY_IF.test(s.title) || unasked(s.title));
  return (plan?.steps ?? []).filter((s) => (s.status === "failed" || (s.status === "skipped" && !nothingLost(s))) && !notNeeded(s));
}

export interface Completion {
  done: boolean;
  reasons: IncompleteReason[];
}

export function decideCompletion(f: CompletionFacts): Completion {
  const reasons: IncompleteReason[] = [];
  const steps = f.plan?.steps ?? [];
  if (steps.some((s) => OPEN_STATUSES.has(s.status))) reasons.push("open_steps");
  if (givenUp(f.plan, f.objective, f.dictatedDone).length) reasons.push("steps_failed_or_skipped");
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
