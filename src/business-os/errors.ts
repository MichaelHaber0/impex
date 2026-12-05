// A refusal from an outside service (Brevo, Gmail, a business's website), with how long it asked us to wait.
// Moved here from the retired Saunders outreach engines (ADR-0108), where it was proven.

export class ProviderError extends Error {
  readonly provider: string;
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(provider: string, status: number, retryAfterMs = 0) {
    super(provider + " returned HTTP " + status);
    this.provider = provider;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The wait a `Retry-After` header asks for, in milliseconds (seconds or an HTTP date); 0 when absent. */
export function retryAfter(response: Response): number {
  const header = response.headers.get("retry-after");
  const seconds = header && /^\d+$/.test(header) ? Number(header) : 0;
  const date = header && !seconds ? Date.parse(header) - Date.now() : NaN;
  return Number.isFinite(date) ? Math.max(0, date) : Math.max(0, seconds * 1000);
}
