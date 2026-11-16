import { parseRetryAfter, ProviderFailure } from "../errors.ts";
import type { RateInfo } from "../limits.ts";

type ErrorClass = abstract new (...args: never[]) => Error;

/** The error classes both Stainless-generated SDKs (Anthropic, Groq) export. */
export interface SdkErrorClasses {
  APIError: ErrorClass;
  APIUserAbortError: ErrorClass;
  APIConnectionError: ErrorClass;
  APIConnectionTimeoutError: ErrorClass;
}

/** Convert an SDK error into a ProviderFailure; anything else (e.g. a bug) is returned unchanged. */
export function fromSdkError(e: unknown, sdk: SdkErrorClasses, rateOf?: (headers: Headers | undefined) => RateInfo | undefined): unknown {
  if (!(e instanceof Error)) return e;
  const cause = { cause: e };
  const is = (C: ErrorClass): boolean => e instanceof C; // boolean helper: avoids over-narrowing `e`
  if (is(sdk.APIUserAbortError)) return new ProviderFailure(e.message, { transport: "abort" }, cause);
  if (is(sdk.APIConnectionTimeoutError)) return new ProviderFailure(e.message, { transport: "timeout" }, cause);
  if (is(sdk.APIConnectionError)) return new ProviderFailure(e.message, { transport: "connection" }, cause);
  if (is(sdk.APIError)) {
    const api = e as Error & { status?: number; headers?: Headers; requestID?: string | null; error?: unknown };
    const opts: ConstructorParameters<typeof ProviderFailure>[1] = {};
    if (typeof api.status === "number") opts.status = api.status;
    const retryAfterMs = parseRetryAfter(api.headers, Date.now());
    if (retryAfterMs !== undefined) opts.retryAfterMs = retryAfterMs;
    if (api.requestID) opts.requestId = api.requestID;
    const rate = rateOf?.(api.headers);
    if (rate) opts.rate = rate;
    const message = apiMessage(api.error) ?? e.message;
    if (isBilling(api.status, apiType(api.error) ?? (api as { type?: unknown }).type, message)) opts.billing = true;
    else if (api.status === 400 && BAD_TOOL_CALL.test(`${apiCode(api.error) ?? ""} ${message}`)) opts.badOutput = true;
    return new ProviderFailure(message, opts, cause);
  }
  return e;
}

// Groq answers 400 `tool_use_failed` when the model's own tool call was not valid JSON or did not match the schema.
const BAD_TOOL_CALL = /tool_use_failed|failed to (parse|call) (a )?(tool|function)|tool call validation failed/i;

function apiCode(body: unknown): string | undefined {
  const b = body as { error?: { code?: unknown }; code?: unknown } | undefined;
  const code = b?.error?.code ?? b?.code;
  return typeof code === "string" ? code : undefined;
}

/** The error type inside an API error body, e.g. Anthropic `{error:{type:"billing_error"}}`. */
function apiType(body: unknown): string | undefined {
  const b = body as { error?: { type?: unknown }; type?: unknown } | undefined;
  const type = b?.error?.type ?? b?.type;
  return typeof type === "string" ? type : undefined;
}

/**
 * Out of credit. Normally a 402 or type `billing_error`; Anthropic also reports an empty credit balance as a
 * plain 400 `invalid_request_error` whose only distinguishing mark is its message, so that one text is matched.
 */
function isBilling(status: number | undefined, type: unknown, message: string): boolean {
  if (status === 402 || type === "billing_error") return true;
  return status === 400 && /credit balance is too low/i.test(message);
}

/** The human message inside an API error body: Anthropic `{error:{message}}`, Groq `{error:{message}}` or `{message}`. */
function apiMessage(body: unknown): string | undefined {
  const b = body as { error?: { message?: unknown }; message?: unknown } | undefined;
  const msg = b?.error?.message ?? b?.message;
  return typeof msg === "string" && msg ? msg : undefined;
}
