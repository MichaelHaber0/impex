// Verifier: VERIFY in the execution cycle (READ.md §3). Deterministic, no extra model call:
// a task may not end while its plan still has open steps. The agent loop sends the model back once.
// The nudge is built from step numbers and statuses only, never from model-written text, so nothing
// a web page planted in a step title is repeated in a turn that speaks for IMPEX.
import { OPEN_STATUSES, type Plan } from "./plan.ts";
import type { StepRecord } from "./agent.ts";
import type { ChatMessage } from "../models/types.ts";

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

/**
 * The form in which a URL is compared with the pages a task fetched: no fragment, and no trailing slash on a path
 * (a site that serves `/guide/` and `/guide` is one page to a reader). Scheme, host, port, path and query otherwise
 * stay exact, so a different page is still a different citation.
 */
export function citationKey(href: string): string | undefined {
  try {
    const url = new URL(href);
    url.hash = "";
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.href;
  } catch { return undefined; }
}

const TRAILING = /[.,;:!?'"*_`~\u2026\u2019\u201d\u00bb)\]}>]$/;

/** What a URL in prose may have meant: the text as matched, then with each trailing mark of the sentence around it removed. */
function citedForms(raw: string): string[] {
  const forms = [raw];
  let text = raw;
  while (TRAILING.test(text)) {
    text = text.slice(0, -1);
    if (text) forms.push(text);
  }
  return forms;
}

/**
 * True when the answer cites a URL that no fetch in this task retrieved. Answers wrap URLs in markdown, brackets and
 * punctuation, and Wikipedia-style URLs contain parentheses, so every plausible reading of a match is tried; a URL
 * that none of whose readings was fetched is still unsupported (a made-up citation).
 */
export function unsupportedCitations(answer: string, urls: ReadonlySet<string>): boolean {
  const fetched = new Set([...urls].map((href) => citationKey(href) ?? href));
  for (const match of answer.matchAll(/https?:\/\/[^\s<>"`]+/gi)) {
    // `[https://a](https://b)` is two citations in one run of characters.
    for (const piece of match[0].split("](")) {
      const keys = citedForms(piece).map(citationKey).filter((key): key is string => key !== undefined);
      if (!keys.some((key) => fetched.has(key))) return true; // also when nothing reads as a URL at all
    }
  }
  return false;
}

/**
 * The pages an earlier part of the same task fetched (a task continued with "continue"). The tool's own receipt line
 * ("Source URL: ...") is what counts, and only its last occurrence, since a page's text comes before the receipt and
 * cannot add to it. The URL that was asked for counts too: a page that redirected was still read.
 */
export function fetchedBefore(messages: readonly ChatMessage[]): string[] {
  const found: string[] = [];
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.name !== "fetch_url") continue;
      const result = messages.find((m) => m.role === "tool" && m.toolCallId === call.id);
      if (!result || result.isError) continue;
      const at = result.text.lastIndexOf("\n\nSource URL: ");
      if (at < 0) continue;
      const landed = /^Source URL: (\S+)\nRetrieved: /.exec(result.text.slice(at + 2))?.[1];
      if (!landed) continue;
      found.push(landed);
      const asked = (call.input as { url?: unknown } | undefined)?.url;
      if (typeof asked === "string") found.push(asked);
    }
  }
  return found;
}
