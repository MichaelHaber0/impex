// Evidence-based completion (ADR-0094). A task's answer is the model's account of what happened; the step records
// are the runtime's. Before an answer goes out, the runtime compares them: an action that failed, was refused or
// whose outcome is unknown, and that nothing later in the task settled, is said in IMPEX's own words at the end
// of the answer and keeps the task from being recorded as done. Code that changed is done only after a passing
// check. Deterministic: no model call, nothing the model wrote is trusted.
import type { StepRecord } from "./agent.ts";
import { deepCodeGate } from "./code-modes.ts";

export interface Unsettled {
  tool: string;
  state: "failed" | "refused" | "unknown";
  detail: string;
}

const signature = (s: StepRecord) => `${s.tool} ${JSON.stringify(s.input ?? {})}`;

/** First line of a tool's error, without the runtime's "Tool x failed:" prefix and its advice in brackets. */
function reason(s: StepRecord): string {
  const line = s.output.split("\n").find((l) => l.trim() && !/^\[/.test(l.trim())) ?? s.output;
  return line.replace(/^Tool \S+ failed(?: \(tried \d+ times\))?:\s*/, "").replace(/^Denied:\s*/, "").trim().slice(0, 180);
}

/**
 * Actions (anything not read-only) that did not succeed and were not settled later in the task: a later success
 * of the same tool (the model corrected its input), or a success of the very same call.
 */
export function unsettledActions(steps: readonly StepRecord[]): Unsettled[] {
  const out = new Map<string, Unsettled>();
  steps.forEach((s, i) => {
    if (s.ok || !s.risk || s.risk === "read_only") return;
    const sig = signature(s);
    const later = steps.slice(i + 1);
    if (later.some((x) => x.ok && x.tool === s.tool) || steps.some((x) => x.ok && signature(x) === sig)) return;
    const state: Unsettled["state"] = s.unknown || out.get(sig)?.state === "unknown" ? "unknown" : s.denied ? "refused" : "failed";
    out.set(sig, { tool: s.tool, state, detail: state === "unknown" && out.get(sig)?.state === "unknown" ? out.get(sig)!.detail : reason(s) });
  });
  return [...out.values()];
}

export interface Evidence {
  /** Nothing contradicts a "done". */
  ok: boolean;
  unsettled: Unsettled[];
  /** Code changed and no check passed after the last change. */
  unverifiedCode?: string;
}

export function taskEvidence(steps: readonly StepRecord[]): Evidence {
  const unsettled = unsettledActions(steps);
  const gate = deepCodeGate(steps);
  const why = /failed/.test(gate.why ?? "") ? "the last test or typecheck run after the last code change failed" : "no test or typecheck ran after the last code change";
  return { ok: unsettled.length === 0 && gate.ok, unsettled, ...(gate.ok ? {} : { unverifiedCode: why }) };
}

const line = (u: Unsettled) =>
  u.state === "unknown" ? `- ${u.tool}: outcome unknown (${u.detail}). It may or may not have happened; check before doing it again.`
  : u.state === "refused" ? `- ${u.tool} was not run: ${u.detail}`
  : `- ${u.tool} failed: ${u.detail}`;

/** The runtime's own account, added to the answer when the steps contradict a clean "done". Empty when they do not. */
export function evidenceNote(e: Evidence): string {
  if (e.ok) return "";
  const lines = [...e.unsettled.map(line), ...(e.unverifiedCode ? [`- Not verified: ${e.unverifiedCode}.`] : [])];
  return `\n\nNot done, from IMPEX's own record of this task:\n${lines.join("\n")}`;
}
