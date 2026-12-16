import type { Attempt, ChatMessage, ProviderId } from "./types.ts";
import type { RateInfo } from "./limits.ts";

export type ErrorKind =
  | "RATE_LIMIT"
  | "OVERLOADED"
  | "SERVER"
  | "TIMEOUT"
  | "NETWORK"
  | "AUTH"
  | "CONFIG"
  | "BILLING" // the provider account is out of credit
  | "BAD_OUTPUT" // the model produced something the provider could not use (e.g. a malformed tool call)
  | "BAD_REQUEST"
  | "TOO_LARGE" // the request is bigger than this model takes: another model may take it
  | "CANCELLED"
  | "UNKNOWN"
  // Router-level outcomes
  | "BUDGET"
  | "NO_PROVIDER"
  | "ALL_PROVIDERS_FAILED";

export type Transport = "connection" | "timeout" | "abort";

/** Provider-neutral failure. Adapters convert SDK errors into this; test fakes throw it directly. */
export class ProviderFailure extends Error {
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly requestId: string | undefined;
  readonly transport: Transport | undefined;
  /** The provider said the account is out of credit (set by the adapter from the error's type). */
  readonly billing: boolean;
  /** The provider rejected what the model itself generated (a malformed tool call), not our request. */
  readonly badOutput: boolean;
  /** What the refusal's headers said about the allowance (ADR-0028). */
  readonly rate: RateInfo | undefined;
  /** How many characters the refused request weighed as sent (set by the adapter, for a 413). */
  sentChars: number | undefined;

  constructor(
    message: string,
    opts: { status?: number; retryAfterMs?: number; requestId?: string; transport?: Transport; billing?: boolean; badOutput?: boolean; rate?: RateInfo; sentChars?: number } = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ProviderFailure";
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
    this.requestId = opts.requestId;
    this.transport = opts.transport;
    this.billing = opts.billing ?? false;
    this.badOutput = opts.badOutput ?? false;
    this.rate = opts.rate;
    this.sentChars = opts.sentChars;
  }
}

export interface ModelErrorFields {
  provider?: ProviderId;
  status?: number;
  retryAfterMs?: number;
  requestId?: string;
  attempts?: Attempt[];
  rate?: RateInfo;
  sentChars?: number;
}

export class ModelError extends Error {
  readonly kind: ErrorKind;
  readonly provider: ProviderId | undefined;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly requestId: string | undefined;
  readonly rate: RateInfo | undefined;
  readonly sentChars: number | undefined;
  attempts: Attempt[];
  /** Messages from steps that already ran before a task failed; callers keep them in history. */
  completed?: ChatMessage[];

  constructor(kind: ErrorKind, message: string, fields: ModelErrorFields = {}) {
    super(message);
    this.name = "ModelError";
    this.kind = kind;
    this.provider = fields.provider;
    this.status = fields.status;
    this.retryAfterMs = fields.retryAfterMs;
    this.requestId = fields.requestId;
    this.rate = fields.rate;
    this.sentChars = fields.sentChars;
    this.attempts = fields.attempts ?? [];
  }
}

function kindForStatus(status: number): ErrorKind {
  if (status === 429) return "RATE_LIMIT";
  if (status === 529) return "OVERLOADED";
  if (status === 408) return "TIMEOUT";
  if (status === 401) return "AUTH";
  if (status === 402) return "BILLING";
  // 410 Gone: the model was retired, which is a 404 said more exactly.
  if (status === 403 || status === 404 || status === 410) return "CONFIG";
  if (status === 413) return "TOO_LARGE";
  if (status === 400 || status === 422) return "BAD_REQUEST";
  if (status === 409 || (status >= 500 && status <= 599)) return "SERVER";
  return "UNKNOWN";
}

/** Classify by signals, transport hints and HTTP status - never by message text. */
export function classifyError(
  err: unknown,
  provider: ProviderId,
  signals: { user?: AbortSignal; timeout: AbortSignal },
): ModelError {
  const message = err instanceof Error ? err.message : String(err);
  const pf = err instanceof ProviderFailure ? err : undefined;
  const fields: ModelErrorFields = { provider };
  if (pf?.status !== undefined) fields.status = pf.status;
  if (pf?.retryAfterMs !== undefined) fields.retryAfterMs = pf.retryAfterMs;
  if (pf?.requestId !== undefined) fields.requestId = pf.requestId;
  if (pf?.rate !== undefined) fields.rate = pf.rate;
  if (pf?.sentChars !== undefined) fields.sentChars = pf.sentChars;

  let kind: ErrorKind;
  if (signals.user?.aborted) kind = "CANCELLED";
  else if (signals.timeout.aborted) kind = "TIMEOUT";
  else if (pf?.transport === "timeout") kind = "TIMEOUT";
  else if (pf?.transport === "connection") kind = "NETWORK";
  else if (pf?.transport === "abort") kind = "CANCELLED";
  else if (pf?.billing) kind = "BILLING";
  else if (pf?.badOutput) kind = "BAD_OUTPUT";
  else if (pf?.status !== undefined) kind = kindForStatus(pf.status);
  else kind = "UNKNOWN";

  return new ModelError(kind, message, fields);
}

/**
 * A failure that may pass: every model was busy, rate-limited, unreachable or out of credit right now. Work that
 * failed this way is worth trying again later; a bad request, a spent budget or a cancel is not. The error's own kind
 * or any of its attempts counts, because the last error in a chain can be a bare "no more models" (audit E-33).
 */
export function isTemporaryFailure(e: unknown): boolean {
  if (!(e instanceof ModelError)) return false;
  if (e.kind === "CANCELLED" || e.kind === "BUDGET") return false;
  const temporary = new Set<ErrorKind>(["RATE_LIMIT", "OVERLOADED", "SERVER", "TIMEOUT", "NETWORK", "BILLING", "NO_PROVIDER", "ALL_PROVIDERS_FAILED"]);
  return temporary.has(e.kind) || e.attempts.some((a) => a.errorKind !== undefined && temporary.has(a.errorKind));
}

export function routerAction(kind: ErrorKind): "cooldown" | "disable" | "next" | "stop" {
  switch (kind) {
    case "BAD_OUTPUT": // a slip of that model on this turn: nobody rests, another try or another model may get it right
    case "TOO_LARGE": // too big for this model only (the free ones differ in what they take)
    // An answer nobody foresaw (HTTP 451 or 405 from one gateway, a reply this adapter could not read) says something
    // about that one endpoint, not about the request: the other models are still asked (E-60).
    case "UNKNOWN":
      return "next";
    case "RATE_LIMIT":
    case "OVERLOADED":
    case "SERVER":
    case "TIMEOUT":
    case "NETWORK":
    case "BILLING": // not "disable": credit can be topped up while IMPEX keeps running
      return "cooldown";
    case "AUTH":
    case "CONFIG":
      return "disable";
    default:
      return "stop";
  }
}

const MAX_COOLDOWN_MS = 300_000;
const BILLING_RETRY_MS = 30 * 60_000; // out of credit: use the other models, look again in half an hour

export function cooldownMs(e: ModelError): number {
  if (e.kind === "RATE_LIMIT") return Math.min(e.retryAfterMs ?? 30_000, MAX_COOLDOWN_MS);
  if (e.kind === "BILLING") return BILLING_RETRY_MS;
  return 15_000;
}

type HeaderSource = Headers | Record<string, string | null | undefined> | undefined | null;

function header(h: HeaderSource, name: string): string | undefined {
  if (!h) return undefined;
  if (typeof (h as Headers).get === "function") return (h as Headers).get(name) ?? undefined;
  return (h as Record<string, string | null | undefined>)[name] ?? undefined;
}

export function parseRetryAfter(headers: HeaderSource, nowMs: number): number | undefined {
  const ms = Number(header(headers, "retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return ms;
  const raw = header(headers, "retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) return Math.max(0, date - nowMs);
  return undefined;
}

/** What the skip of a paid model says when it could cost more than the task has left (E-524). */
export const TASK_CAP = "left for this task";

/** True when no model answered and a paid model was skipped because the task's budget could not cover it. */
export function stoppedByTaskCap(e: unknown): boolean {
  return e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED" && e.attempts.some((a) => a.outcome === "skipped" && a.detail?.endsWith(TASK_CAP) === true);
}
