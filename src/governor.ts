// Governor: decides whether an action may run. READ.md §7.
// Phase 2 has no approval channel yet, so only read-only tools run; reversible and
// consequential tools are refused until the Phase 3 approval flow exists.
import type { Risk } from "./tools/registry.ts";

export type Verdict = { decision: "allow" } | { decision: "deny"; reason: string };

export function checkTool(tool: { name: string; risk: Risk }): Verdict {
  if (tool.risk === "read_only") return { decision: "allow" };
  return {
    decision: "deny",
    reason: `${tool.name} is a ${tool.risk} action and needs explicit approval, which is not available yet.`,
  };
}
