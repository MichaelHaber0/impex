// Review F-1 (2026-12-02): who a signing-in client is, and how wrong tries are limited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientKey, createLoginGuard, trustedProxy } from "../../src/http/login-guard.ts";

const req = (remoteAddress: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress }, headers }) as never;

test("forwarded headers are ignored unless a proxy is named", () => {
  assert.equal(clientKey(req("127.0.0.1", { "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" })), "127.0.0.1");
  assert.equal(clientKey(req("127.0.0.1", { "cf-connecting-ip": "1.2.3.4" }), "cloudflare"), "1.2.3.4");
  assert.equal(clientKey(req("127.0.0.1", { "cf-connecting-ip": "1.2.3.4" }), "xff"), "127.0.0.1", "the cloudflare header is not read for another proxy");
});

test("x-forwarded-for: the hop the proxy added (the last), not what the client wrote first", () => {
  assert.equal(clientKey(req("127.0.0.1", { "x-forwarded-for": "6.6.6.6, 203.0.113.7" }), "xff"), "203.0.113.7");
});

test("a header from a connection that is not this machine is never believed", () => {
  assert.equal(clientKey(req("198.51.100.2", { "cf-connecting-ip": "1.2.3.4" }), "cloudflare"), "198.51.100.2");
});

test("trustedProxy: named by IMPEX_TRUST_PROXY; IMPEX's own cloudflared tunnel implies cloudflare; otherwise none", () => {
  assert.equal(trustedProxy({}), undefined);
  assert.equal(trustedProxy({ IMPEX_TRUST_PROXY: "xff" }), "xff");
  assert.equal(trustedProxy({ IMPEX_TUNNEL: "on" }), "cloudflare");
  assert.equal(trustedProxy({ IMPEX_TUNNEL: "on", IMPEX_TRUST_PROXY: "none" }), undefined);
  assert.equal(trustedProxy({ IMPEX_TRUST_PROXY: "anything" }), undefined);
});

test("per client: the fifth wrong try locks that client out for the window; a right password clears it", () => {
  let t = 0;
  const g = createLoginGuard({ now: () => t, slowGapMs: 0 });
  for (let i = 0; i < 5; i++) { assert.equal(g.check("a").ok, true); g.failed("a"); }
  assert.equal(g.check("a").ok, false);
  assert.equal(g.check("b").ok, true, "another client is not locked out");
  t += 15 * 60_000 + 1;
  assert.equal(g.check("a").ok, true, "the window passed");
  g.failed("b"); g.succeeded("b");
  assert.equal(g.check("b").ok, true);
});

test("across clients: after many wrong tries, one try at a time with a pause; never a full lock-out", () => {
  let t = 1_000_000;
  const g = createLoginGuard({ now: () => t, globalSlow: 30, slowGapMs: 3_000 });
  for (let i = 0; i < 30; i++) { assert.equal(g.check(`attacker-${i}`).ok, true); g.failed(`attacker-${i}`); t += 10; }
  const first = g.check("michael");
  assert.equal(first.ok, false, "right after a burst, sign-in waits for the pause");
  t += 3_000;
  assert.equal(g.check("michael").ok, true, "after the pause Michael can try");
  assert.equal(g.check("attacker-99").ok, false, "and the next try waits again");
});

test("many clients: the oldest are forgotten, not everyone at once", () => {
  let t = 0;
  const g = createLoginGuard({ now: () => t++, maxClients: 3, perClient: 2, globalSlow: 1_000 });
  for (const k of ["a", "b", "c"]) { g.failed(k); g.failed(k); }
  for (const k of ["a", "b", "c"]) assert.equal(g.check(k).ok, false);
  g.failed("d"); // a fourth client: only the oldest ("a") is forgotten
  assert.equal(g.check("a").ok, true);
  assert.equal(g.check("b").ok, false, "the others stay locked (the old code cleared everyone)");
  assert.equal(g.check("c").ok, false);
});
