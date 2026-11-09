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
    const api = e as Error & { status?: number; headers?: Headers; requestID?: string | null };
    const opts: ConstructorParameters<typeof ProviderFailure>[1] = {};
    if (typeof api.status === "number") opts.status = api.status;
    const retryAfterMs = parseRetryAfter(api.headers, Date.now());
    if (retryAfterMs !== undefined) opts.retryAfterMs = retryAfterMs;
    if (api.requestID) opts.requestId = api.requestID;
    return new ProviderFailure(e.message, opts, cause);
  }
  return e;
}
