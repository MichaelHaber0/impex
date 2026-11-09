import { parseRetryAfter, ProviderFailure } from "../errors.ts";

type ErrorClass = abstract new (...args: never[]) => Error;

/** The error classes both Stainless-generated SDKs (Anthropic, Groq) export. */
export interface SdkErrorClasses {
  APIError: ErrorClass;
  APIUserAbortError: ErrorClass;
  APIConnectionError: ErrorClass;
  APIConnectionTimeoutError: ErrorClass;
}

/** Convert an SDK error into a ProviderFailure; anything else (e.g. a bug) is returned unchanged. */
export function fromSdkError(e: unknown, sdk: SdkErrorClasses): unknown {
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
    return new ProviderFailure(apiMessage(api.error) ?? e.message, opts, cause);
  }
  return e;
}

/** The human message inside an API error body: Anthropic `{error:{message}}`, Groq `{error:{message}}` or `{message}`. */
function apiMessage(body: unknown): string | undefined {
  const b = body as { error?: { message?: unknown }; message?: unknown } | undefined;
  const msg = b?.error?.message ?? b?.message;
  return typeof msg === "string" && msg ? msg : undefined;
}
