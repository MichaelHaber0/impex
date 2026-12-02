// What happened when a tool ran, decided by code (ADR-0094). The model reads the tool's text; the runtime reads
// these labels, so whether an action happened never depends on what a model says about it afterwards.
//
//   transient  the service did not answer or was briefly unavailable (reset, refused, DNS, 429, 503, timeout)
//   ambiguous  the request may have reached the service before the answer was lost (socket hang up, a timeout
//              after sending, 502/504): for an action that changes something its outcome is UNKNOWN
//   auth       credentials missing, expired or refused (401, 403, invalid_grant): retrying will not help
//   invalid    the input was wrong (400, 404, 422, a validation error): change the input
//   permanent  anything else
import type { Risk } from "./registry.ts";

export type ErrorClass = "transient" | "ambiguous" | "auth" | "invalid" | "permanent";

const AMBIGUOUS = /\bsocket hang ?up\b|\bECONNRESET\b|\bEPIPE\b|\bUND_ERR_SOCKET\b|\bother side closed\b|\b(?:HTTP )?50[24]\b|\bbad gateway\b|\bgateway time-?out\b|\btimed? ?out\b|\bETIMEDOUT\b|\bdid not answer\b|\bOutcome unknown\b|\bdid not confirm its outcome\b|\bconnection (?:ended|closed|reset|lost|dropped)\b|\bafter sending\b|\bended unexpectedly\b|\bno response\b|\bempty reply\b/i;
// Errors that happen before a request is accepted: nothing was done, so trying again is safe for any tool.
const NOT_SENT = /\bECONNREFUSED\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bENETUNREACH\b|\bEHOSTUNREACH\b|\bfetch failed\b|\b(?:HTTP )?(?:429|503)\b|\btoo many requests\b|\bservice unavailable\b|\brate.?limit/i;
const AUTH = /\b(?:HTTP )?40[13]\b|\bunauthori[sz]ed\b|\bforbidden\b|\binvalid_grant\b|\btoken (?:has )?expired\b|\bexpired (?:token|credentials?)\b|\binvalid (?:api )?key\b|\baccess (?:was )?(?:revoked|denied)\b|\bnot (?:signed|logged) in\b|\breconnect\b/i;
const INVALID = /\b(?:HTTP )?(?:400|404|409|422)\b|\bInvalid input for\b|\bvalidation\b|\bnot found\b|\bbad request\b|\bunprocessable\b/i;

export function classifyError(text: string): ErrorClass {
  if (AUTH.test(text)) return "auth";
  if (NOT_SENT.test(text)) return "transient";
  if (AMBIGUOUS.test(text)) return "ambiguous";
  if (INVALID.test(text)) return "invalid";
  return "permanent";
}

/** A read-only call that failed this way may simply be made again. */
export const retryable = (c: ErrorClass) => c === "transient" || c === "ambiguous";

/** An action (not read-only) that failed this way may or may not have happened: it must not be repeated blindly. */
export const outcomeUnknown = (c: ErrorClass, risk: Risk) => risk !== "read_only" && c === "ambiguous";

/** What the model is told after the error text, so its next step fits what actually went wrong. */
export function guidance(c: ErrorClass, risk: Risk): string {
  if (outcomeUnknown(c, risk)) return "[Outcome unknown: the request may have reached the service before the answer was lost. Do not send it again; check whether it happened (read the external state) and tell Michael what is confirmed.]";
  if (c === "auth") return "[Credentials missing, expired or refused: retrying will not help. Tell Michael which connection needs signing in again.]";
  if (c === "invalid") return "[The service rejected this input: correct the input before trying again.]";
  if (c === "transient") return "[A temporary failure of the service: it may work a little later. Do not call it in a loop; use another source or tell Michael it is unavailable.]";
  return "";
}

// ---------------------------------------------------------------- circuit breaker

export interface Breaker {
  /** A reason not to call this service now, or undefined to go ahead. */
  open(key: string): string | undefined;
  failed(key: string, detail: string): void;
  succeeded(key: string): void;
}

export const BREAK_AFTER = 3; // temporary failures in a row before a service is left alone
export const BREAK_FOR_MS = 60_000; // then one trial call is allowed (half-open)

/**
 * A service that failed several times in a row with temporary errors is not called again for a while, in any task: a
 * failing CRM was called 8 times in one task (evaluation, 2026-12-02). Keyed by service: an MCP server's tools share one.
 */
export function createBreaker(now: () => number = Date.now): Breaker {
  const state = new Map<string, { fails: number; until: number; last: string }>();
  return {
    open(key) {
      const s = state.get(key);
      if (!s || s.fails < BREAK_AFTER) return undefined;
      const left = s.until - now();
      if (left <= 0) {
        s.until = now() + BREAK_FOR_MS; // half-open: this call is the trial, the next waits again if it fails
        s.fails = BREAK_AFTER - 1;
        return undefined;
      }
      return `Not run: ${key} failed ${s.fails} times in a row with temporary errors (last: ${s.last.slice(0, 160)}). It is left alone for ${Math.ceil(left / 1000)} s. Do not call it again now: use another source, or tell Michael it is unavailable.`;
    },
    failed(key, detail) {
      const s = state.get(key) ?? { fails: 0, until: 0, last: "" };
      s.fails += 1;
      s.last = detail;
      if (s.fails >= BREAK_AFTER) s.until = now() + BREAK_FOR_MS;
      state.set(key, s);
    },
    succeeded(key) {
      state.delete(key);
    },
  };
}

/** The service a tool belongs to: an MCP server or connector for `server__tool`, else the tool itself. */
export const serviceOf = (tool: string) => (tool.includes("__") ? tool.slice(0, tool.indexOf("__")) : tool);
