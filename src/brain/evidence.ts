// Evidence-based completion (ADR-0094). A task's answer is the model's account of what happened; the step records
// are the runtime's. Before an answer goes out, the runtime compares them: an action that failed, was refused or
// whose outcome is unknown, and that nothing later in the task settled, is said in IMPEX's own words at the end
// of the answer and keeps the task from being recorded as done. Code that changed is done only after a passing
// check. Deterministic: no model call, nothing the model wrote is trusted.
import type { StepRecord } from "./agent.ts";
import { deepCodeGate, type GateResult } from "./code-modes.ts";
import type { ErrorClass } from "../tools/outcome.ts";

export interface Unsettled {
  tool: string;
  state: "failed" | "refused" | "declined" | "unknown";
  detail: string;
}

const sortKeys = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
const signature = (s: StepRecord) => `${s.tool} ${JSON.stringify(sortKeys(s.input ?? {}))}`;

// Fields that say what an action acts on. A later success settles a failure only when it acted on the same thing:
// an email to B does not settle a failed email to A (review 2026-12-02).
const TARGET_KEYS = ["to", "cc", "recipient", "recipients", "path", "file", "id", "url", "account", "name", "title", "channel", "chat", "repo", "branch"];
function target(s: StepRecord): string {
  const input = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  return JSON.stringify(TARGET_KEYS.filter((k) => k in input).map((k) => [k, sortKeys(input[k])]));
}
// Tools that do the same kind of change, so one may correct another: a write_code that failed because the file
// existed is settled by an edit_code of the same file.
const FAMILY: Record<string, string> = { write_code: "code-change", edit_code: "code-change", write_file: "file-change", edit_file: "file-change" };
const familyOf = (tool: string) => FAMILY[tool] ?? tool;

const CLASS_WORDS: Record<ErrorClass, string> = {
  transient: "the service was temporarily unavailable",
  ambiguous: "the answer was lost after the request may have been taken",
  auth: "the connection's sign-in was refused",
  invalid: "the service rejected the input",
  permanent: "the service reported an error",
};

/** First line of a tool's error, without the runtime's prefix and advice. Third-party text is described, not quoted. */
function reason(s: StepRecord): string {
  if (s.untrusted && !s.denied) return CLASS_WORDS[s.errorClass ?? "permanent"];
  const line = s.output.split("\n").find((l) => l.trim() && !/^\[/.test(l.trim())) ?? s.output;
  return line.replace(/^Tool \S+ failed(?: \(tried \d+ times\))?:\s*/, "").replace(/^Denied:\s*/, "").trim().slice(0, 180);
}

/** Runs of tests, typechecks or builds: their result is judged by the code check, not as an action. */
const isCheckRun = (s: StepRecord) => s.tool === "run_checks" || s.tool === "self_check";

/**
 * Actions (anything not read-only) that did not succeed and were not settled later in the task. Settled: the very
 * same call succeeded later, or (for a clear failure, not an unknown outcome) a later action of the same kind succeeded on
 * the same target, the model having corrected its input. A read never settles an action.
 */
export function unsettledActions(steps: readonly StepRecord[]): Unsettled[] {
  const out = new Map<string, Unsettled>();
  steps.forEach((s, i) => {
    if (s.ok || !s.risk || s.risk === "read_only" || isCheckRun(s)) return;
    const sig = signature(s);
    const later = steps.slice(i + 1);
    if (later.some((x) => x.ok && signature(x) === sig)) return;
    const prior = out.get(sig);
    const unknown = Boolean(s.unknown) || prior?.state === "unknown";
    if (!unknown) {
      if (later.some((x) => x.ok && x.risk && x.risk !== "read_only" && familyOf(x.tool) === familyOf(s.tool) && target(x) === target(s))) return;
    }
    const state: Unsettled["state"] = unknown ? "unknown" : s.approved === false ? "declined" : s.denied ? "refused" : "failed";
    out.set(sig, { tool: s.tool, state, detail: unknown && prior?.state === "unknown" ? prior.detail : reason(s) });
  });
  return [...out.values()];
}

// Files whose change is code that a test or typecheck can prove. A README, a page of HTML or a config file is not
// held to a check (review 2026-12-02: an edit to README.md alone left the task incomplete).
const SOURCE = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|rb|php|swift|c|cc|cpp|h|hpp|scala|dart|lua|sh|ps1)$/i;
const CHANGES_CODE = new Set(["edit_code", "write_code"]);
function changesSource(s: StepRecord): boolean {
  const p = s.input && typeof s.input === "object" ? (s.input as { path?: unknown }).path : undefined;
  return typeof p === "string" && SOURCE.test(p);
}

/** The code check for any task: source code that changed needs a passing check after the last change. */
export function codeGate(steps: readonly StepRecord[]): GateResult {
  return deepCodeGate(steps.filter((s) => !CHANGES_CODE.has(s.tool) || changesSource(s)));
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
  const gate = codeGate(steps);
  const why = /failed/.test(gate.why ?? "") ? "the last test or typecheck run after the last code change failed" : "no test or typecheck ran after the last code change";
  // What Michael declined is said in the note but is his decision, not work left undone.
  const open = unsettled.filter((u) => u.state !== "declined");
  return { ok: open.length === 0 && gate.ok, unsettled, ...(gate.ok ? {} : { unverifiedCode: why }) };
}

const line = (u: Unsettled) =>
  u.state === "unknown" ? `- ${u.tool}: outcome unknown (${u.detail}). It may or may not have happened; check before doing it again.`
  : u.state === "refused" ? `- ${u.tool} was not run: ${u.detail}`
  : u.state === "declined" ? `- ${u.tool} was not run: Michael declined it.`
  : `- ${u.tool} failed: ${u.detail}`;

/** The runtime's own account, added to the answer when the steps contradict a clean "done". Empty when they do not. */
export function evidenceNote(e: Evidence): string {
  if (!e.unsettled.length && !e.unverifiedCode) return "";
  const lines = [...e.unsettled.map(line), ...(e.unverifiedCode ? [`- Not verified: ${e.unverifiedCode}.`] : [])];
  return `\n\n${e.ok ? "Not done, as Michael decided" : "Not done, from IMPEX's own record of this task"}:\n${lines.join("\n")}`;
}
