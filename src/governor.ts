// Governor: decides whether an action may run. READ.md §7.
// - read_only: runs.
// - reversible: runs only when granted (e.g. IMPEX's own memory tools).
// - consequential (sends, deletes, payments): never runs without explicit approval, which
//   has no channel yet, so it is denied.
import type { Risk } from "./tools/registry.ts";

export type Verdict = { decision: "allow" } | { decision: "deny"; reason: string };

export function checkTool(tool: { name: string; risk: Risk }, grants: ReadonlySet<string> = new Set()): Verdict {
  if (tool.risk === "read_only") return { decision: "allow" };
  if (tool.risk === "reversible" && grants.has(tool.name)) return { decision: "allow" };
  return {
    decision: "deny",
    reason: `${tool.name} is a ${tool.risk} action and needs explicit approval, which is not available yet.`,
  };
}
