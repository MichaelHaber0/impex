// Approval wording shared by the interfaces that ask Michael in a message (Telegram, email).
import type { ApprovalRequest } from "../orchestrator.ts";

const YES = /^\s*(y|yes|yep|ok|approve|כן)\s*[.!]*\s*$/i;

/** What he is told about the question that waits when he opens full access (ADR-0404). */
export const OPENED = { answered: "I took it as your yes.", stays: "My question above still needs your own yes or no." } as const;

/** Only a clear yes approves; anything else (including silence) declines. */
export function isYes(text: string): boolean {
  return YES.test(text);
}

export function approvalQuestion(req: ApprovalRequest): string {
  return `IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):\n${JSON.stringify(req.input)}\n` +
    (req.against ? `Before I do this: ${req.against}\nReply yes to do it anyway, or no.` : "Reply yes or no.");
}
