// Approval wording shared by the interfaces that ask Michael in a message (Telegram, email).
import type { ApprovalRequest } from "../orchestrator.ts";

const YES = /^\s*(y|yes|yep|ok|approve|כן)\s*[.!]*\s*$/i;

/** Only a clear yes approves; anything else (including silence) declines. */
export function isYes(text: string): boolean {
  return YES.test(text);
}

const CONFIRMS = /^\s*(?:(?:y|yes|yeah|yep|yup|ok(?:ay)?|sure|correct|right|exactly|that['’]?s (?:right|it|correct)|go ahead|send it|do it)\b|כן(?:\s|[.!]|$))/i;
const AGAINST = /\b(?:no|nope|not|wrong|but|instead|other|different|never|wait|stop)\b|n['’]t\b/i;

/** A short yes to a question with nothing against it: "yes, send it", "that's right". Not "ok no, that is wrong". */
export function confirms(text: string): boolean {
  return text.trim().length <= 40 && CONFIRMS.test(text) && !AGAINST.test(text);
}

/** The governor's sentence for a question the risk alone explains; the question shows the risk already. */
const ROUTINE = / is a (?:read_only|reversible|consequential) action and needs explicit approval\.$/;

/** Why this one is asked, when there is more to it than its risk (E-1485): the place, the number or the money it is about. */
export function whyAsked(req: ApprovalRequest): string {
  return req.reason && !ROUTINE.test(req.reason) ? `Why it asks: ${req.reason}` : "";
}

export function approvalQuestion(req: ApprovalRequest): string {
  return [`IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):`, JSON.stringify(req.input), whyAsked(req), "Reply yes or no."].filter(Boolean).join("\n");
}
