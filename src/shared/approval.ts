// Approval wording shared by the interfaces that ask Michael in a message (Telegram, email).
import type { ApprovalRequest } from "../orchestrator.ts";

const YES = /^\s*(y|yes|yep|ok|approve|כן)\s*[.!]*\s*$/i;

/** Only a clear yes approves; anything else (including silence) declines. */
export function isYes(text: string): boolean {
  return YES.test(text);
}

export function approvalQuestion(req: ApprovalRequest): string {
  return `IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):\n${JSON.stringify(req.input)}\nReply yes or no.`;
}
