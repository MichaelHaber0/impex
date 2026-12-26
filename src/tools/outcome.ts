// What happened when a tool ran, decided by code (ADR-0094). The model reads the tool's text; the runtime reads
// these labels, so whether an action happened never depends on what a model says about it afterwards.
//
//   transient  the request was refused before the service took it (no connection: refused, DNS; 429 rate limit)
//   ambiguous  the request may have reached the service before the answer was lost (socket hang up, a timeout
//              after sending, 500/502/503/504): for an action that changes something its outcome is UNKNOWN
//   auth       credentials missing, expired or refused (401, 403, invalid_grant): retrying will not help
//   invalid    the input was wrong (400, 404, 422, a validation error): change the input
//   permanent  anything else
import { own } from "../shared/owner.ts";
import type { Risk } from "./registry.ts";

export type ErrorClass = "transient" | "ambiguous" | "auth" | "invalid" | "permanent";

/**
 * A tool's own refusal before it did anything (an account or target that does not exist, a file name it cannot make, a
 * missing field; checked locally): classed "invalid" whatever the words, so an action refused this way is certainly not
 * done (E-254), and recorded as `rejected`, so a corrected call by another path or tool settles it (E-96). Only for
 * checks made before any effect; an error from a service or after a write is an ordinary Error.
 */
export class NotAttempted extends Error {
  override name = "NotAttempted";
}

// A status code counts only where the text says it is one ("HTTP 503", "status: 401", "code 429"): a bare number can
// be an order number or a flight (review 2026-12-02: "Order #503 timed out" was read as a 503).
const status = (codes: string) => new RegExp(`\\b(?:HTTP|status|code)\\s*:?\\s*(?:${codes})\\b`, "i");

// The runtime's own message for an input that never reached the tool, and a UI target that was not on the page
// (Playwright waits for a locator, then times out): nothing happened, the input or target must change.
const NOT_RUN_INPUT = /\bInvalid input for\b|\blocator\.\w+:\s*Timeout\b|\bwaiting for (?:locator|selector)\b|\belement (?:is )?not (?:found|visible|attached)\b/i;
// The answer was lost after the request may have been taken. Checked before the other classes: "401: socket hang
// up" or "503 ... after sending" may still have acted.
const AMBIGUOUS_RES = [
  /\bsocket hang ?up\b|\bECONNRESET\b|\bEPIPE\b|\bUND_ERR_SOCKET\b|\bother side closed\b|\bbad gateway\b|\bgateway time-?out\b/i,
  /\btimed? ?out\b|\bETIMEDOUT\b|\bdid not answer\b|\bOutcome unknown\b|\boutcome (?:is )?unconfirmed\b|\bdid not confirm its outcome\b/i,
  /\bconnection (?:ended|closed|reset|lost|dropped)\b|\bafter sending\b|\bended unexpectedly\b|\bno response\b|\bempty reply\b/i,
  // undici's "fetch failed" also covers a socket closed after the body went out; an MCP server that exited or a
  // stream "terminated" during a call; a server's own internal error (500, JSON-RPC -32603) may come after acting.
  /\bfetch failed\b|\bterminated\b|\bexited\b|\binternal (?:server )?error\b|-32603\b/i,
  // E-25 (OpenCode audit, 2026-12-03): a 503 is not proof that nothing happened. Gateways answer 503 after they
  // forwarded the request (Envoy "upstream connect error or disconnect/reset before headers", load balancers whose
  // target closed mid-request), and an origin can take the work and fail while answering. Classed "transient", a
  // payment that met a 503 was free to be sent again and ran twice. Read-only calls are still retried (`retryable`).
  /\bservice (?:temporarily )?unavailable\b|\bupstream connect error\b/i,
  status("500|502|503|504"),
];
// Refused before the request was accepted: nothing was done, so trying again is safe for any tool.
// No connection was ever made (named in the cause of a "fetch failed"): checked before the lost-answer phrases.
const NO_CONNECTION = /\bECONNREFUSED\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bENETUNREACH\b|\bEHOSTUNREACH\b/i;
// 429 says the caller was turned away for sending too much: a rate limiter answers it before the work starts. 503 used to be here and is not any more (E-25, above).
const NOT_SENT_RES = [/\btoo many requests\b|\brate.?limit/i, status("429")];
const AUTH_RES = [/\bunauthori[sz]ed\b|\bforbidden\b|\binvalid_grant\b|\btoken (?:has )?expired\b|\bexpired (?:token|credentials?)\b|\binvalid (?:api )?key\b|\baccess (?:was )?(?:revoked|denied)\b|\bnot (?:signed|logged) in\b/i, status("401|403")];
const INVALID_RES = [/\bvalidation\b|\bnot found\b|\bbad request\b|\bunprocessable\b/i, status("400|404|409|422")];
const any = (res: RegExp[], text: string) => res.some((r) => r.test(text));

export function classifyError(text: string): ErrorClass {
  if (NOT_RUN_INPUT.test(text)) return "invalid";
  if (NO_CONNECTION.test(text)) return "transient";
  if (any(AMBIGUOUS_RES, text)) return "ambiguous";
  if (any(NOT_SENT_RES, text)) return "transient";
  if (any(AUTH_RES, text)) return "auth";
  if (any(INVALID_RES, text)) return "invalid";
  return "permanent";
}

/**
 * The call certainly did nothing: refused before the request was accepted, bad input, or no credentials. Only these
 * leave a `noReplay` action free to be made again; any other failure may have acted (review 2026-12-02: a 500 or
 * "server exited" after an order was placed must not allow a second order).
 */
export const certainlyNotDone = (c: ErrorClass | undefined) => c === "transient" || c === "invalid" || c === "auth";

/** An error about one input (a host that does not exist), not about the service: it does not count against it. */
const PER_INPUT = /\bENOTFOUND\b|\bEAI_AGAIN\b/i;

/** A read-only call that failed this way may simply be made again. */
export const retryable = (c: ErrorClass) => c === "transient" || c === "ambiguous";

/** An action (not read-only) that failed this way may or may not have happened: it must not be repeated blindly. */
export const outcomeUnknown = (c: ErrorClass, risk: Risk) => risk !== "read_only" && c === "ambiguous";

/** What the model is told after the error text, so its next step fits what actually went wrong. */
export const guidance = (c: ErrorClass, risk: Risk): string => own(advice(c, risk));
function advice(c: ErrorClass, risk: Risk): string {
  if (outcomeUnknown(c, risk)) return "[Outcome unknown: the request may have reached the service before the answer was lost. Do not send it again; check whether it happened (read the external state) and tell Michael what is confirmed.]";
  if (c === "auth") return "[Credentials missing, expired or refused: retrying will not help. Tell Michael which connection needs signing in again.]";
  if (c === "invalid") return "[The service rejected this input: correct the input before trying again.]";
  if (c === "transient" || c === "ambiguous") return "[A temporary failure of the service: it may work a little later. Do not call it in a loop; use another source or tell Michael it is unavailable.]";
  return "";
}

// ---------------------------------------------------------------- circuit breaker

export interface Breaker {
  /** A reason not to call this service now, or undefined to go ahead. After the pause this admits one trial call. */
  open(key: string): string | undefined;
  /** Whether calls are held now, without taking the trial (for deciding whether to retry). */
  holding(key: string): boolean;
  failed(key: string, detail: string): void;
  succeeded(key: string): void;
  /** The call ended without a verdict on the service (the task was stopped): a trial slot is given back. */
  abandoned(key: string): void;
  /** What is left alone now, for the ops view (E-469). Reading it changes nothing and takes no trial call. */
  snapshot(): HeldService[];
}

/** A service that failed BREAK_AFTER times in a row: held until `until`, then one trial call; listed until a call has worked. */
export interface HeldService {
  service: string;
  fails: number;
  /** Milliseconds since 1970: when one trial call may be made. */
  until: number;
  /** The trial call is under way. */
  trying: boolean;
  /** The service's own words at the last failure. */
  last: string;
}

/** Whether a failure says something about the service (and counts toward the breaker), not only about one input. */
export const countsAgainstService = (c: ErrorClass, text: string) => (c === "transient" || c === "ambiguous") && !PER_INPUT.test(text);

export const BREAK_AFTER = 3; // temporary failures in a row before a service is left alone
export const BREAK_FOR_MS = 60_000; // then one trial call is allowed (half-open)

/**
 * A service that failed several times in a row with temporary errors is not called again for a while, in any task: a
 * failing CRM was called 8 times in one task (evaluation, 2026-12-02). Keyed by service: an MCP server's tools share one.
 */
export function createBreaker(now: () => number = Date.now): Breaker {
  // trial: a half-open trial call is in flight; every other call waits for its result.
  const state = new Map<string, { fails: number; until: number; last: string; trial: boolean }>();
  const refusal = (key: string, s: { fails: number; until: number; last: string }) =>
    `Not run: ${key} failed ${s.fails} times in a row with temporary errors (last: ${s.last.slice(0, 160)}). It is left alone for ${Math.max(1, Math.ceil((s.until - now()) / 1000))} s. ${own("Do not call it again now: use another source, or tell Michael it is unavailable.")}`;
  return {
    open(key) {
      const s = state.get(key);
      if (!s || s.fails < BREAK_AFTER) return undefined;
      if (s.trial || s.until > now()) return refusal(key, s);
      s.trial = true; // half-open: this call is the one trial
      return undefined;
    },
    holding(key) {
      const s = state.get(key);
      return !!s && s.fails >= BREAK_AFTER && (s.trial || s.until > now());
    },
    failed(key, detail) {
      const s = state.get(key) ?? { fails: 0, until: 0, last: "", trial: false };
      s.fails += 1;
      s.last = detail;
      s.trial = false;
      if (s.fails >= BREAK_AFTER) s.until = now() + BREAK_FOR_MS;
      state.set(key, s);
    },
    succeeded(key) {
      state.delete(key);
    },
    abandoned(key) {
      const s = state.get(key);
      if (s) s.trial = false;
    },
    snapshot: () => [...state].filter(([, s]) => s.fails >= BREAK_AFTER)
      .map(([service, s]) => ({ service, fails: s.fails, until: s.until, trying: s.trial, last: s.last })),
  };
}

/** The service a tool belongs to: an MCP server or connector for `server__tool`, else the tool itself. */
export const serviceOf = (tool: string) => (tool.includes("__") ? tool.slice(0, tool.indexOf("__")) : tool);
