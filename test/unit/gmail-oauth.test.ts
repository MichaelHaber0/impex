import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildAuthUrl, exchangeCode, pkce, startLoopback } from "../../src/email/oauth.ts";

test("pkce: S256 challenge of a 43+ character verifier", () => {
  const { verifier, challenge } = pkce();
  assert.ok(verifier.length >= 43);
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
  assert.notEqual(pkce().verifier, verifier);
});

test("auth URL asks for offline access to the gmail.modify scope with PKCE and state", () => {
  const url = new URL(buildAuthUrl({ clientId: "cid", redirectUri: "http://127.0.0.1:5555/", state: "st", codeChallenge: "ch" }));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const p = url.searchParams;
  assert.equal(p.get("client_id"), "cid");
  assert.equal(p.get("redirect_uri"), "http://127.0.0.1:5555/");
  assert.equal(p.get("response_type"), "code");
  assert.equal(p.get("scope"), "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events");
  assert.equal(p.get("access_type"), "offline");
  assert.equal(p.get("prompt"), "consent");
  assert.equal(p.get("state"), "st");
  assert.equal(p.get("code_challenge"), "ch");
  assert.equal(p.get("code_challenge_method"), "S256");
});

test("exchangeCode posts the code with the verifier and returns the refresh token", async () => {
  let sent: URLSearchParams | undefined;
  const fetch = (async (_url: string, init: RequestInit) => {
    sent = new URLSearchParams(String(init.body));
    return new Response(JSON.stringify({ access_token: "ya29.x", refresh_token: "1//new", expires_in: 3600 }), { status: 200 });
  }) as typeof globalThis.fetch;
  const r = await exchangeCode({ clientId: "cid", clientSecret: "sec", code: "4/abc", verifier: "ver", redirectUri: "http://127.0.0.1:1/", fetch });
  assert.equal(r, "1//new");
  assert.equal(sent?.get("grant_type"), "authorization_code");
  assert.equal(sent?.get("code"), "4/abc");
  assert.equal(sent?.get("code_verifier"), "ver");
  assert.equal(sent?.get("client_secret"), "sec");
});

test("exchangeCode explains failures and a missing refresh token, without echoing the secret", async () => {
  const bad = (async () => new Response(JSON.stringify({ error: "invalid_client", error_description: "Unauthorized" }), { status: 401 })) as unknown as typeof globalThis.fetch;
  await assert.rejects(exchangeCode({ clientId: "cid", clientSecret: "TOPSECRET", code: "c", verifier: "v", redirectUri: "r", fetch: bad }), (e: Error) => {
    assert.match(e.message, /invalid_client/);
    assert.doesNotMatch(e.message, /TOPSECRET/);
    return true;
  });
  const noRefresh = (async () => new Response(JSON.stringify({ access_token: "a" }), { status: 200 })) as unknown as typeof globalThis.fetch;
  await assert.rejects(exchangeCode({ clientId: "cid", clientSecret: "s", code: "c", verifier: "v", redirectUri: "r", fetch: noRefresh }), /no refresh token/);
});

test("loopback: accepts the redirect with the right state, rejects a wrong state", async () => {
  const lb = await startLoopback({ state: "good", timeoutMs: 5000 });
  try {
    assert.match(lb.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const wrong = await fetch(`${lb.redirectUri}?code=evil&state=bad`);
    assert.equal(wrong.status, 400);
    const ok = await fetch(`${lb.redirectUri}?code=4%2Fabc&state=good`);
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /You can close this tab/);
    assert.equal(await lb.code, "4/abc");
  } finally {
    lb.close();
  }
});

test("loopback: a consent error from Google rejects", async () => {
  const lb = await startLoopback({ state: "s", timeoutMs: 5000 });
  try {
    const res = await fetch(`${lb.redirectUri}?error=access_denied&state=s`);
    assert.equal(res.status, 400);
    await assert.rejects(lb.code, /access_denied/);
  } finally {
    lb.close();
  }
});
