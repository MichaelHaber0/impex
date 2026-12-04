import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyError, cooldownMs, parseRetryAfter, ProviderFailure, routerAction, ModelError } from "../../src/models/errors.ts";

const idle = () => ({ timeout: new AbortController().signal });

test("HTTP status classification table", () => {
  const table: Array<[number, string]> = [
    [429, "RATE_LIMIT"], [529, "OVERLOADED"], [500, "SERVER"], [503, "SERVER"], [409, "SERVER"],
    [408, "TIMEOUT"], [401, "AUTH"], [402, "BILLING"], [403, "CONFIG"], [404, "CONFIG"], [410, "CONFIG"],
    [400, "BAD_REQUEST"], [413, "TOO_LARGE"], [422, "BAD_REQUEST"], [418, "UNKNOWN"],
  ];
  for (const [status, kind] of table) {
    const e = classifyError(new ProviderFailure("x", { status }), "anthropic", idle());
    assert.equal(e.kind, kind, `status ${status}`);
    assert.equal(e.status, status);
    assert.equal(e.provider, "anthropic");
  }
});

test("user abort wins over everything", () => {
  const user = new AbortController();
  user.abort();
  const timeout = new AbortController();
  timeout.abort();
  const e = classifyError(new ProviderFailure("x", { status: 429 }), "groq", { user: user.signal, timeout: timeout.signal });
  assert.equal(e.kind, "CANCELLED");
});

test("timeout signal -> TIMEOUT", () => {
  const timeout = new AbortController();
  timeout.abort();
  const e = classifyError(new ProviderFailure("aborted", { transport: "abort" }), "groq", { timeout: timeout.signal });
  assert.equal(e.kind, "TIMEOUT");
});

test("transport hints map to TIMEOUT / NETWORK / CANCELLED", () => {
  assert.equal(classifyError(new ProviderFailure("x", { transport: "timeout" }), "groq", idle()).kind, "TIMEOUT");
  assert.equal(classifyError(new ProviderFailure("x", { transport: "connection" }), "groq", idle()).kind, "NETWORK");
  assert.equal(classifyError(new ProviderFailure("x", { transport: "abort" }), "groq", idle()).kind, "CANCELLED");
});

test("plain TypeError -> UNKNOWN", () => {
  const e = classifyError(new TypeError("undefined is not a function"), "anthropic", idle());
  assert.equal(e.kind, "UNKNOWN");
  assert.match(e.message, /undefined is not a function/);
});

test("retryAfter and requestId carried over", () => {
  const e = classifyError(new ProviderFailure("x", { status: 429, retryAfterMs: 7000, requestId: "req_1" }), "anthropic", idle());
  assert.equal(e.retryAfterMs, 7000);
  assert.equal(e.requestId, "req_1");
  assert.ok(e instanceof ModelError);
});

test("routerAction per kind", () => {
  for (const k of ["RATE_LIMIT", "OVERLOADED", "SERVER", "TIMEOUT", "NETWORK"] as const) assert.equal(routerAction(k), "cooldown");
  for (const k of ["AUTH", "CONFIG"] as const) assert.equal(routerAction(k), "disable");
  for (const k of ["BAD_REQUEST", "CANCELLED"] as const) assert.equal(routerAction(k), "stop");
  assert.equal(routerAction("UNKNOWN"), "next"); // E-60: an answer nobody foresaw is that endpoint's, not the request's
});

test("cooldownMs honors retryAfter for RATE_LIMIT and caps at 300000", () => {
  const mk = (status: number, retryAfterMs?: number) =>
    classifyError(new ProviderFailure("x", retryAfterMs === undefined ? { status } : { status, retryAfterMs }), "groq", idle());
  assert.equal(cooldownMs(mk(429)), 30_000);
  assert.equal(cooldownMs(mk(429, 7_000)), 7_000);
  assert.equal(cooldownMs(mk(429, 9_999_999)), 300_000);
  assert.equal(cooldownMs(mk(529)), 15_000);
  assert.equal(cooldownMs(mk(500)), 15_000);
});

test("parseRetryAfter: ms header, seconds, HTTP-date, absent", () => {
  const now = Date.parse("2026-11-09T00:00:00Z");
  assert.equal(parseRetryAfter(new Headers({ "retry-after-ms": "1500" }), now), 1500);
  assert.equal(parseRetryAfter({ "retry-after": "7" }, now), 7000);
  assert.equal(parseRetryAfter({ "retry-after": "Mon, 09 Nov 2026 00:00:10 GMT" }, now), 10_000);
  assert.equal(parseRetryAfter({}, now), undefined);
  assert.equal(parseRetryAfter(undefined, now), undefined);
  assert.equal(parseRetryAfter({ "retry-after": "soon" }, now), undefined);
});
