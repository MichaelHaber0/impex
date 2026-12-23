// Approval wording shared by the interfaces that ask Michael in a message (Telegram, email).
import type { ApprovalRequest } from "../orchestrator.ts";
export { almostAnswers, answersWithMore, yesOrNo } from "./yes-no.ts";

export function approvalQuestion(req: ApprovalRequest): string {
  return `IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):\n${JSON.stringify(req.input)}\nReply yes or no.`;
}
