// Governor: decides whether an action may run. READ.md §7.
// - read_only: runs.
// - reversible: runs when granted (e.g. IMPEX's own memory tools); otherwise asks.
// - consequential (sends, deletes, payments): always asks, even if "granted".
// "ask" becomes a deny when the interface has no way to ask (e.g. one-shot mode).
import type { Risk } from "./tools/registry.ts";

export type Verdict = { decision: "allow" } | { decision: "ask"; reason: string };

export function checkTool(tool: { name: string; risk: Risk }, grants: ReadonlySet<string> = new Set()): Verdict {
  if (tool.risk === "read_only") return { decision: "allow" };
  if (tool.risk === "reversible" && grants.has(tool.name)) return { decision: "allow" };
  return { decision: "ask", reason: `${tool.name} is a ${tool.risk} action and needs explicit approval.` };
}
