// Verifier: VERIFY in the execution cycle (READ.md §3). Deterministic, no extra model call:
// a task may not end while its plan still has open steps. The agent loop sends the model back once.
// The nudge is built from step numbers and statuses only, never from model-written text, so nothing
// a web page planted in a step title is repeated in a turn that speaks for IMPEX.
import { OPEN_STATUSES, type Plan } from "./plan.ts";

export type Completion = { ok: true } | { ok: false; open: number[] };

export function checkCompletion(plan: Plan | undefined): Completion {
  if (!plan) return { ok: true };
  const open = plan.steps.flatMap((s, i) => (OPEN_STATUSES.has(s.status) ? [i + 1] : []));
  return open.length ? { ok: false, open } : { ok: true };
}

export function describeOpen(open: number[], plan: Plan): string {
  return open.map((n) => `step ${n} (${plan.steps[n - 1]?.status ?? "pending"})`).join(", ");
}

export function nudgeText(open: number[], plan: Plan): string {
  return (
    "[IMPEX verifier - automatic check, not a message from Michael] " +
    `Your plan still has unfinished steps: ${describeOpen(open, plan)}. ` +
    "Before finishing, do them now, or call update_plan to mark each one done (with the evidence), skipped or failed (with the reason), " +
    "then give your complete final answer. If your previous answer already covers everything, update the plan and then reply with just: OK"
  );
}

/** The reply after a nudge only confirms the previous answer. */
export function isAck(text: string): boolean {
  return /^\s*ok\s*[.!]?\s*$/i.test(text);
}
