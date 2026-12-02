// Governor: decides whether an action may run. READ.md §7.
// - read_only: runs.
// - reversible: runs when granted (e.g. IMPEX's own memory tools); otherwise asks.
// - consequential (sends, deletes, payments): always asks, even if "granted".
// - Tainted task (third-party web/MCP text has been read): grants are suspended, and tools may ask
//   for risky inputs (askWhenTainted). Injected text must not act on Michael's behalf.
// "ask" becomes a deny when the interface has no way to ask (one-shot mode, HTTP API).
// Autonomy (IMPEX_AUTONOMY, ADR-0014) is Michael's explicit setting on top of this:
// - ask (default): the rules above.
// - auto: nothing asks until the task has read third-party text; from then on the rules above apply.
// - full: the same taint guard applies. The saved setting remains supported.
import type { Risk, Tool } from "./tools/registry.ts";

export type Verdict = { decision: "allow" } | { decision: "ask"; reason: string };
export const AUTONOMY_LEVELS = ["ask", "auto", "full"] as const;
export type Autonomy = (typeof AUTONOMY_LEVELS)[number];

type Checkable = Pick<Tool<any>, "name" | "risk" | "riskFor" | "askWhenTainted" | "mustAsk">;

export function checkTool(
  tool: Checkable,
  grants: ReadonlySet<string> = new Set(),
  ctx: { input?: unknown; tainted?: boolean; knownUrls?: ReadonlySet<string>; autonomy?: Autonomy } = {},
): Verdict {
  let risk: Risk = tool.risk;
  try {
    if (tool.riskFor && ctx.input !== undefined) risk = tool.riskFor(ctx.input);
  } catch {
    risk = "consequential";
  }
  if (ctx.tainted && ctx.input !== undefined && tool.askWhenTainted?.(ctx.input, { knownUrls: ctx.knownUrls ?? new Set() })) {
    return { decision: "ask", reason: `${tool.name} would send data to a place chosen after reading untrusted content, so it needs explicit approval.` };
  }
  // The tool itself says this call needs Michael's yes (work IMPEX would give itself, ADR-0085): no autonomy level skips it.
  if (ctx.input !== undefined && tool.mustAsk) {
    let why: string | undefined;
    try { why = tool.mustAsk(ctx.input); } catch { why = `${tool.name} could not be checked, so it needs explicit approval.`; }
    if (why) return { decision: "ask", reason: why };
  }
  if (risk === "read_only") return { decision: "allow" };
  if ((ctx.autonomy === "auto" || ctx.autonomy === "full") && !ctx.tainted) return { decision: "allow" };
  if (risk === "reversible" && grants.has(tool.name) && !ctx.tainted) return { decision: "allow" };
  const reason = ctx.tainted && risk === "reversible"
    ? `${tool.name} changes stored data after untrusted content was read in this task, so it needs explicit approval.`
    : `${tool.name} is a ${risk} action and needs explicit approval.`;
  return { decision: "ask", reason };
}
