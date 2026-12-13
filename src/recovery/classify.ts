// What kind of failure is this, is it temporary, and what is the plan (ADR-0243, owner directive 2026-12-13 section 18).
// Read from the error's own kind and text by plain code: no model guesses at a cause. The plan is bounded: a temporary
// failure is waited out a few times with growing pauses; a permanent one is reported at once with the exact blocker.
import { ModelError, isTemporaryFailure } from "../models/errors.ts";

export const FAILURE_KINDS = [
  "rate_limit", "network", "model_unavailable", "invalid_output", "tool_failure", "missing_dependency", "browser_crash",
  "database", "expired_session", "partial_execution", "build_failed", "infrastructure", "budget", "cancelled", "unknown",
] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** wait: try again after a pause; reconnect/fix: needs a change first, so report; stop: do not retry. */
export type Strategy = "wait" | "reconnect" | "fix" | "stop";

export interface Failure {
  kind: FailureKind;
  temporary: boolean;
  strategy: Strategy;
  /** The cause in a few plain words, for the person who reads the report. */
  cause: string;
  /** What changes on the next try, or what has to change before one. */
  change: string;
  /** The exact error text, shortened and with secrets removed by the caller's redact. */
  blocker: string;
}

const RULES: Array<[FailureKind, RegExp, boolean, Strategy, string, string]> = [
  ["expired_session", /\b(?:session (?:has )?expired|token (?:has )?expired|expired (?:token|credentials?|session)|invalid_grant|not (?:signed|logged) in|login required|re-?authenticat\w*|unauthori[sz]ed|\b401\b)/i, false, "reconnect", "a sign-in expired", "reconnect the account, then it runs again"],
  ["missing_dependency", /\b(?:cannot find (?:module|package)|module not found|command not found|ENOENT.*(?:node_modules|bin)|is not recognized as an internal or external command|no such (?:file or directory).*(?:bin|node)|missing (?:dependency|package))\b/i, false, "fix", "a tool or package it needs is missing", "install the missing piece, then run again"],
  ["build_failed", /\b(?:build failed|compil\w+ (?:error|failed)|tsc.*error|syntax ?error|tests? failed|npm ERR!|exit code [1-9])\b/i, false, "fix", "the build or tests failed", "fix the failing part; running it again unchanged would fail the same way"],
  ["browser_crash", /\b(?:browser (?:has )?(?:crashed|closed|disconnected)|target closed|page crashed|playwright.*(?:crash|closed)|chrome(?:.*)crash)/i, true, "wait", "the browser crashed", "start a fresh browser"],
  ["database", /\b(?:SQLITE_BUSY|database is locked|deadlock|too many connections|connection (?:pool|terminated)|could not connect to (?:the )?database)\b/i, true, "wait", "the database was busy or unreachable", "try again once it is free"],
  ["rate_limit", /\b(?:rate.?limit|too many requests|\b429\b|quota (?:exceeded|exhausted)|daily limit)\b/i, true, "wait", "a service turned requests away for sending too many", "wait for the limit to reset, use other models meanwhile"],
  ["network", /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|fetch failed|socket hang up|network (?:error|is unreachable)|timed? ?out)\b/i, true, "wait", "the network or a remote service was unreachable", "try again when it is reachable"],
  ["infrastructure", /\b(?:ENOSPC|no space left|out of memory|ENOMEM|EMFILE|service (?:temporarily )?unavailable|\b50[234]\b|bad gateway|overloaded)\b/i, true, "wait", "the machine or a service was out of room or capacity", "try again later; if it keeps happening the machine needs attention"],
  ["invalid_output", /\b(?:invalid (?:json|output|response)|could not parse|unexpected token|malformed|schema (?:validation|mismatch)|empty (?:reply|response))\b/i, true, "wait", "a model produced output that could not be read", "ask again, possibly through another model"],
  ["partial_execution", /\b(?:outcome unknown|may or may not have|did not confirm its outcome|stopped part way|cut off)\b/i, false, "stop", "it stopped part way and an action's outcome is unknown", "check the real state before doing anything twice"],
];

const SECRET = /(?:sk|gsk|key|token|bearer)[-_ ]?[a-z0-9_-]{16,}|AIza[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[\w-]{10,}|(?:x-api-key|authorization|api[-_]?key|apikey|access[-_]?token|secret|password)["']?\s*[:=]\s*\S{6,}|[?&](?:key|token|api_?key|access_token|sig|signature)=[^&\s]+|\b[a-f0-9]{32,}\b/gi;

/** The exact blocker: the error's text on one line, secrets cut out, at most 240 characters. */
export function blockerOf(e: unknown): string {
  const text = e instanceof Error ? `${e.name === "Error" ? "" : `${e.name}: `}${e.message}` : String(e);
  return text.replace(/\s+/g, " ").replace(SECRET, "[hidden]").trim().slice(0, 240);
}

export function classifyFailure(e: unknown): Failure {
  const blocker = blockerOf(e);
  if (e instanceof ModelError) {
    if (e.kind === "CANCELLED") return { kind: "cancelled", temporary: false, strategy: "stop", cause: "it was cancelled", change: "nothing: cancelling is not a failure", blocker };
    if (e.kind === "BUDGET") return { kind: "budget", temporary: false, strategy: "stop", cause: "its allowance was used up", change: "nothing until you raise the allowance; spending stays at $0 unless you say otherwise", blocker };
    if (e.kind === "AUTH" || e.kind === "CONFIG") return { kind: "model_unavailable", temporary: false, strategy: "fix", cause: "a model provider refused the key or the model is gone", change: "the router moves on to other models; the provider setting needs attention", blocker };
    if (e.kind === "BAD_OUTPUT") return { kind: "invalid_output", temporary: true, strategy: "wait", cause: "a model produced output that could not be read", change: "ask again, possibly through another model", blocker };
    if (e.kind === "RATE_LIMIT") return { kind: "rate_limit", temporary: true, strategy: "wait", cause: "every free model was at its limit", change: "wait for a limit to reset", blocker };
    if (isTemporaryFailure(e)) return { kind: e.kind === "NETWORK" || e.kind === "TIMEOUT" ? "network" : "model_unavailable", temporary: true, strategy: "wait", cause: "every model was busy, unreachable or out of credit right now", change: "try again when one answers", blocker };
  }
  const text = e instanceof Error ? e.message : String(e);
  for (const [kind, re, temporary, strategy, cause, change] of RULES) if (re.test(text)) return { kind, temporary, strategy, cause, change, blocker };
  return { kind: "tool_failure", temporary: false, strategy: "fix", cause: "a step failed for a reason that is not a passing one", change: "a different approach is needed; the same try would fail the same way", blocker };
}
