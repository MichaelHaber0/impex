// Verifier: VERIFY in the execution cycle (READ.md §3). Deterministic, no extra model call:
// a task may not end while its plan still has open steps. The agent loop sends the model back once.
// The nudge is built from step numbers and statuses only, never from model-written text, so nothing
// a web page planted in a step title is repeated in a turn that speaks for IMPEX.
import { OPEN_STATUSES, type Plan } from "./plan.ts";
import type { StepRecord } from "./agent.ts";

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

const actionPatterns: Array<{ claim: RegExp; tool: RegExp }> = [
  { claim: /\b(?:sent|emailed)\b/i, tool: /^(?:email_send|send_email|(?:.+__)?send_(?:mail|message))$/ },
  { claim: /\b(?:scheduled|set (?:a |the )?reminder)\b/i, tool: /^schedule_task$/ },
  { claim: /\bremembered\b|\bsaved\b.*\bin memory\b/i, tool: /^remember$/ },
  { claim: /\b(?:booked|reserved)\b/i, tool: /(?:^|__)(?:book|reserve)(?:_|$)/ },
  { claim: /\bdeployed\b/i, tool: /(?:^|__)(?:deploy|publish_site)(?:_|$)/ },
];

export function missingActionEvidence(answer: string, successfulSteps: readonly { tool: string; input: unknown }[]): boolean {
  const firstPerson = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|successfully|permanently)\s+)*([^.!?\n]+)/gi;
  const has = (tool: RegExp) => successfulSteps.some((step) => tool.test(step.tool));
  for (const match of answer.matchAll(firstPerson)) {
    // Only classify affirmative action clauses. General prose is not an execution receipt.
    if (!/^(?:sent|emailed|scheduled|set|remembered|saved|booked|reserved|deployed)\b/i.test(match[1]!)) continue;
    for (const { claim, tool } of actionPatterns) {
      if (claim.test(match[1]!) && !has(tool)) return true;
    }
  }
  if (/\b(?:email|message) (?:was |has been )?sent\b/i.test(answer) && !has(actionPatterns[0]!.tool)) return true;
  if (/\b(?:I|we) (?:have )?(?:sent|emailed)\b|\bemail (?:was |has been )?sent\b/i.test(answer)) {
    const recipients = [...answer.matchAll(/\bto\s+<?([\w.+-]+@[\w.-]+\.[a-z]{2,})\b/gi)].map((match) => match[1]!.toLowerCase());
    const sent = successfulSteps.filter((step) => actionPatterns[0]!.tool.test(step.tool));
    for (const address of recipients) {
      if (!sent.some((step) => {
        const to = (step.input as { to?: unknown } | undefined)?.to;
        return JSON.stringify(to)?.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/g)?.includes(address);
      })) return true;
    }
  }
  return false;
}

const scalarNumber = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/** Check a bare numerical answer against its single deterministic calculator receipt. */
export function contradictsCalculator(answer: string, steps: readonly StepRecord[]): boolean {
  const actual = answer.trim().replace(/^[`*]+|[`*]+$/g, "");
  if (!scalarNumber.test(actual)) return false;
  const receipts = steps.filter((s) => s.ok && s.tool === "calculate");
  if (receipts.length !== 1) return false;
  const expected = receipts[0]!.output.trim().split(" = ").at(-1)!;
  if (!scalarNumber.test(expected)) return false;
  return Number(actual.replaceAll(",", "")) !== Number(expected.replaceAll(",", ""));
}

export function unsupportedCitations(answer: string, urls: ReadonlySet<string>): boolean {
  for (const match of answer.matchAll(/https?:\/\/[^\s<>"`\])]+/gi)) {
    try {
      const normalized = new URL(match[0].replace(/[.,;!?]+$/, ""));
      normalized.hash = "";
      if (!urls.has(normalized.href)) return true;
    } catch { return true; }
  }
  return false;
}
